# God's Eye

Scans public traffic-camera snapshots (TfL London, Caltrans California) for objects you type, e.g. "red bus", "car", "bike".
Object detection (TensorFlow.js + COCO-SSD) runs in your browser. New York City DOT cameras are shown on the map but are **view-only**,
because their images don't allow other sites to read them and this static site has no proxy.

Open it on your phone or PC: https://deli6767.github.io/gods-eye/

Files: `index.html`, `app.js`, `scanner.js`, `query.js`, `colour.js`, `map.js`, `sfx.js`, `style.css`, `feeds/` (camera list + loader),
`kit/` (HUD, map style, sounds), `vendor/` (TensorFlow.js, COCO-SSD, model weights).

## v2 (Dec 13, 2026)
- Region picker built from the data (country, then state/region, then area such as a Caltrans district or NYC borough). Scans every readable cam in the selection, with live progress, ETA, Stop and streaming results. View-only cams (NYC DOT, no CORS) are skipped.
- Type anything. Known objects use COCO-SSD with per-class thresholds and look-alike boxes (for example a big boxy "truck" counts as a bus candidate). Anything else uses AI search: MobileCLIP-S0 (Transformers.js, about 55 MB, loaded from the Hugging Face CDN and cached) scores crops from detector boxes plus a tile grid.
- "Thorough" adds 2x2 zoomed tiles merged with NMS. It finds smaller things and is about 4x slower.
- The colour check is relaxed so night reds count.
- cams.json is minified. Re-minify after replacing it: python3 -c "import json;d=json.load(open('feeds/cams.json'));json.dump(d,open('feeds/cams.json','w'),separators=(',',':'))"
