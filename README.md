# God's Eye

Scans public traffic-camera snapshots (TfL London, Caltrans California) for objects you type, e.g. "red bus", "car", "bike".
Object detection (TensorFlow.js + COCO-SSD) runs in your browser. New York City DOT cameras are shown on the map but are **view-only**,
because their images don't allow other sites to read them and this static site has no proxy.

Open it on your phone or PC: https://deli6767.github.io/gods-eye/

Files: `index.html`, `app.js`, `scanner.js`, `query.js`, `colour.js`, `map.js`, `sfx.js`, `style.css`, `feeds/` (camera list + loader),
`kit/` (HUD, map style, sounds), `vendor/` (TensorFlow.js, COCO-SSD, model weights).
