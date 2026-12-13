# GOD'S EYE asset kit - how to use it (Smith)

Everything here is **static files**. No build step, no CDN needed for code (Leaflet, markercluster and MapLibre are bundled in `vendor/`). Only the **map tiles** and the optional **Google Font** need internet.
Class prefix is `ge-`. Nothing in this kit looks at people: the UI is about objects in public camera views.

Open `demo.html` first. It shows every piece working. Copy its markup.

## 0. Run it locally

```
# serve a folder that contains BOTH this kit and gods-eye-feeds/  (feeds.js is an ES module, so it needs http, not file://)
cd /workspace && python3 -m http.server 8799
# then open http://127.0.0.1:8799/gods-eye-assets/demo.html            (placeholder markers)
#          http://127.0.0.1:8799/gods-eye-assets/demo.html?real=1      (real cams via ../gods-eye-feeds/feeds.js)
#          add &bundled=1 to skip live fetching and use cams.json, or &feeds=URL to point at another feeds.js
```
The kit itself (CSS, SVG, audio, placeholder map) also works from `file://`. Only feeds.js needs http.
If you serve the app with Smith's `proxy.py`, copy this kit's folder next to your app (e.g. `gods-eye/kit/`) and use the paths relative to that.

## 1. Page head

```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">   <!-- viewport-fit=cover = safe-area insets work -->
<link rel="icon" href="kit/svg/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="kit/svg/icons/apple-touch-icon.png">
<link rel="manifest" href="kit/manifest.webmanifest">
<link href="https://fonts.googleapis.com/css2?family=Share+Tech+Mono&display=swap" rel="stylesheet">  <!-- optional, falls back to system mono -->
<link rel="stylesheet" href="kit/vendor/leaflet.css">
<link rel="stylesheet" href="kit/vendor/maplibre-gl.css">
<link rel="stylesheet" href="kit/theme.css">
<link rel="stylesheet" href="kit/map-style/map.css">
<body class="ge-app">
...
<script src="kit/vendor/leaflet.js"><\/script>
<script src="kit/vendor/leaflet.markercluster.js"><\/script>
<script src="kit/vendor/maplibre-gl.js"><\/script>
<script src="kit/vendor/leaflet-maplibre-gl.js"><\/script>
<script src="kit/map-style/gods-eye-dark.style.js"><\/script>
<script src="kit/map-style/ge-map.js"><\/script>
```
Colours are CSS variables (`--ge-cyan`, `--ge-red`, `--ge-amber`, `--ge-bg`...). Change them in one place. If you skip maps, skip the vendor/map lines.

## 2. UI pieces (class cheat sheet)

| Piece | Classes |
| --- | --- |
| Page / layout | `ge-app`, `ge-topbar`, `ge-main`, `ge-layout` (2 columns on desktop) + `ge-col` |
| Panel | `ge-panel` > `ge-panel__head` (`ge-panel__title`) + `ge-panel__body`; `ge-panel--flush` (no padding), `ge-panel--alert` (red) |
| Buttons | `ge-btn` + `--primary` `--danger` `--warn` `--ghost` `--sm` `--icon` `--block` (all 44-48px tall) |
| Search bar | `ge-search` > `ge-search__icon`, `ge-search__input`, `ge-search__go` (a `ge-btn`); tap-chips under it: `ge-suggest` > `<button class="ge-chip">` |
| Status chips | `ge-chip` + `--live` `--scanning` `--ok` `--warn` `--alert` `--muted`, dot: `<span class="ge-chip__dot">` |
| Region / source pills | `ge-switcher` > `ge-switcher__item` (+ `is-active` or `aria-pressed="true"`) with `ge-switcher__count`; `--floating` sits on the map, `--sm` is compact, `has-hit` turns the count red |
| Results list | `<ul class="ge-results">` > `<li><button class="ge-result [is-active] [is-hit] [is-new]">` with `ge-result__thumb`, `ge-result__title`, `ge-result__meta`, `ge-result__conf`. Empty: `<li class="ge-results__empty">`. Height: `--ge-results-h` |
| Toast | put toasts in `<div class="ge-toast-stack">` : `ge-toast [ge-toast--alert|--warn]` > `ge-toast__icon`, `ge-toast__text` (`ge-toast__title`), `ge-toast__close`. To remove: add `is-leaving`, delete after 200 ms |
| Camera tile | `ge-cam` (+ `ge-cam--4x3`) holding `ge-cam__img`, `ge-grid`, `ge-scanline`, `ge-vignette`, `ge-crt`, `ge-cam__layer` (boxes go here), `ge-cam__hud ge-cam__hud--tl|tr|bl|br` |
| Readouts | `ge-readouts` > `ge-readout` > `ge-readout__label` + `ge-readout__value`; `ge-progress` with `style="--p:64%"` |

Scanning look: add `is-scanning` to the `.ge-cam` (the `.ge-scanline` child then sweeps). Remove the class to stop. `ge-grid--fine` / `ge-grid--drift` are optional grid variants.

### LOCKED stamp
```html
<div class="ge-stamp">Locked</div>            <!-- inside .ge-cam; slams in once when added -->
<div class="ge-stamp ge-stamp--found">Found</div>   <!-- amber variant -->  <!-- ge-stamp--corner = small, top-right -->
```
Re-trigger by removing the element and adding it again. Also give the locked box `ge-box--locked`.

### Boot sequence (no JS)
Copy the `#boot` block from demo.html to the top of `<body>`. `ge-boot--auto` fades it out by itself after about 5 s. If you want to end it when the model finishes loading instead, drop `--auto` and add `is-done` yourself. Each line takes `style="--i:N"` for its delay. Play `boot` sound at the same time (needs a tap first on phones, see sounds).

## 3. Target boxes from detector output

Detectors (COCO-SSD etc.) give `[x, y, width, height]` in **pixels of the image you fed them**. Keep `.ge-cam__img` at `object-fit: fill` (default in the kit) and set the tile to the image's real shape, then percentages are exact on any screen size:

```js
const cam = document.querySelector('.ge-cam'), layer = cam.querySelector('.ge-cam__layer');
cam.style.aspectRatio = img.naturalWidth + ' / ' + img.naturalHeight;   // e.g. 352 / 288 for TfL

function drawBox(det, img, opts = {}) {                 // det = { class:'bus', score:0.94, bbox:[x,y,w,h] }
  const [x, y, w, h] = det.bbox, W = img.naturalWidth, H = img.naturalHeight;
  const el = document.createElement('div');
  el.className = 'ge-box'
    + (opts.match ? ' ge-box--match' : det.score < 0.5 ? ' ge-box--warn' : '')   // red = the thing the user typed, amber = unsure, cyan = other
    + (w / W < 0.12 ? ' ge-box--sm' : '')                                        // tiny box: hide the centre cross
    + (y / H < 0.08 ? ' ge-box--tag-in' : '')                                    // box at the very top: put the label inside
    + (opts.isNew ? ' is-new' : '');                                             // pulse once when it first appears
  el.style.cssText = 'left:' + x / W * 100 + '%;top:' + y / H * 100 + '%;width:' + w / W * 100 + '%;height:' + h / H * 100 + '%';
  el.innerHTML = '<span class="ge-box__tag"><span class="ge-box__cls">' + (opts.label || det.class) + '</span><i class="ge-box__conf">' + Math.round(det.score * 100) + '%</i></span>';
  layer.appendChild(el);
  return el;
}
// new frame: layer.replaceChildren();  then drawBox() for each detection.
```
Class colours: `ge-box` cyan (any detection), `ge-box--match` red (matches the search), `ge-box--locked` red + flash (add with the LOCKED stamp), `ge-box--warn` amber (low confidence), `ge-box--ghost` faded.

**Canvas instead?** Draw on a `<canvas class="ge-cam__canvas">` sized to the image's pixels (CSS stretches it). Use the theme colours so it matches:
```js
const css = getComputedStyle(document.documentElement), C = n => css.getPropertyValue(n).trim();
function drawCanvasBox(ctx, [x, y, w, h], label, match) {
  const col = match ? C('--ge-red') : C('--ge-cyan'), L = Math.min(14, w / 3, h / 3);
  ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.shadowColor = col; ctx.shadowBlur = 6;
  ctx.beginPath();                                                       // 4 corner brackets
  [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]].forEach(([cx, cy, dx, dy]) => { ctx.moveTo(cx + dx * L, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + dy * L); });
  ctx.stroke(); ctx.shadowBlur = 0;
  ctx.font = '11px ' + C('--ge-font'); const tw = ctx.measureText(label).width + 10;
  ctx.fillStyle = col; ctx.fillRect(x, y - 16, tw, 16); ctx.fillStyle = C('--ge-bg'); ctx.fillText(label, x + 5, y - 4);
}
```
(The DOM version is easier and gives the pulse animation for free; use canvas only if you want to export an annotated image.)

## 4. Map: from `loadCams()` to clustered markers

Marker states (`GE.markerIcon(L, state)`):

| State | Look | Use for |
| --- | --- | --- |
| `idle` | cyan camera, soft glow | a **scannable** camera, not being scanned (see below) |
| `scanning` | bright cyan, rotating sweep + dashed ring | the scanner is on that camera right now |
| `hit` | red, glowing pulse rings | the detector found what the user typed |
| `view` | dim grey-teal, dashed ring, no glow, never animates | a camera that **cannot** be scanned: `readable === false` **and** not reachable through the local proxy |

Extra: add class `ge-marker--selected` (amber ring) to the open camera, `ge-marker--dim` to fade ones that don't match a filter. `GE.setMarkerState(marker, 'view')` refuses to make a view-only camera scanning or hit, so the rule is enforced for you. (Changing state swaps the marker icon, so re-add `ge-marker--selected` afterwards if that marker is the open one.)
Cluster bubbles are picked automatically: cyan with a count, **red with a badge** if any child is a hit, **grey** if every child is view-only. Sizes s/m/l/xl by count (`1.1k` style labels).

### Which cameras count as scannable (and the NYC proxy)

`GE.isScannable(cam, opts)` decides. A camera is scannable if **any** of these is true:

1. `cam.readable === true` (TfL, Caltrans: the snapshot host sends CORS headers).
2. `cam.readable === false` **and** the local proxy can fetch it **and** you told the kit the proxy is there:
   `{ proxyAvailable: true }`. "The proxy can fetch it" means the snapshot host is one the proxy allows
   (`webcams.nyctmc.org` for NYC DOT, plus the TfL and Caltrans hosts), or `cam.source` is in `opts.proxySources`, or the cam carries `proxy: true` / `proxied: true` / `proxyUrl`.
3. `opts.scannable(cam)` returns true (full override; it wins over everything).

Without `proxyAvailable`, a `readable: false` cam stays view-only, so old code behaves exactly as before.
NYC cams have no proxy field of their own: they are simply `readable: false` with `source: "nycdot"` and a `snapshotUrl` on `webcams.nyctmc.org`.

```js
// once, before building markers (your app is served by serve.py, which has /proxy?url=):
GE.setScanOptions({ proxyAvailable: true });          // default for camMarkers, setMarkerState, popups, filterCams
// or per call: GE.camMarkers(L, cams, { proxyAvailable: true })
// custom rule:  GE.setScanOptions({ scannable: cam => cam.readable || cam.source === 'nycdot' });
```

`setMarkerState`, `camMarkers`, the cluster colours and the default popup (Mode: scannable / view only, and the Scan button) all use `isScannable`.
A camera that was built as scannable through the proxy can be set to `scanning` and `hit`. A truly unscannable one still refuses both and keeps the dim view style.

### Full recipe

```js
import { loadCams } from '../gods-eye-feeds/feeds.js';        // Smith's module (http only)

const map = L.map('map', { zoomControl: false, attributionControl: false, minZoom: 1, maxZoom: 18, worldCopyJump: true,
                           center: [38, -55], zoom: innerWidth < 600 ? 1 : 2 });                 // world view first
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.control.attribution({ prefix: false }).addTo(map);              // attribution MUST stay visible
GE.basemap(L, map);                                               // OpenFreeMap dark (falls back to dark-filtered OSM tiles if WebGL is missing)
GE.bindZoomClasses(map);                                          // markers shrink at world zoom

const group = GE.clusterGroup(L).addTo(map);                      // tuned for ~5k markers (chunked loading, no add animation)
GE.attachCamPopup(L, map, group);                                 // ONE shared popup for every camera (don't bindPopup 5k times)

const cams = await loadCams();                                    // [{id,name,lat,lon,country,region,snapshotUrl,readable,source}, ...]
GE.setScanOptions({ proxyAvailable: true });                      // NYC cams are readable:false but scannable through serve.py's proxy
const markers = GE.camMarkers(L, cams);                           // scannable -> 'idle', otherwise 'view'
group.addLayers(markers);                                         // ONE bulk call, not 5,000 addLayer() calls

// popup buttons carry data-ge-act="view"|"scan" and data-cam="<id>" - listen once:
document.addEventListener('click', e => {
  const b = e.target.closest('[data-ge-act]'); if (!b) return;
  const cam = cams.find(c => c.id === b.dataset.cam);
  if (b.dataset.geAct === 'scan') scanCam(cam); else showCam(cam);      // your functions
});
```

### Removing your workaround in `map.js`

In `/workspace/gods-eye/map.js` you currently build markers from copies with `readable` forced to true (lines 19-21):

```js
  // The kit marks readable:false cams (NYC) "view only". ...
  const markers = GE.camMarkers(L, cams.map((c) => ({ ...c, readable: true })));
```

Replace those three lines (19-21) with:

```js
  GE.setScanOptions({ proxyAvailable: true });   // NYC cams are scannable through serve.py's proxy
  const markers = GE.camMarkers(L, cams);
```

That keeps the real `readable` value on each marker's `options.cam`, and the kit decides scannable vs view-only itself.
Nothing else in `map.js` needs to change: `setState` calls `GE.setMarkerState`, which now allows NYC cams to go `scanning` / `hit`.
If you run the page without the proxy (opened from `file://`, or a server without `/proxy?url=`), leave out the `setScanOptions` line and NYC goes back to view-only.

Then re-run `./sync_kit.sh` so `gods-eye/kit/` gets this updated kit.

### Optional filter (source / region / scannable only)

```js
function applyFilter(filter) {                                    // e.g. {} | {sources:['tfl']} | {region:'California'} | {readableOnly:true} | {scannableOnly:true, proxyAvailable:true} | {country:'US'}
  group.clearLayers();
  group.addLayers(GE.camMarkers(L, cams, { filter }));
}
applyFilter({ sources: ['caltrans'] });
```
Region is a **prefix match** on `cam.region` (`'New York'` matches `'New York City - Manhattan'`). Re-adding all ~5k markers took about 100 ms on a desktop and 170 ms with the CPU slowed 4x in my headless test.

### Region pills built from the data (nothing hard-coded)

```js
const regionOf = c => c.region.split(' - ')[0];                                   // 'New York City - Bronx' -> 'New York City'
const regions = [...new Set(cams.map(regionOf))];
nav.innerHTML = '<button class="ge-switcher__item is-active" data-region="">World</button>' + regions.map(r =>
  '<button class="ge-switcher__item" data-region="' + r + '">' + r + ' <span class="ge-switcher__count">' + GE.filterCams(cams, { region: r }).length + '</span></button>').join('');
nav.onclick = e => {
  const b = e.target.closest('.ge-switcher__item'); if (!b) return;
  nav.querySelectorAll('.is-active').forEach(x => x.classList.remove('is-active')); b.classList.add('is-active');
  const list = b.dataset.region ? GE.filterCams(cams, { region: b.dataset.region }) : cams;
  if (!list.length) return;
  map.flyToBounds(L.latLngBounds(list.map(c => [c.lat, c.lon])), { padding: [30, 30], duration: 1.2, maxZoom: 13 });
};
```
Put the nav inside `.ge-map-frame` with class `ge-switcher ge-switcher--floating` to float it over the map, or above the map as a normal `ge-switcher`. Add `has-hit` to a pill that contains a hit.

### Changing a marker while scanning

```js
const byId = new Map(markers.map(m => [m.options.cam.id, m]));
GE.setMarkerState(byId.get(cam.id), 'scanning');    // started scanning this cam
GE.setMarkerState(byId.get(cam.id), 'hit');         // found a match (cluster above it turns red too)
GE.setMarkerState(byId.get(cam.id), 'idle');        // done, no match
```
Scan a handful of cameras at a time (Smith's note: ~30-60 s per camera), so only a few markers are ever animating. Pulses and sweeps are CSS only and stop under `prefers-reduced-motion`.

### Why 5k markers stay smooth
- Clustering: at world zoom only a few dozen bubbles exist in the DOM; at city zoom only the ones in view (`removeOutsideVisibleBounds`).
- All markers share 4 icon objects; popups are created on click, not up front.
- Markers load in chunks (`chunkedLoading`) so the page stays tappable while they go in.
- Markers shrink at world zoom (`ge-z-world`), view-only ones even smaller.
- My headless test with `feeds.js` bundled data, 5,233 cams, CPU slowed 4x, software GL (so worse than a phone GPU): list built in ~170 ms, 3 marker DOM nodes at world zoom, worst single frame ~420 ms while hopping between regions. **Not tested on a real phone.**

## 5. Basemap and attribution

| | |
| --- | --- |
| **Recommended** | **OpenFreeMap** "dark" (vector, no API key, no signup, free) via maplibre-gl-leaflet. `GE.basemap(L, map)` does it. Style is recoloured teal-black in `map-style/gods-eye-dark.style.js`. |
| Attribution (must be visible) | `OpenFreeMap © OpenMapTiles Data from OpenStreetMap` (the helper adds it; keep the attribution control on screen) |
| Fallback | `GE.basemap(L, map, { provider: 'osm' })`: plain OSM tiles darkened with CSS (`ge-tiles-dark`). OSM's tile policy is for light use; fine for a hobby app on localhost, not for heavy traffic. Attribution: `© OpenStreetMap contributors` |
| CARTO dark_matter | **Not keyless any more.** CARTO's docs (checked Dec 2026) say raster and vector basemaps need a free API key (`?key=`; free for non-commercial up to 5M requests/month, request on carto.com/basemaps/apikey). Supported if you get a key: `GE.basemap(L, map, { provider: 'carto', cartoKey: 'YOUR_KEY' })`. Attribution: `© OpenStreetMap contributors, © CARTO`. A key in a browser page is visible to anyone, so only use it for local/personal use. |

## 6. Sounds (`audio/`, mono, each as `.ogg` + `.mp3`)

| File | Length | Play when |
| --- | --- | --- |
| `boot` | 2.0 s | boot screen starts / app ready |
| `scan_loop` | 2.0 s, seamless | while a scan runs (`loop = true`); pause it when done |
| `scan_tick` | 0.1 s | each time a new camera frame is checked (use *instead of* the loop if you want a calmer sound) |
| `found` | 0.7 s | a detection / match is added to the results |
| `lock` | 1.3 s | LOCKED stamp (user picked a result, or a high-confidence match) |
| `error` | 0.6 s | camera or model failed, search empty |
| `click` | 0.1 s | any button / pill / result row tap |

```js
const ext = new Audio().canPlayType('audio/ogg; codecs="vorbis"') ? 'ogg' : 'mp3';      // Safari/old iOS may need mp3
const sfx = {}; for (const n of ['boot','scan_loop','scan_tick','found','lock','error','click']) { sfx[n] = new Audio('kit/audio/' + n + '.' + ext); sfx[n].preload = 'auto'; }
sfx.scan_loop.loop = true;
const play = n => { const a = sfx[n]; a.currentTime = 0; a.play().catch(() => {}); };
```
- Browsers block sound until the user has tapped once. The first Scan tap counts, so start sounds from click handlers. Add a mute toggle (save it in localStorage).
- Peaks are about -3 dBFS (loop -5), so they will not clip. Don't play `found` for every box; once per new match.
- `scan_loop`: the WAV source loops perfectly, but MP3/OGG encoders can leave a tiny gap with `<audio loop>`. If you hear a tick at the loop point, switch to Web Audio (`AudioBufferSourceNode.loop = true`) or use `scan_tick` on a timer.
- Nobody has listened to these yet. They were checked by numbers only (peak, DC, edges).

## 7. Icons and PWA
`manifest.webmanifest` is ready (192, 512, maskable 512). `svg/logo.svg` is the wordmark (use `<img class="ge-logo">` in the top bar), `svg/eye-reticle.svg` is the icon, `svg/radar-sweep.svg` is an animated radar for loading/empty states. `favicon.ico` is in the kit root. No service worker is included.

## 8. Phone checklist
Inputs are 16px (no iOS zoom), every tap target is 44-48px, `viewport-fit=cover` + safe-area padding are built in, the switcher pills scroll sideways, the map popup is narrower than the screen, and motion switches off under "reduce motion". Test on a real phone: it was only checked in headless Chrome at 390x844.

## 9. Regenerating art
`tools/make_audio.py`, `tools/make_svg.py`, `tools/render_icons.py` (the last needs Playwright; see the top of each file). You normally don't need them.

## Change log
- v1.1 (Dec 13): the big rotated LOCKED stamp no longer shows over the camera feed (`.ge-cam > .ge-stamp` is hidden in theme.css). The small LOCKED chip in the panel header is untouched. No app changes needed: run `./sync_kit.sh`.
