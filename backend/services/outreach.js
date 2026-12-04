const crypto = require("node:crypto");

/* =========================================================
   مراسلة الجهات (سفارات، منظمات دولية، منظمات حقوقية) لعروض الإقامة الطويلة.
   الإرسال عن طريق Brevo، مش Resend، عشان تأكيدات الحجز ما تتأثر بسمعة التسويق.
   كل الدوال هون بدون قاعدة بيانات أو شبكة، عشان تنفحص بالاختبارات.
========================================================= */

const DAY_MS = 24 * 60 * 60 * 1000;
const AMMAN_TIME_ZONE = "Asia/Amman";
const FOLLOWUP_AFTER_DAYS = 7;
const SITE_URL = "https://www.hijazi-apartments.com";
const MONTHLY_PAGE_EN = `${SITE_URL}/apartments-monthly-amman-en.html`;
const MONTHLY_PAGE_AR = `${SITE_URL}/apartments-monthly-amman.html`;
const PHONE = "+962 78 900 0444";
const REPLY_EMAIL = "info@hijazi-apartments.com";
const CONTACT_TYPES = new Set(["embassy", "un", "ngo", "rights", "agency", "health", "charity", "travel"]);
const FRENCH_TYPES = new Set(["agency", "travel"]);

function ammanParts(now) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: AMMAN_TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        weekday: "short",
        hourCycle: "h23"
    }).formatToParts(now);
    return Object.fromEntries(parts.map(part => [part.type, part.value]));
}

function ammanDayStart(now = new Date()) {
    const p = ammanParts(now);
    return new Date(`${p.year}-${p.month}-${p.day}T00:00:00+03:00`);
}

/* الإثنين للخميس (أيام دوام مشتركة بين الأردن والسفارات الغربية)، 9 الصبح لـ 2 الظهر بتوقيت عمّان. */
function isOutreachSendTime(now = new Date()) {
    const p = ammanParts(now);
    const hour = Number(p.hour);
    return ["Mon", "Tue", "Wed", "Thu"].includes(p.weekday) && hour >= 9 && hour < 14;
}

/* زيادة تدريجية حسب مجموع اللي انبعت، عشان الدومين يبني سمعة. */
function dailyLimit(totalSent) {
    if (totalSent < 50) return 10;
    if (totalSent < 125) return 15;
    return 25;
}

function normalizeEmail(value) {
    return String(value || "").trim().toLowerCase();
}

function validateContacts(contacts) {
    const errors = [];
    const seen = new Set();
    contacts.forEach((contact, index) => {
        const email = normalizeEmail(contact.email);
        if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) errors.push(`#${index} bad email`);
        if (seen.has(email)) errors.push(`#${index} duplicate ${email}`);
        seen.add(email);
        if (!contact.org) errors.push(`#${index} missing org`);
        if (!CONTACT_TYPES.has(contact.type)) errors.push(`#${index} bad type`);
        if (!["en", "ar", "fr"].includes(contact.lang)) errors.push(`#${index} bad lang`);
        if (contact.lang === "fr" && !FRENCH_TYPES.has(contact.type)) errors.push(`#${index} fr is only for agencies`);
        if (!/^https?:\/\//.test(String(contact.source || ""))) errors.push(`#${index} missing source`);
    });
    return errors;
}

/* شو لازم ينبعت هلأ: المتابعات المستحقة أول، بعدين جهات جديدة بترتيب الملف. */
function planSends({ contacts, records, now = new Date(), sentToday, totalSent }) {
    const room = Math.max(0, dailyLimit(totalSent) - sentToday);
    if (!room) return [];

    const byEmail = new Map(records.map(record => [normalizeEmail(record.email), record]));
    const plan = [];

    for (const contact of contacts) {
        if (plan.length >= room) break;
        if (contact.skip) continue;
        const record = byEmail.get(normalizeEmail(contact.email));
        if (record?.status === "sent" && !record.followupSentAt && record.firstSentAt &&
            now.getTime() - new Date(record.firstSentAt).getTime() >= FOLLOWUP_AFTER_DAYS * DAY_MS) {
            plan.push({ contact, kind: "followup" });
        }
    }

    for (const contact of contacts) {
        if (plan.length >= room) break;
        if (contact.skip) continue;
        if (!byEmail.has(normalizeEmail(contact.email))) plan.push({ contact, kind: "first" });
    }

    return plan;
}

function unsubscribeToken(email, secret) {
    return crypto.createHmac("sha256", String(secret))
        .update(`outreach-unsubscribe:${normalizeEmail(email)}`)
        .digest("base64url")
        .slice(0, 32);
}

function verifyUnsubscribeToken(email, token, secret) {
    const expected = Buffer.from(unsubscribeToken(email, secret));
    const given = Buffer.from(String(token || ""));
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function unsubscribeUrl(apiBase, email, secret) {
    const params = new URLSearchParams({ e: normalizeEmail(email), t: unsubscribeToken(email, secret) });
    return `${apiBase.replace(/\/$/, "")}/outreach/unsubscribe?${params}`;
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

/* الحقائق من amenities-data.js والأسعار الشهرية اللي أكدها المالك (2026-11-21). */
const COPY = {
    en: {
        subject: {
            embassy: "Furnished long-stay apartments in Shmeisani for embassy staff",
            un: "Furnished apartments in Amman for staff and mission teams",
            ngo: "Furnished apartments in Amman for staff and mission teams",
            rights: "Furnished apartments in Amman for visiting teams and delegations"
        },
        greeting: "Dear {org} team,",
        intro: {
            embassy: "We are writing to the Embassy's administration about housing for diplomats, staff on assignment and visiting delegations in Amman.",
            un: "We are writing about housing for international staff, consultants and mission teams on assignment in Jordan.",
            ngo: "We are writing about housing for international staff, consultants and mission teams on assignment in Jordan.",
            rights: "We are writing about housing for visiting researchers, delegations and teams working in Jordan."
        },
        facts: [
            "HIJAZI Apartments rents fully furnished apartments in Shmeisani, Amman, next to Abdali. We have more than 20 apartments of very different sizes, so a whole team can stay with us.",
            "Our premium apartments are 220 m² with 3 bedrooms (one master), 3 bathrooms, a living room, a guest room, an equipped kitchen and a laundry room, and sleeps up to 7–8 people. It has fiber internet, central heating, 5 air conditioners and a dedicated indoor parking space, with free housekeeping."
        ],
        ratesTitle: "Long-stay rates for the whole apartment:",
        rates: [
            "1 month: 3,250 JOD",
            "6-month booking: 2,500 JOD per month",
            "12-month booking: 2,000 JOD per month"
        ],
        invoice: "We issue official invoices.",
        closing: `Photos and details: ${MONTHLY_PAGE_EN}\nWe would be glad to arrange a viewing or send a formal quotation. Phone / WhatsApp: ${PHONE}`,
        signature: "Kind regards,\nHIJAZI Apartments\nYoussef Ben Tashfin St., Shmeisani, Amman, Jordan",
        followupSubject: "Follow-up: {subject}",
        followupBody: "A short follow-up on our message last week about furnished 3-bedroom apartments in Shmeisani, Amman, next to Abdali. If you have already replied, thank you, and please ignore this note.",
        optOut: "If you would rather not hear from us, use this link and we will not write again:"
    },
    ar: {
        subject: {
            embassy: "شقق مفروشة للإقامة الطويلة في الشميساني لموظفي السفارة",
            un: "شقق مفروشة في عمّان للموظفين وفرق المهمات",
            ngo: "شقق مفروشة في عمّان للموظفين وفرق المهمات",
            rights: "شقق مفروشة في عمّان للوفود والفرق الزائرة"
        },
        greeting: "السادة {org} المحترمين،",
        intro: {
            embassy: "تحية طيبة، نتواصل مع إدارة السفارة بخصوص سكن الدبلوماسيين والموظفين المنتدبين والوفود الزائرة في عمّان.",
            un: "تحية طيبة، نتواصل معكم بخصوص سكن الموظفين والخبراء وفرق المهمات العاملة في الأردن.",
            ngo: "تحية طيبة، نتواصل معكم بخصوص سكن الموظفين والخبراء وفرق المهمات العاملة في الأردن.",
            rights: "تحية طيبة، نتواصل معكم بخصوص سكن الباحثين والوفود والفرق الزائرة العاملة في الأردن."
        },
        facts: [
            "شقق حجازي المفروشة تؤجر شققًا مفروشة بالكامل في الشميساني بعمّان، بجانب العبدلي. لدينا أكثر من 20 شقة بأحجام مختلفة جدًا، فيمكن للفريق كله أن يقيم لدينا.",
            "مساحة شققنا الفاخرة 220 م²، فيها 3 غرف نوم (إحداها ماستر)، و3 حمامات، وصالة، وغرفة ضيوف، ومطبخ مجهز، وغرفة غسيل، وتتسع لـ 7 إلى 8 أشخاص. وفيها إنترنت فايبر، وتدفئة مركزية، و5 مكيفات، وموقف سيارة داخلي خاص، مع خدمة تنظيف مجانية."
        ],
        ratesTitle: "أسعار الإقامة الطويلة للشقة كاملة:",
        rates: [
            "شهر واحد: 3,250 دينار",
            "حجز 6 أشهر: 2,500 دينار شهريًا",
            "حجز سنة: 2,000 دينار شهريًا"
        ],
        invoice: "نصدر فواتير رسمية.",
        closing: `الصور والتفاصيل: ${MONTHLY_PAGE_AR}\nيسعدنا ترتيب زيارة للشقة أو إرسال عرض سعر رسمي. هاتف / واتساب: ${PHONE}`,
        signature: "مع التحية،\nشقق حجازي المفروشة\nشارع يوسف بن تاشفين، الشميساني، عمّان، الأردن",
        followupSubject: "متابعة: {subject}",
        followupBody: "متابعة قصيرة لرسالتنا الأسبوع الماضي بخصوص الشقق المفروشة ذات الثلاث غرف نوم في الشميساني بجانب العبدلي. إذا كنتم قد رددتم، شكرًا لكم، ونرجو تجاهل هذه الرسالة.",
        optOut: "إذا كنتم لا ترغبون بمراسلات أخرى منا، استخدموا هذا الرابط ولن نراسلكم مجددًا:"
    }
};

/* رسالة المكاتب (سياحة علاجية وتسهيل طبي): نص المالك 2026-12-02. العمولة 10% بعد إقامة الضيف والتأكد أنه جاء عن طريق المكتب.
   أوقات المستشفيات من القياسات المنشورة بالموقع (خرائط جوجل وOpenStreetMap، نوفمبر 2026). */
const AGENCY_COPY = {
    ar: {
        subject: "شراكة لإقامة المرضى ومرافقيهم في عمّان، بعمولة 10%",
        greeting: "السادة فريق {org} المحترمين،",
        body: [
            "تحية طيبة، وبعد،",
            "نحن شقق حجازي المفروشة في منطقة الشميساني بعمّان، القريبة من أهم المستشفيات. لدينا أكثر من 20 شقة بأحجام مختلفة جدًا تناسب جميع الأعداد، من المريض ومرافق واحد إلى العائلة الكبيرة.",
            "نعرض عليكم التعاون في إسكان المرضى ومرافقيهم الذين ترسلونهم إلى الأردن، مقابل عمولة قدرها 10% من قيمة كل حجز يصلنا عن طريقكم. تُدفع العمولة بعد إقامة الضيف والتأكد من أنه جاء عن طريقكم.",
            "ما نقدمه لمرضاكم:\n- شققنا الفاخرة مساحتها 220 مترًا مربعًا، فيها 3 غرف نوم و3 حمامات، وتتسع لسبعة أو ثمانية أشخاص.\n- خصم 50% على التحاليل المخبرية و30% على الأشعة، وخصم يصل إلى 15% في مستشفيات عمّان، نرتبه بأنفسنا مع الأطباء.\n- كراسٍ متحركة للتنقل بين الموقف والشقة، وموقف داخلي خاص، وتنظيف مجاني، وإنترنت فايبر، ومطبخ مجهز وغرفة غسيل.\n- لا دفع ولا عربون قبل الوصول، ويمكن إلغاء الحجز أو تعديله مجانًا.",
            "أسعار شهرية للإقامات الطويلة:\n- شهر واحد: 3,250 دينارًا\n- حجز 6 أشهر: 2,500 دينار شهريًا\n- حجز سنة: 2,000 دينار شهريًا",
            "المستشفيات القريبة منا:\n- مشيًا على الأقدام: المستشفى التخصصي 8 دقائق، ومستشفى الشميساني 13 دقيقة، ومستشفى فلسطين 20 دقيقة.\n- بالسيارة: المستشفى الاستشاري نحو 4 دقائق، ومستشفى الحدائق نحو 5 دقائق، والمستشفى الإسلامي نحو 6 دقائق، ومركز الحسين للسرطان نحو 6 دقائق، والمركز العربي الطبي نحو 6 دقائق، ومستشفى الخالدي نحو 6 دقائق، ومستشفى الجامعة الأردنية نحو 6 دقائق، ومستشفى الأردن نحو 7 دقائق، ومستشفى العبدلي نحو 7 دقائق.\n- الأوقات تقريبية، وتختلف بالسيارة حسب الازدحام.",
            `للتواصل السريع على واتساب: ${PHONE}\nالموقع: ${SITE_URL}/apartments-medical-amman.html`
        ],
        signature: "مع خالص التحية،\nشقق حجازي المفروشة، عمّان\nشارع يوسف بن تاشفين، الشميساني، عمّان، الأردن",
        followupSubject: "متابعة: {subject}",
        followupBody: "متابعة قصيرة لرسالتنا الأسبوع الماضي: نعرض على مكتبكم عمولة 10% عن كل مريض أو مرافق يقيم لدينا عن طريقكم، تُدفع بعد إقامته. لدينا أكثر من 20 شقة مفروشة بأحجام مختلفة في الشميساني بعمّان، قرب أهم المستشفيات، مع خصومات على التحاليل والأشعة والمستشفيات، ولا دفع قبل الوصول. إذا كنتم قد رددتم، شكرًا لكم، ونرجو تجاهل هذه الرسالة.",
        optOut: COPY.ar.optOut
    },
    en: {
        subject: "Partnership: housing your patients and their companions in Amman, 10% commission",
        greeting: "Dear {org} team,",
        body: [
            "We are HIJAZI Apartments in Shmeisani, Amman, close to the city's main hospitals. We have more than 20 furnished apartments of very different sizes, suitable for any group, from one patient with a companion to a large family.",
            "We would like to host the patients and companions you send to Jordan, and we offer a 10% commission on every booking that comes through you. The commission is paid after the guest's stay, once we confirm the guest came through you.",
            "What your patients get:\n- Our premium apartments are 220 m² with 3 bedrooms and 3 bathrooms, sleeping 7 to 8 people.\n- 50% off laboratory tests, 30% off radiology and up to 15% at hospitals in Amman, which we arrange ourselves with the doctors.\n- Wheelchairs between the car park and the apartment, a private indoor parking space, free housekeeping, fiber internet, an equipped kitchen and a laundry room.\n- No payment or deposit before arrival, and free cancellation or changes.",
            "Monthly rates for long stays:\n- 1 month: 3,250 JOD\n- 6-month booking: 2,500 JOD per month\n- 12-month booking: 2,000 JOD per month",
            "Hospitals near us:\n- On foot: the Specialty Hospital 8 minutes, Shmeisani Hospital 13 minutes, Palestine Hospital 20 minutes.\n- By car: Istishari Hospital about 4 minutes, Gardens Hospital about 5, the Islamic Hospital about 6, King Hussein Cancer Center about 6, Arab Medical Center about 6, Al Khalidi Hospital about 6, Jordan University Hospital about 6, Jordan Hospital about 7, Abdali Hospital about 7.\n- Times are approximate; by car they depend on traffic.",
            `WhatsApp: ${PHONE}\nWebsite: ${SITE_URL}/apartments-medical-amman-en.html`
        ],
        signature: "Kind regards,\nHIJAZI Apartments, Amman\nYoussef Ben Tashfin St., Shmeisani, Amman, Jordan",
        followupSubject: "Follow-up: {subject}",
        followupBody: "A short follow-up on our message last week: we offer your office a 10% commission on every patient or companion who stays with us through you, paid after the stay. We have more than 20 furnished apartments of different sizes in Shmeisani, Amman, close to the main hospitals, with discounts on lab tests, radiology and hospitals, and no payment before arrival. If you have already replied, thank you, and please ignore this note.",
        optOut: COPY.en.optOut
    },
    /* الفرنسي لمكاتب المغرب العربي (تونس والجزائر والمغرب): نفس النص العربي. أسماء المستشفيات بالإنجليزي لأنها أسماؤها الرسمية،
       والرابط للصفحة الإنجليزية لأن الموقع ما فيه فرنسي. */
    fr: {
        subject: "Partenariat : hébergement de vos patients et de leurs accompagnants à Amman, commission de 10 %",
        greeting: "À l'attention de l'équipe {org},",
        body: [
            "Madame, Monsieur,",
            "Nous sommes HIJAZI Apartments, dans le quartier de Shmeisani à Amman (Jordanie), à proximité des principaux hôpitaux de la ville. Nous disposons de plus de 20 appartements meublés de tailles très variées, adaptés à tous les groupes, du patient avec un accompagnant à la grande famille.",
            "Nous vous proposons de collaborer pour l'hébergement des patients et des accompagnants que vous envoyez en Jordanie, avec une commission de 10 % sur chaque réservation qui nous parvient par votre intermédiaire. La commission est versée après le séjour du client, une fois confirmé qu'il est venu par votre intermédiaire.",
            "Ce que nous offrons à vos patients :\n- Nos appartements haut de gamme font 220 m², avec 3 chambres et 3 salles de bain, et accueillent 7 à 8 personnes.\n- 50 % de réduction sur les analyses de laboratoire, 30 % sur la radiologie et jusqu'à 15 % dans les hôpitaux d'Amman, que nous organisons nous-mêmes avec les médecins.\n- Des fauteuils roulants entre le parking et l'appartement, une place de parking intérieure privée, le ménage gratuit, Internet par fibre optique, une cuisine équipée et une buanderie.\n- Aucun paiement ni acompte avant l'arrivée, et annulation ou modification gratuites.",
            "Tarifs mensuels pour les longs séjours :\n- 1 mois : 3 250 JOD\n- Réservation de 6 mois : 2 500 JOD par mois\n- Réservation d'un an : 2 000 JOD par mois",
            "Hôpitaux proches :\n- À pied : Specialty Hospital 8 minutes, Shmeisani Hospital 13 minutes, Palestine Hospital 20 minutes.\n- En voiture : Istishari Hospital environ 4 minutes, Gardens Hospital environ 5, Islamic Hospital environ 6, King Hussein Cancer Center environ 6, Arab Medical Center environ 6, Al Khalidi Hospital environ 6, Jordan University Hospital environ 6, Jordan Hospital environ 7, Abdali Hospital environ 7.\n- Les durées sont approximatives ; en voiture, elles dépendent de la circulation.",
            `WhatsApp : ${PHONE}\nSite (en anglais) : ${SITE_URL}/apartments-medical-amman-en.html`
        ],
        signature: "Cordialement,\nHIJAZI Apartments, Amman\nRue Youssef Ben Tachfine, Shmeisani, Amman, Jordanie",
        followupSubject: "Relance : {subject}",
        followupBody: "Une courte relance de notre message de la semaine dernière : nous proposons à votre agence une commission de 10 % sur chaque patient ou accompagnant qui séjourne chez nous par votre intermédiaire, versée après le séjour. Nous disposons de plus de 20 appartements meublés de différentes tailles à Shmeisani, Amman, près des principaux hôpitaux, avec des réductions sur les analyses, la radiologie et les hôpitaux, et aucun paiement avant l'arrivée. Si vous nous avez déjà répondu, merci, et veuillez ignorer ce message.",
        optOut: "Si vous ne souhaitez plus recevoir nos messages, utilisez ce lien et nous ne vous écrirons plus :"
    }
};

/* رسائل الحملة الثانية (2026-12-04): المكاتب الصحية بالسفارات، الجمعيات اللي بتعالج مرضى بالأردن، ومكاتب السفر العامة.
   نفس الحقائق المنشورة بالموقع (amenities-data.js والأسعار الشهرية وأوقات المستشفيات)، بدون أي معلومة جديدة. */
const HOSPITALS_AR = "المستشفيات القريبة منا:\n- مشيًا على الأقدام: المستشفى التخصصي 8 دقائق، ومستشفى الشميساني 13 دقيقة، ومستشفى فلسطين 20 دقيقة.\n- بالسيارة: المستشفى الاستشاري نحو 4 دقائق، ومستشفى الحدائق نحو 5 دقائق، والمستشفى الإسلامي نحو 6 دقائق، ومركز الحسين للسرطان نحو 6 دقائق، والمركز العربي الطبي نحو 6 دقائق، ومستشفى الخالدي نحو 6 دقائق، ومستشفى الجامعة الأردنية نحو 6 دقائق، ومستشفى الأردن نحو 7 دقائق، ومستشفى العبدلي نحو 7 دقائق.\n- الأوقات تقريبية، وتختلف بالسيارة حسب الازدحام.";
const HOSPITALS_EN = "Hospitals near us:\n- On foot: the Specialty Hospital 8 minutes, Shmeisani Hospital 13 minutes, Palestine Hospital 20 minutes.\n- By car: Istishari Hospital about 4 minutes, Gardens Hospital about 5, the Islamic Hospital about 6, King Hussein Cancer Center about 6, Arab Medical Center about 6, Al Khalidi Hospital about 6, Jordan University Hospital about 6, Jordan Hospital about 7, Abdali Hospital about 7.\n- Times are approximate; by car they depend on traffic.";
const RATES_AR = "أسعار شهرية للإقامات الطويلة (للشقة كاملة):\n- شهر واحد: 3,250 دينارًا\n- حجز 6 أشهر: 2,500 دينار شهريًا\n- حجز سنة: 2,000 دينار شهريًا";
const RATES_EN = "Monthly rates for long stays (whole apartment):\n- 1 month: 3,250 JOD\n- 6-month booking: 2,500 JOD per month\n- 12-month booking: 2,000 JOD per month";
const RATES_FR = "Tarifs mensuels pour les longs séjours (appartement entier) :\n- 1 mois : 3 250 JOD\n- Réservation de 6 mois : 2 500 JOD par mois\n- Réservation d'un an : 2 000 JOD par mois";
const PATIENT_CARE_AR = "ما نقدمه للمرضى ومرافقيهم:\n- شققنا الفاخرة مساحتها 220 مترًا مربعًا، فيها 3 غرف نوم و3 حمامات وتتسع لسبعة أو ثمانية أشخاص، فيقيم المريض مع عائلته ومرافقيه في مكان واحد.\n- مطبخ مجهز وغرفة غسيل، وتنظيف مجاني، وإنترنت فايبر، وتدفئة مركزية ومكيفات.\n- كراسٍ متحركة للتنقل بين الموقف والشقة، وموقف سيارة داخلي خاص.\n- خصم 50% على التحاليل المخبرية و30% على الأشعة، وخصم يصل إلى 15% في مستشفيات عمّان، نرتبه بأنفسنا مع الأطباء.\n- لا دفع ولا عربون قبل الوصول، ويمكن إلغاء الحجز أو تعديله مجانًا، ونصدر فواتير رسمية.";
const PATIENT_CARE_EN = "What patients and their companions get:\n- Our premium apartments are 220 m² with 3 bedrooms and 3 bathrooms, sleeping 7 to 8, so a patient can stay with family and companions in one place.\n- An equipped kitchen and laundry room, free housekeeping, fiber internet, central heating and air conditioning.\n- Wheelchairs between the car park and the apartment, and a private indoor parking space.\n- 50% off laboratory tests, 30% off radiology and up to 15% at hospitals in Amman, which we arrange ourselves with the doctors.\n- No payment or deposit before arrival, free cancellation or changes, and official invoices.";
const STAY_AR = "ما نقدمه للضيوف:\n- شققنا الفاخرة مساحتها 220 مترًا مربعًا، فيها 3 غرف نوم (إحداها ماستر) و3 حمامات وصالة وغرفة ضيوف، وتتسع لسبعة أو ثمانية أشخاص، فتناسب العائلات والمجموعات.\n- مطبخ مجهز وغرفة غسيل، وتنظيف مجاني، وإنترنت فايبر، وتدفئة مركزية و5 مكيفات، وموقف سيارة داخلي خاص.\n- موقع في الشميساني بجانب العبدلي، والمطاعم والمقاهي والصيدليات ومحلات البقالة على بعد دقائق مشيًا، والمستشفيات قريبة لمن يحتاجها.\n- لا دفع ولا عربون قبل الوصول، ويمكن إلغاء الحجز أو تعديله مجانًا، ونصدر فواتير رسمية.";
const STAY_EN = "What your guests get:\n- Our premium apartments are 220 m² with 3 bedrooms (one master), 3 bathrooms, a living room and a guest room, sleeping 7 to 8, ideal for families and groups.\n- An equipped kitchen and laundry room, free housekeeping, fiber internet, central heating, 5 air conditioners and a private indoor parking space.\n- A location in Shmeisani next to Abdali, with restaurants, cafés, pharmacies and grocery shops a few minutes' walk away, and the main hospitals close by.\n- No payment or deposit before arrival, free cancellation or changes, and official invoices.";
const STAY_FR = "Ce que nous offrons à vos clients :\n- Nos appartements haut de gamme font 220 m², avec 3 chambres (dont une suite parentale), 3 salles de bain, un salon et une chambre d'amis, pour 7 à 8 personnes : idéal pour les familles et les groupes.\n- Cuisine équipée et buanderie, ménage gratuit, Internet par fibre optique, chauffage central, 5 climatiseurs et une place de parking intérieure privée.\n- Un emplacement à Shmeisani, à côté d'Abdali, avec restaurants, cafés, pharmacies et épiceries à quelques minutes à pied, et les principaux hôpitaux à proximité.\n- Aucun paiement ni acompte avant l'arrivée, annulation ou modification gratuites, et factures officielles.";

const PARTNER_COPY = {
    health: {
        ar: {
            subject: "سكن مفروش قرب مستشفيات عمّان للمرضى ومرافقيهم",
            greeting: "السادة {org} المحترمين،",
            body: [
                "تحية طيبة، وبعد،",
                "نحن شقق حجازي المفروشة في منطقة الشميساني بعمّان، القريبة من أهم المستشفيات. لدينا أكثر من 20 شقة مفروشة بأحجام مختلفة جدًا تناسب جميع الأعداد، من المريض ومرافق واحد إلى العائلة الكبيرة، وللإقامات القصيرة والطويلة.",
                "نتواصل معكم لأنكم تتابعون مواطنيكم القادمين للعلاج في الأردن. يسعدنا أن نكون خيارًا مريحًا لإقامتهم وإقامة مرافقيهم طوال فترة العلاج، أيًّا كانت حالتهم، وأن نتعاون معكم مباشرة في ترتيب السكن.",
                PATIENT_CARE_AR,
                RATES_AR,
                HOSPITALS_AR,
                `للتواصل السريع على واتساب: ${PHONE}\nالموقع: ${SITE_URL}/apartments-medical-amman.html`
            ],
            signature: "مع خالص التحية،\nشقق حجازي المفروشة، عمّان\nشارع يوسف بن تاشفين، الشميساني، عمّان، الأردن",
            followupSubject: "متابعة: {subject}",
            followupBody: "متابعة قصيرة لرسالتنا الأسبوع الماضي: لدينا أكثر من 20 شقة مفروشة في الشميساني بعمّان، قرب أهم المستشفيات، تناسب المرضى ومرافقيهم مهما كان عددهم، مع خصومات على التحاليل والأشعة والمستشفيات، ولا دفع قبل الوصول. يسعدنا التعاون معكم في ترتيب سكن مواطنيكم. إذا كنتم قد رددتم، شكرًا لكم، ونرجو تجاهل هذه الرسالة.",
            optOut: COPY.ar.optOut
        },
        en: {
            subject: "Furnished housing near Amman's hospitals for patients and their companions",
            greeting: "Dear {org},",
            body: [
                "We are HIJAZI Apartments in Shmeisani, Amman, close to the city's main hospitals. We have more than 20 furnished apartments of very different sizes, for short and long stays, from one patient with a companion to a large family.",
                "We are writing because you look after your citizens who come to Jordan for treatment. We would be glad to offer them and their companions a comfortable place to stay for the whole treatment, whatever their condition, and to arrange housing with you directly.",
                PATIENT_CARE_EN,
                RATES_EN,
                HOSPITALS_EN,
                `WhatsApp: ${PHONE}\nWebsite: ${SITE_URL}/apartments-medical-amman-en.html`
            ],
            signature: "Kind regards,\nHIJAZI Apartments, Amman\nYoussef Ben Tashfin St., Shmeisani, Amman, Jordan",
            followupSubject: "Follow-up: {subject}",
            followupBody: "A short follow-up on our message last week: we have more than 20 furnished apartments in Shmeisani, Amman, close to the main hospitals, for patients and companions of any group size, with discounts on lab tests, radiology and hospitals, and no payment before arrival. We would be glad to arrange housing for your citizens. If you have already replied, thank you, and please ignore this note.",
            optOut: COPY.en.optOut
        }
    },
    charity: {
        ar: {
            subject: "سكن مفروش قرب مستشفيات عمّان للمرضى الذين تكفلونهم ومرافقيهم",
            greeting: "السادة {org} المحترمين،",
            body: [
                "تحية طيبة، وبعد،",
                "نحن شقق حجازي المفروشة في منطقة الشميساني بعمّان، القريبة من أهم المستشفيات. لدينا أكثر من 20 شقة مفروشة بأحجام مختلفة جدًا تناسب جميع الأعداد، للإقامات القصيرة والطويلة.",
                "نتواصل معكم لأنكم ترعون مرضى يتلقون العلاج في الأردن. يسعدنا أن نوفر لهم ولمرافقيهم سكنًا مريحًا قريبًا من المستشفيات طوال فترة العلاج، أيًّا كانت حالتهم، وأن نتفق معكم على ترتيب يناسب الإقامات الطويلة.",
                PATIENT_CARE_AR,
                RATES_AR,
                HOSPITALS_AR,
                `للتواصل السريع على واتساب: ${PHONE}\nالموقع: ${SITE_URL}/apartments-medical-amman.html`
            ],
            signature: "مع خالص التحية،\nشقق حجازي المفروشة، عمّان\nشارع يوسف بن تاشفين، الشميساني، عمّان، الأردن",
            followupSubject: "متابعة: {subject}",
            followupBody: "متابعة قصيرة لرسالتنا الأسبوع الماضي: لدينا أكثر من 20 شقة مفروشة في الشميساني بعمّان، قرب أهم المستشفيات، تناسب المرضى ومرافقيهم مهما كان عددهم، بأسعار شهرية للإقامات الطويلة، ونصدر فواتير رسمية، ولا دفع قبل الوصول. إذا كنتم قد رددتم، شكرًا لكم، ونرجو تجاهل هذه الرسالة.",
            optOut: COPY.ar.optOut
        },
        en: {
            subject: "Furnished housing near Amman's hospitals for the patients you support",
            greeting: "Dear {org} team,",
            body: [
                "We are HIJAZI Apartments in Shmeisani, Amman, close to the city's main hospitals. We have more than 20 furnished apartments of very different sizes, for short and long stays.",
                "We are writing because you support patients who are treated in Jordan. We would be glad to give them and their companions a comfortable place to stay near the hospitals for the whole treatment, whatever their condition, and to agree an arrangement with you that suits long stays.",
                PATIENT_CARE_EN,
                RATES_EN,
                HOSPITALS_EN,
                `WhatsApp: ${PHONE}\nWebsite: ${SITE_URL}/apartments-medical-amman-en.html`
            ],
            signature: "Kind regards,\nHIJAZI Apartments, Amman\nYoussef Ben Tashfin St., Shmeisani, Amman, Jordan",
            followupSubject: "Follow-up: {subject}",
            followupBody: "A short follow-up on our message last week: we have more than 20 furnished apartments in Shmeisani, Amman, close to the main hospitals, for patients and companions of any group size, with monthly rates for long stays, official invoices and no payment before arrival. If you have already replied, thank you, and please ignore this note.",
            optOut: COPY.en.optOut
        }
    },
    travel: {
        ar: {
            subject: "شراكة لإقامة عملائكم في شقق مفروشة في عمّان، بعمولة 10%",
            greeting: "السادة فريق {org} المحترمين،",
            body: [
                "تحية طيبة، وبعد،",
                "نحن شقق حجازي المفروشة في منطقة الشميساني بعمّان، بجانب العبدلي. لدينا أكثر من 20 شقة مفروشة بأحجام مختلفة جدًا تناسب جميع الأعداد، من الزوجين إلى العائلة الكبيرة والمجموعات، للإقامات القصيرة والطويلة.",
                "نعرض عليكم التعاون في إسكان عملائكم القادمين إلى الأردن، للسياحة أو العمل أو العلاج أو الإقامة الطويلة، مقابل عمولة قدرها 10% من قيمة كل حجز يصلنا عن طريقكم. تُدفع العمولة بعد إقامة الضيف والتأكد من أنه جاء عن طريقكم.",
                STAY_AR,
                RATES_AR,
                `نرسل لكم أسعار الليلة حسب التواريخ وعدد الضيوف عند الطلب.\nللتواصل السريع على واتساب: ${PHONE}\nالموقع: ${SITE_URL}/apartments-amman.html`
            ],
            signature: "مع خالص التحية،\nشقق حجازي المفروشة، عمّان\nشارع يوسف بن تاشفين، الشميساني، عمّان، الأردن",
            followupSubject: "متابعة: {subject}",
            followupBody: "متابعة قصيرة لرسالتنا الأسبوع الماضي: نعرض على مكتبكم عمولة 10% عن كل ضيف يقيم لدينا عن طريقكم، تُدفع بعد إقامته. لدينا أكثر من 20 شقة مفروشة بأحجام مختلفة في الشميساني بعمّان، بجانب العبدلي، تناسب العائلات والمجموعات، ولا دفع قبل الوصول. إذا كنتم قد رددتم، شكرًا لكم، ونرجو تجاهل هذه الرسالة.",
            optOut: COPY.ar.optOut
        },
        en: {
            subject: "Partnership: furnished apartments in Amman for your clients, 10% commission",
            greeting: "Dear {org} team,",
            body: [
                "We are HIJAZI Apartments in Shmeisani, Amman, next to Abdali. We have more than 20 furnished apartments of very different sizes, from couples to large families and groups, for short and long stays.",
                "We would like to host the clients you send to Jordan, whether they travel for tourism, business, medical treatment or a long stay, and we offer a 10% commission on every booking that comes through you. The commission is paid after the guest's stay, once we confirm the guest came through you.",
                STAY_EN,
                RATES_EN,
                `We send nightly rates for your dates and group size on request.\nWhatsApp: ${PHONE}\nWebsite: ${SITE_URL}/apartments-amman-en.html`
            ],
            signature: "Kind regards,\nHIJAZI Apartments, Amman\nYoussef Ben Tashfin St., Shmeisani, Amman, Jordan",
            followupSubject: "Follow-up: {subject}",
            followupBody: "A short follow-up on our message last week: we offer your agency a 10% commission on every guest who stays with us through you, paid after the stay. We have more than 20 furnished apartments of different sizes in Shmeisani, Amman, next to Abdali, ideal for families and groups, with no payment before arrival. If you have already replied, thank you, and please ignore this note.",
            optOut: COPY.en.optOut
        },
        fr: {
            subject: "Partenariat : appartements meublés à Amman pour vos clients, commission de 10 %",
            greeting: "À l'attention de l'équipe {org},",
            body: [
                "Madame, Monsieur,",
                "Nous sommes HIJAZI Apartments, dans le quartier de Shmeisani à Amman (Jordanie), à côté d'Abdali. Nous disposons de plus de 20 appartements meublés de tailles très variées, du couple à la grande famille et aux groupes, pour des séjours courts ou longs.",
                "Nous vous proposons d'héberger les clients que vous envoyez en Jordanie, qu'ils viennent pour le tourisme, le travail, des soins ou un long séjour, avec une commission de 10 % sur chaque réservation qui nous parvient par votre intermédiaire. La commission est versée après le séjour du client, une fois confirmé qu'il est venu par votre intermédiaire.",
                STAY_FR,
                RATES_FR,
                `Nous envoyons nos tarifs à la nuit selon vos dates et la taille du groupe, sur demande.\nWhatsApp : ${PHONE}\nSite (en anglais) : ${SITE_URL}/apartments-amman-en.html`
            ],
            signature: "Cordialement,\nHIJAZI Apartments, Amman\nRue Youssef Ben Tachfine, Shmeisani, Amman, Jordanie",
            followupSubject: "Relance : {subject}",
            followupBody: "Une courte relance de notre message de la semaine dernière : nous proposons à votre agence une commission de 10 % sur chaque client qui séjourne chez nous par votre intermédiaire, versée après le séjour. Nous disposons de plus de 20 appartements meublés de différentes tailles à Shmeisani, Amman, à côté d'Abdali, idéaux pour les familles et les groupes, sans paiement avant l'arrivée. Si vous nous avez déjà répondu, merci, et veuillez ignorer ce message.",
            optOut: AGENCY_COPY.fr.optOut
        }
    }
};

function renderEmail(blocks, subject, lang) {
    const text = blocks.join("\n\n");
    const dir = lang === "ar" ? "rtl" : "ltr";
    const html = `<div dir="${dir}" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#222">` +
        blocks.map(block => `<p>${escapeHtml(block).replace(/\n/g, "<br>")
            .replace(/(https:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`).join("") +
        "</div>";
    return { subject, text, html };
}

function buildAgencyEmail(contact, kind, optOutUrl) {
    const table = PARTNER_COPY[contact.type] || AGENCY_COPY;
    const copy = table[contact.lang] || table.en;
    const greeting = copy.greeting.replace("{org}", contact.org);
    const blocks = kind === "followup"
        ? [greeting, copy.followupBody, copy.body[copy.body.length - 1], copy.signature, `${copy.optOut}\n${optOutUrl}`]
        : [greeting, ...copy.body, copy.signature, `${copy.optOut}\n${optOutUrl}`];
    const subject = kind === "followup" ? copy.followupSubject.replace("{subject}", copy.subject) : copy.subject;
    return renderEmail(blocks, subject, contact.lang);
}

function buildOutreachEmail(contact, kind, optOutUrl) {
    if (contact.type === "agency" || PARTNER_COPY[contact.type]) return buildAgencyEmail(contact, kind, optOutUrl);
    const copy = COPY[contact.lang] || COPY.en;
    const baseSubject = copy.subject[contact.type];
    const greeting = copy.greeting.replace("{org}", contact.org);
    const rates = copy.rates.map(line => `- ${line}`).join("\n");

    const blocks = kind === "followup"
        ? [greeting, copy.followupBody, `${copy.ratesTitle}\n${rates}`, copy.invoice, copy.closing, copy.signature, `${copy.optOut}\n${optOutUrl}`]
        : [greeting, copy.intro[contact.type], ...copy.facts, `${copy.ratesTitle}\n${rates}`, copy.invoice, copy.closing, copy.signature, `${copy.optOut}\n${optOutUrl}`];

    const subject = kind === "followup"
        ? copy.followupSubject.replace("{subject}", baseSubject)
        : baseSubject;
    return renderEmail(blocks, subject, contact.lang);
}

module.exports = {
    FOLLOWUP_AFTER_DAYS,
    REPLY_EMAIL,
    ammanDayStart,
    isOutreachSendTime,
    dailyLimit,
    normalizeEmail,
    validateContacts,
    planSends,
    unsubscribeToken,
    verifyUnsubscribeToken,
    unsubscribeUrl,
    buildOutreachEmail
};
