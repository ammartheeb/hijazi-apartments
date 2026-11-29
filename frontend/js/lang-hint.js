/*
 * تلميح تغيير اللغة (2026-11-28)
 * سهم ذهبي متقطع بحلقتين يشير إلى زر القائمة، مع فقاعة باللغة الأخرى:
 * الصفحة العربية تكتب "You can change the language here"، والإنجليزية «يمكنك تغيير اللغة من هنا».
 * - على الجوال فقط (حين يكون زر القائمة ظاهرًا).
 * - الصفحة الرئيسية: يظهر في كل مرة تُفتح. باقي الصفحات: أول صفحة منها فقط في كل زيارة (sessionStorage).
 * - يظهر بعد ثانية من فتح الصفحة، يثبت 4 ثوانٍ، ثم يتلاشى ويُحذف من الصفحة.
 * - فوق كل عناصر الصفحة (ومنها شريط التنقل) حتى يصل رأس السهم إلى الزر.
 * - يتحرك على opacity و transform فقط، بلا blur ولا backdrop-filter، ولا يمنع أي نقرة.
 * - يختفي فورًا عند التمرير أو فتح القائمة أو تغيير حجم الشاشة.
 */
(function () {
    "use strict";

    var KEY = "hijaziLangHintShown";
    var DELAY = 1000, FADE_IN = 700, STAY = 4000, FADE_OUT = 1400;

    function alreadyShown() {
        try { return sessionStorage.getItem(KEY) === "1"; } catch (e) { return false; }
    }
    function markShown() {
        try { sessionStorage.setItem(KEY, "1"); } catch (e) { /* تصفح خاص */ }
    }

    // مسار السهم: من الذيل (150,98) إلى الرأس (22,10) مع حلقتين في المنتصف
    function arrowPath() {
        var tail = [150, 98], tip = [22, 10];
        var dx = tip[0] - tail[0], dy = tip[1] - tail[1], len = Math.hypot(dx, dy);
        var ux = dx / len, uy = dy / len, px = -uy, py = ux;
        var R = 10, f0 = 0.3, f1 = 0.52, N = 160, out = [];
        for (var i = 0; i <= N; i++) {
            var g = i / N, f, th = 0;
            if (g < 0.2) { f = f0 * g / 0.2; }
            else if (g < 0.7) { var h = (g - 0.2) / 0.5; f = f0 + (f1 - f0) * h; th = 4 * Math.PI * h; }
            else { f = f1 + (1 - f1) * (g - 0.7) / 0.3; }
            var along = len * f + R * Math.sin(th);
            var perp = 12 * Math.sin(Math.PI * f) + R * (1 - Math.cos(th));
            out.push((tail[0] + ux * along + px * perp).toFixed(1) + " " + (tail[1] + uy * along + py * perp).toFixed(1));
        }
        return "M" + out.join(" L");
    }

    function injectStyle() {
        if (document.getElementById("langHintStyle")) return;
        var css = document.createElement("style");
        css.id = "langHintStyle";
        css.textContent =
            ".lang-hint{position:fixed;z-index:2147483000;width:0;height:0;direction:ltr;pointer-events:none;opacity:0;" +
            "font-family:'Segoe UI',Tahoma,Arial,sans-serif}" +
            ".lang-hint-arrow{position:absolute;left:-22px;top:-10px;overflow:visible}" +
            ".lang-hint.flip .lang-hint-arrow{left:-138px;transform:scaleX(-1)}" +
            ".lang-hint .lh-shadow{stroke:rgba(0,0,0,.5);stroke-width:5}" +
            ".lang-hint .lh-line{stroke:#f1c75b;stroke-width:2.4;stroke-dasharray:5 5}" +
            ".lang-hint .lh-head{stroke:#f1c75b;stroke-width:2.6}" +
            ".lang-hint-text{position:absolute;top:96px;padding:9px 15px;border-radius:16px;white-space:nowrap;" +
            "background:rgba(10,9,7,.88);color:#fff;font-size:14px;font-weight:700;line-height:1.3;" +
            "border:1px solid rgba(212,160,23,.45);box-shadow:inset 0 1px 0 rgba(255,255,255,.18),0 8px 22px rgba(0,0,0,.4)}" +
            ".lang-hint-text::before{content:'';display:inline-block;width:7px;height:7px;border-radius:50%;" +
            "background:#f1c75b;margin-inline-end:8px;vertical-align:middle}" +
            "@media print{.lang-hint{display:none}}";
        document.head.appendChild(css);
    }

    function isHomePage() {
        var header = document.getElementById("sharedHeader");
        return !!header && header.getAttribute("data-static-active") === "index";
    }

    function show() {
        var home = isHomePage();
        if (!home && alreadyShown()) return;
        var toggler = document.querySelector("#sharedHeader .navbar-toggler");
        if (!toggler) return;
        var r = toggler.getBoundingClientRect();
        // على الشاشات الكبيرة القائمة ظاهرة ولا يوجد زر؛ ولا نظهر إن نزل الزائر أو فتح القائمة
        if (!r.width || !r.height || r.bottom <= 0 || window.scrollY > 30 || toggler.getAttribute("aria-expanded") === "true") return;

        if (!home) markShown();
        injectStyle();

        var isAr = (document.documentElement.lang || "ar").toLowerCase().indexOf("ar") === 0;
        var flip = r.left + r.width / 2 > window.innerWidth / 2;
        var d = arrowPath();

        var box = document.createElement("div");
        box.className = "lang-hint" + (flip ? " flip" : "");
        box.setAttribute("aria-hidden", "true");
        box.innerHTML =
            '<svg class="lang-hint-arrow" width="160" height="104" viewBox="0 0 160 104">' +
            '<g fill="none" stroke-linecap="round" stroke-linejoin="round">' +
            '<path class="lh-shadow" d="' + d + '"/>' +
            '<path class="lh-line" d="' + d + '"/>' +
            '<path class="lh-head" d="M30.4 19.9 L22 10 L34.9 8.3"/>' +
            "</g></svg>" +
            '<div class="lang-hint-text"></div>';
        var text = box.querySelector(".lang-hint-text");
        text.setAttribute("dir", isAr ? "ltr" : "rtl");
        text.setAttribute("lang", isAr ? "en" : "ar");
        text.textContent = isAr ? "You can change the language here" : "يمكنك تغيير اللغة من هنا";

        var cx = r.left + r.width / 2;
        box.style.left = cx + "px";
        box.style.top = (r.bottom + 2) + "px";
        document.body.appendChild(box);

        // الفقاعة عند ذيل السهم، داخل حدود الشاشة بهامش 12px
        var w = text.offsetWidth;
        var want = (flip ? -128 : 128) - w / 2;
        var minL = 12 - cx, maxL = window.innerWidth - 12 - w - cx;
        text.style.left = Math.max(minL, Math.min(maxL, want)) + "px";

        var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        var total = FADE_IN + STAY + FADE_OUT;
        var lift = reduce ? "translateY(0)" : "translateY(6px)";
        var anim = null, done = false;

        function cleanup() {
            if (done) return;
            done = true;
            window.removeEventListener("scroll", dismiss);
            window.removeEventListener("resize", dismiss);
            toggler.removeEventListener("click", dismiss);
            if (box.parentNode) box.parentNode.removeChild(box);
        }
        function dismiss() {
            if (done) return;
            window.removeEventListener("scroll", dismiss);
            if (!box.animate) { cleanup(); return; }
            var current = parseFloat(getComputedStyle(box).opacity) || 0;
            if (anim) anim.cancel();
            var out = box.animate([{ opacity: current }, { opacity: 0 }], { duration: 250, fill: "forwards" });
            out.onfinish = cleanup;
        }

        window.addEventListener("scroll", dismiss, { passive: true });
        window.addEventListener("resize", dismiss);
        toggler.addEventListener("click", dismiss);

        if (!box.animate) {
            box.style.opacity = "1";
            setTimeout(cleanup, FADE_IN + STAY);
            return;
        }
        anim = box.animate(
            [
                { opacity: 0, transform: lift },
                { opacity: 1, transform: "translateY(0)", offset: FADE_IN / total },
                { opacity: 1, transform: "translateY(0)", offset: (FADE_IN + STAY) / total },
                { opacity: 0, transform: "translateY(0)" }
            ],
            { duration: total, easing: "ease-in-out", fill: "forwards" }
        );
        anim.onfinish = cleanup;
    }

    function start() { setTimeout(show, DELAY); }
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", start);
    } else {
        start();
    }
})();
