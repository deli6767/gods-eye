import { loadCams, setProxyBase } from "./feeds/feeds.js";
setProxyBase(null); // static site: no proxy
import { parseQuery } from "./query.js";
import { Scanner, sample } from "./scanner.js";
import { createMap } from "./map.js";
import { createSfx } from "./sfx.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const seedParam = params.has("seed") ? Number(params.get("seed")) : null;
const emit = (name, detail) => document.dispatchEvent(new CustomEvent("ge:" + name, { detail }));
const setState = (s, text) => { document.body.dataset.scan = s; if (text) $("ge-state").textContent = text; };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sfx = createSfx();
const bootT0 = performance.now();

const REGIONS = {
  all: () => true,
  london: (c) => c.region === "London",
  california: (c) => c.region === "California",
  nyc: (c) => c.region.startsWith("New York City"),
};

let cams = [], scanner = null, map = null, abort = null, region = "all", pinned = false, holdUntil = 0, minScoreUsed = 0.4;
const hits = new Map(); // cam.id -> { cam, at, canvas, matches, dets, query }
window.__ge = { hits: [], stats: null, cams: null, backend: null, provider: null };

// ---------- camera tile (kit: ge-cam + DOM boxes, HOOKS section 3) ----------
function drawBox(layer, det, W, H, o = {}) {
  const [x, y, w, h] = det.bbox;
  const el = document.createElement("div");
  el.className = "ge-box" + (o.match ? " ge-box--match" : det.score < 0.5 ? " ge-box--warn" : "") + (o.locked ? " ge-box--locked" : "") +
    (w / W < 0.12 ? " ge-box--sm" : "") + (y / H < 0.08 ? " ge-box--tag-in" : "") + (o.isNew ? " is-new" : "");
  el.style.cssText = "left:" + (x / W) * 100 + "%;top:" + (y / H) * 100 + "%;width:" + (w / W) * 100 + "%;height:" + (h / H) * 100 + "%";
  el.innerHTML = '<span class="ge-box__tag"><span class="ge-box__cls">' + esc(o.label || det.class) + '</span><i class="ge-box__conf">' + Math.round(det.score * 100) + "%</i></span>";
  layer.appendChild(el);
}

function showFrame(cam, canvas, dets, matchDets, o = {}) {
  const c = $("camCanvas");
  c.width = canvas.width; c.height = canvas.height;
  c.getContext("2d").drawImage(canvas, 0, 0);
  $("cam").style.aspectRatio = canvas.width + " / " + canvas.height;
  const layer = $("layer");
  layer.replaceChildren();
  const q = o.query;
  let n = 0;
  for (const d of dets) {
    if (n++ >= 16) break;
    const isMatch = !!matchDets && matchDets.some((m) => m.bbox === d.bbox);
    drawBox(layer, d, canvas.width, canvas.height, { match: isMatch, locked: isMatch && o.locked, isNew: o.locked,
      label: isMatch && q && q.colour ? q.colour + " " + d.class : d.class });
  }
  $("hudTl").textContent = cam.name;
  $("hudTr").textContent = cam.region;
  $("hudBl").textContent = canvas.width + "x" + canvas.height + " \u00b7 " + new Date(o.at || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  $("hudBr").textContent = dets.length + " object" + (dets.length === 1 ? "" : "s");
  const stamp = $("stamp");
  stamp.hidden = true;
  if (o.locked) { void stamp.offsetWidth; stamp.hidden = false; }
}

// ---------- results list + toasts ----------
function addResult(hit, q) {
  const list = $("results");
  list.querySelector(".ge-results__empty")?.remove();
  const best = hit.matches[0];
  const thumb = document.createElement("canvas");
  thumb.width = 96; thumb.height = Math.round(96 * hit.canvas.height / hit.canvas.width);
  thumb.getContext("2d").drawImage(hit.canvas, 0, 0, thumb.width, thumb.height);
  const li = document.createElement("li");
  const t = new Date(hit.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const extra = hit.matches.length > 1 ? " (+" + (hit.matches.length - 1) + ")" : "";
  const col = q.colour && best.colour ? " \u00b7 " + q.colour + " " + Math.round(best.colour.frac * 100) + "%" : "";
  li.innerHTML = '<button class="ge-result is-hit is-new" type="button" data-cam="' + esc(hit.cam.id) + '"><span class="ge-result__thumb"><img alt="" src="' + thumb.toDataURL("image/jpeg", 0.6) + '"></span>' +
    '<span style="min-width:0"><span class="ge-result__title" style="display:block">' + esc(hit.cam.name) + '</span><span class="ge-result__meta" style="display:block">' +
    esc(hit.cam.region) + " \u00b7 " + t + " \u00b7 " + esc(best.class) + extra + col + '</span></span><span class="ge-result__conf">' + Math.round(best.score * 100) + "%</span></button>";
  list.appendChild(li);
}

function toast(title, text, kind) {
  const stack = $("toastStack");
  while (stack.children.length >= 3) stack.firstChild.remove();
  const t = document.createElement("div");
  t.className = "ge-toast" + (kind ? " ge-toast--" + kind : ""); t.setAttribute("role", "status");
  t.innerHTML = '<span class="ge-toast__icon">' + (kind === "alert" ? "&#9888;" : "i") + '</span><span class="ge-toast__text"><span class="ge-toast__title">' + esc(title) + "</span>" + esc(text) + '</span><button class="ge-toast__close" aria-label="Dismiss">&times;</button>';
  stack.appendChild(t);
  const bye = () => { t.classList.add("is-leaving"); setTimeout(() => t.remove(), 220); };
  t.querySelector("button").onclick = bye; setTimeout(bye, 3500);
}

function selectHit(id) {
  const h = hits.get(id);
  if (!h) return;
  pinned = true;
  document.querySelectorAll(".ge-result").forEach((b) => b.classList.toggle("is-active", b.dataset.cam === id));
  showFrame(h.cam, h.canvas, h.dets, h.matches, { locked: true, at: h.at, query: h.query });
  $("camTitle").textContent = "Camera: " + h.cam.name; $("camChip").textContent = "locked"; $("camChip").className = "ge-chip ge-chip--alert";
  sfx.play("lock");
  if (map) map.focus(id);
}

// ---------- scan ----------
function progress(p) {
  $("ge-scanned").textContent = p.scanned; $("ge-total").textContent = p.total;
  $("ge-hits").textContent = p.hits; $("ge-failed").textContent = p.failed;
  $("ge-progress").style.setProperty("--p", (p.total ? (100 * p.scanned) / p.total : 0) + "%");
  const live = p.scanned - p.cached - p.failed;
  $("ge-info").textContent = live > 0 ? Math.round(p.ms / live) + "ms" : "-";
  $("chipScanText").textContent = "Scanning " + p.scanned + "/" + p.total;
  $("chipHits").textContent = p.hits + (p.hits === 1 ? " hit" : " hits"); $("chipHits").hidden = !p.hits;
  $("resChip").textContent = p.hits + (p.hits === 1 ? " hit" : " hits") + " \u00b7 " + p.scanned + " cams";
  window.__ge.stats = p;
  emit("progress", p);
}

async function startScan(ev, only) {
  if (ev) ev.preventDefault();
  if (!scanner || abort) return;
  const q = parseQuery($("ge-query").value);
  $("ge-msg").textContent = "";
  if (!q.ok) { $("ge-msg").textContent = q.error; sfx.play("error"); return; }
  // NYC DOT snapshots send no CORS headers and the public site has no proxy, so those cams are view-only.
  const pool = cams.filter(REGIONS[region]).filter((c) => c.readable);
  if (!pool.length) { $("ge-msg").textContent = region === "nyc" ? "NYC cameras are view-only on this site (you can see them on the map). Pick London or California to scan." : "No scannable cameras in that region."; sfx.play("error"); return; }
  const list = only ? [only].filter((c) => c && c.readable) : sample(pool, Number($("ge-count").value), seedParam);
  if (!list.length) { $("ge-msg").textContent = "That camera is view-only on this site."; sfx.play("error"); return; }
  minScoreUsed = Math.min(0.95, Math.max(0.25, Number($("ge-score").value) || 0.4));

  $("results").innerHTML = '<li class="ge-results__empty">Scanning...</li>';
  if (map) map.resetStates();
  hits.clear(); window.__ge.hits = []; pinned = false; holdUntil = 0;
  abort = new AbortController();
  $("ge-scan").disabled = true; $("ge-scan").hidden = true; $("ge-stop").hidden = false;
  $("chipScan").hidden = false; $("chipHits").hidden = true; $("cam").classList.add("is-scanning");
  $("camChip").textContent = "scanning"; $("camChip").className = "ge-chip ge-chip--scanning";
  $("camTitle").textContent = 'Scanning for "' + q.label + '"';
  setState("scanning", 'Scanning for "' + q.label + '"...');
  sfx.play("click"); sfx.loop(true);
  emit("scan-start", { query: q, total: list.length });
  const t0 = performance.now();
  let first = true;
  const lastInfo = new Map();
  const stats = await scanner.run({
    cams: list, query: q, minScore: minScoreUsed, concurrency: 4, signal: abort.signal, onProgress: progress,
    onStart: (cam) => map && map.setState(cam.id, "scanning"),
    onCam: (cam, info) => {
      emit("cam", { cam, ...info });
      if (info.error) { map && map.setState(cam.id, "idle"); return; }
      lastInfo.set(cam.id, info);
      if (!info.matches && map) map.setState(cam.id, "idle");
      if (!pinned && Date.now() >= holdUntil && info.canvas) showFrame(cam, info.canvas, info.dets, info.matchDets, { at: info.at, query: q });
    },
    onHit: (hit) => {
      const info = lastInfo.get(hit.cam.id) || {};
      const rec = { ...hit, dets: info.dets || hit.matches, query: q };
      hits.set(hit.cam.id, rec);
      const b = hit.matches[0];
      window.__ge.hits.push({ id: hit.cam.id, name: hit.cam.name, region: hit.cam.region, score: b.score, cls: b.class, colour: b.colour && b.colour.frac });
      addResult(hit, q);
      if (map) map.setState(hit.cam.id, "hit");
      toast("Target found", q.label + " " + Math.round(b.score * 100) + "% - " + hit.cam.name, "alert");
      sfx.play("found");
      if (!pinned) { holdUntil = Date.now() + 1400; showFrame(hit.cam, hit.canvas, rec.dets, hit.matches, { locked: true, at: hit.at, query: q }); if (first) sfx.play("lock"); }
      first = false;
      emit("hit", hit);
    },
  });
  sfx.loop(false);
  $("cam").classList.remove("is-scanning");
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  const stopped = abort.signal.aborted;
  abort = null;
  if (!stats.hits) {
    $("results").innerHTML = '<li class="ge-results__empty">No hits for "' + esc(q.label) + '" in ' + stats.scanned + " cameras (" + stats.detections + " matching objects before the colour filter).</li>";
    sfx.play("error");
  }
  window.__ge.stats = { ...stats, seconds: Number(secs), stopped, query: q.label, objectsBeforeColour: stats.detections };
  $("camChip").textContent = stopped ? "stopped" : "done"; $("camChip").className = "ge-chip ge-chip--muted";
  if (!pinned) $("camTitle").textContent = "Live scan view";
  $("chipScan").hidden = true;
  $("ge-scan").disabled = false; $("ge-scan").hidden = false; $("ge-stop").hidden = true;
  setState("done", (stopped ? "Stopped" : "Done") + " in " + secs + "s: " + stats.hits + " hit(s) in " + stats.scanned + " cams");
  emit("scan-end", window.__ge.stats);
}

async function viewCam(id) {
  const cam = cams.find((c) => c.id === id);
  if (!cam || !scanner) return;
  if (!cam.readable) { $("ge-msg").textContent = cam.name + " is view-only on this site (NYC images can't be read here)."; toast("View only", cam.name + " - NYC cameras can't be opened on the public site", "warn"); return; }
  try {
    const s = await scanner.snap(cam);
    pinned = true;
    showFrame(cam, s.canvas, s.dets.filter((d) => d.score >= minScoreUsed), null, { at: s.at });
    $("camTitle").textContent = "Camera: " + cam.name; $("camChip").textContent = "view"; $("camChip").className = "ge-chip ge-chip--muted";
  } catch (e) { $("ge-msg").textContent = "Couldn't load that camera: " + e.message; sfx.play("error"); }
}

// ---------- init ----------
function bootDone(msg) {
  const left = Math.max(0, 3200 - (performance.now() - bootT0));
  $("bootStatus").textContent = msg;
  setTimeout(() => $("boot").classList.add("is-done"), left);
}

async function init() {
  // No boot sound: sounds only start after a user tap (see sfx.js unlock).
  $("muteBtn").textContent = sfx.muted ? "Sound off" : "Sound on";
  $("muteBtn").addEventListener("click", () => { sfx.setMuted(!sfx.muted); $("muteBtn").textContent = sfx.muted ? "Sound off" : "Sound on"; $("muteBtn").setAttribute("aria-pressed", String(sfx.muted)); sfx.play("click"); });
  $("ge-form").addEventListener("submit", (e) => startScan(e));
  $("ge-stop").addEventListener("click", () => { sfx.play("click"); if (abort) abort.abort(); });
  $("ge-suggest").addEventListener("click", (e) => { const b = e.target.closest(".ge-chip"); if (!b) return; $("ge-query").value = b.textContent; sfx.play("click"); });
  $("results").addEventListener("click", (e) => { const b = e.target.closest(".ge-result"); if (b) selectHit(b.dataset.cam); });

  try {
    cams = await loadCams({ live: params.get("live") === "1" });
  } catch (e) { $("ge-msg").textContent = "Couldn't load the camera list: " + e.message; $("bootCams").textContent = "FAILED"; bootDone("Camera list failed"); sfx.play("error"); return; }
  window.__ge.cams = cams.length;
  $("bootCams").textContent = cams.length.toLocaleString() + " CAMS";
  for (const k of Object.keys(REGIONS)) document.querySelector('[data-count="' + k + '"]').textContent = cams.filter(REGIONS[k]).length.toLocaleString();

  try {
    map = createMap($("map"), { cams, onAction: (act, id) => { sfx.play("click"); if (act === "scan") startScan(null, cams.find((c) => c.id === id)); else viewCam(id); } });
    window.__ge.provider = map.provider;
    $("mapProv").textContent = map.provider === "openfreemap" ? "OpenFreeMap dark" : "OSM (dark filter)";
  } catch (e) { $("bootMap").textContent = "FAILED"; $("ge-msg").textContent = "Map failed: " + e.message; console.error(e); }
  $("ge-regions").addEventListener("click", (e) => {
    const b = e.target.closest(".ge-switcher__item"); if (!b) return;
    region = b.dataset.region; sfx.play("click");
    $("ge-regions").querySelectorAll(".ge-switcher__item").forEach((x) => x.classList.toggle("is-active", x === b));
    b.scrollIntoView({ inline: "nearest", block: "nearest", behavior: "smooth" }); // phone: keep the tapped pill visible
    if (map) map.flyToRegion(region);
  });

  try {
    const model = await window.cocoSsd.load({ modelUrl: "vendor/coco-model/model.json" });
    scanner = new Scanner(model);
    window.__ge.backend = window.tf.getBackend();
    $("bootModel").textContent = "LOADED";
  } catch (e) {
    $("bootModel").textContent = "FAILED"; $("ge-msg").textContent = "Couldn't load the detector: " + e.message;
    setState("error", "Detector failed"); $("chipModel").textContent = "Model failed"; sfx.play("error"); bootDone("Detector failed"); return;
  }
  $("ge-scan").disabled = false;
  $("chipModel").textContent = "Model ready \u00b7 " + window.tf.getBackend(); $("chipModel").className = "ge-chip ge-chip--ok";
  setState("idle", "Ready (" + cams.length.toLocaleString() + " cams, " + window.tf.getBackend() + " backend)");
  bootDone("Ready");
  emit("ready", { cams: cams.length });
}
init();
