# Scroll Lab (trial, 2026-12-02)

A trial homepage in the scroll-story style of the open-source Reactive Resume landing page (MIT), rebuilt for HIJAZI Apartments with the site's design standard (dark glass, gold accents). Not part of the live site: it lives outside `frontend/`, so Vercel never publishes it.

- `index.html`: the page body as published to the private claude.ai artifact https://claude.ai/artifact/VtLJpLMEkk7rVuBiNd5bre
- `preview.html`: the same page as a full HTML document; open it in a browser to view it locally.
- `img/`: real apartment photos copied from `frontend/images/apartments/`.

Every fact comes from `frontend/js/amenities-data.js` and the measured hospital times in CLAUDE.md (Google Maps, 2026-11-21). Scenes: hero (facts gather into the living room), hospital distances (pinned, with a road-distance ruler to scale), rooms (pinned deck on desktop, swipe carousel on phone), what every apartment has, paying on arrival (receipt), FAQ, booking call.

Before shipping anything from it: measure scrolling on a phone profile with 4x CPU throttling, as the performance rule requires.
