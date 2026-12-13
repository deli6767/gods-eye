import { loadCams, setProxyBase } from "./feeds/feeds.js";
setProxyBase(null); // static site: no proxy
import { parseQuery } from "./query.js";
import { Scanner, sample } from "./scanner.js";
import { createMap } from "./map.js";
import { createSfx } from "./sfx.js";
import { buildTree, matches as inSel, label as selLabel } from "./regions.js";
import { loadOpenVocab, encodeQuery, MODEL_ID } from "./openvocab.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const seedParam = params.has("seed") ? Number(params.get("seed")) : null;
const emit = (name, detail) => document.dispatchEvent(new CustomEvent("ge:" + name, { detail }));
const setState = (s, text) => { document.body.dataset.scan = s; if (text) $("ge-state").textContent = text; };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sfx = createSfx();
const bootT0 = performance.now();


let cams = [], scanner = null, map = null, abort = null, sel = { country: "GB", region: "London", area: "*" }, tree = [], pinned = false, holdUntil = 0, minScoreUsed = 0.4;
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
  const ms = matchDets || [];
  for (const d of dets) {
    if (n++ >= 16) break;
    if (ms.some((m) => m.bbox === d.bbox)) continue;
    drawBox(layer, d, canvas.width, canvas.height, {});
  }
  for (const m of ms) drawBox(layer, m, canvas.width, canvas.height, { match: true, locked: o.locked, isNew: o.locked,
    label: q && q.mode !== "open" && q.colour ? q.colour + " " + m.class : m.class });
  $("hudTl").textContent = cam.name;
  $("hudTr").textContent = cam.region;
  $("hudBl").textContent = canvas.width + "x" + canvas.height + " \u00b7 " + new Date(o.at || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  $("hudBr").textContent = dets.length + " object" + (dets.length === 1 ? "" : "s");
  const stamp = $("stamp");
  stamp.hidden = true;
  if (o.locked) { void stamp.offsetWidth; stamp.hidden = false; }
}

// ---------- results list + toasts ----------
const MAX_ROWS = 300;
let rows = 0, extraHits = 0;
function addResult(hit, q) {
  const list = $("results");
  if (rows >= MAX_ROWS) { extraHits++; let m = $("moreHits"); if (!m) { m = document.createElement("li"); m.id = "moreHits"; m.className = "ge-results__empty"; list.appendChild(m); } m.textContent = "+" + extraHits + " more hits (not listed; see red dots on the map)"; return; }
  rows++;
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
  if (!h.canvas && h.frame) { const img = new Image(); img.onload = () => { const c = document.createElement("canvas"); c.width = h.w; c.height = h.h; c.getContext("2d").drawImage(img, 0, 0); h.canvas = c; selectHit(id); }; img.src = h.frame; return; }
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
  const per = live > 0 ? (p.detMs + p.ovMs) / live : 0;
  const rate = p.elapsed > 0 ? p.scanned / (p.elapsed / 1000) : 0;
  const left = rate > 0 ? (p.total - p.scanned) / rate : 0;
  const eta = left >= 90 ? Math.round(left / 60) + " min" : Math.round(left) + " s";
  $("ge-info").textContent = per ? Math.round(per) + "ms/cam" : "-";
  $("chipScanText").textContent = "Scanning " + p.scanned + "/" + p.total + (p.scanned && p.scanned < p.total ? " · ~" + eta + " left" : "");
  window.__ge.perCamMs = per; window.__ge.eta = left;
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
  // Only readable cams (snapshot host sends CORS) can be scanned; view-only ones (NYC DOT) are skipped.
  const inSelAll = only ? [only] : selectedCams();
  const list = only ? [only].filter((c) => c && c.readable) : sample(inSelAll.filter((c) => c.readable), 0, seedParam);
  if (!list.length) {
    $("ge-msg").textContent = inSelAll.length ? "Cameras in " + selLabel(sel, tree) + " are view-only on this site (their images can't be read by a web page). You can still see them on the map. Pick another region to scan." : "No cameras in that selection.";
    sfx.play("error"); return;
  }
  let ov = null, ovQuery = null;
  if (q.mode === "open") {
    setState("loading-ai", "Loading AI search model...");
    try {
      ov = await loadOpenVocab((p) => { const mb = (x) => (x / 1e6).toFixed(0); setState("loading-ai", "Downloading AI search model " + mb(p.loaded) + " / " + (p.total ? mb(p.total) : "~55") + " MB (once, then cached)"); $("ge-progress").style.setProperty("--p", (p.total ? (100 * p.loaded) / p.total : 0) + "%"); });
      ovQuery = await encodeQuery(ov, q);
      window.__ge.ai = { model: MODEL_ID, bytes: ov.bytes, loadMs: Math.round(ov.loadMs) };
    } catch (e) { $("ge-msg").textContent = "AI search model failed to load: " + e.message; setState("idle", "AI search unavailable"); sfx.play("error"); return; }
  }
  minScoreUsed = Math.min(0.95, Math.max(0.25, Number($("ge-score").value) || 0.4));

  $("results").innerHTML = '<li class="ge-results__empty">Scanning...</li>';
  if (map) map.resetStates();
  hits.clear(); window.__ge.hits = []; pinned = false; holdUntil = 0; rows = 0; extraHits = 0;
  let lastToast = 0, lastSound = 0;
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
  window.__ge.ai = window.__ge.ai || null;
  const lastInfo = new Map();
  const stats = await scanner.run({
    cams: list, query: q, minScore: minScoreUsed, concurrency: 4, signal: abort.signal, onProgress: progress,
    thorough: $("ge-thorough").checked, ov, ovQuery, openMin: Math.max(0.5, minScoreUsed + 0.2),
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
      const rec = { cam: hit.cam, at: hit.at, matches: hit.matches, dets: info.dets || hit.matches, query: q, w: hit.canvas.width, h: hit.canvas.height,
        frame: rows < MAX_ROWS ? hit.canvas.toDataURL("image/jpeg", 0.75) : null };
      hits.set(hit.cam.id, rec);
      const b = hit.matches[0];
      window.__ge.hits.push({ id: hit.cam.id, name: hit.cam.name, region: hit.cam.region, score: b.score, cls: b.class, colour: b.colour && b.colour.frac });
      addResult(hit, q);
      if (map) map.setState(hit.cam.id, "hit");
      const now = Date.now();
      if (now - lastToast > 2500) { lastToast = now; toast("Target found", q.short + " " + Math.round(b.score * 100) + "% - " + hit.cam.name, "alert"); }
      if (now - lastSound > 1200) { lastSound = now; sfx.play("found"); }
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
  if (stopped && window.__ge.stopAt) window.__ge.stats.stopLatencyMs = Math.round(performance.now() - window.__ge.stopAt);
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

// ---------- region picker (built from the data: country -> region/state -> area) ----------
const fmt = (n) => n.toLocaleString();
function opt(value, text, selected) { const o = document.createElement("option"); o.value = value; o.textContent = text; if (selected) o.selected = true; return o; }
function cnt(x) { return x.readable === x.total ? fmt(x.total) : x.readable ? fmt(x.readable) + " of " + fmt(x.total) + " scannable" : fmt(x.total) + ", view-only"; }
function buildPicker() {
  if (!tree.some((c) => c.code === sel.country)) sel = { country: tree[0] ? tree[0].code : "*", region: "*", area: "*" };
  const cs = $("ge-country"); cs.replaceChildren(opt("*", "All countries (" + fmt(cams.length) + ")", sel.country === "*"));
  for (const c of tree) cs.appendChild(opt(c.code, c.name + " (" + cnt(c) + ")", c.code === sel.country));
  fillRegions(); updatePickInfo();
}
function fillRegions() {
  const rs = $("ge-region"), co = tree.find((c) => c.code === sel.country);
  rs.replaceChildren(opt("*", co ? "All of " + co.name : "All regions", sel.region === "*"));
  rs.disabled = !co;
  if (co) for (const r of co.regions) rs.appendChild(opt(r.name, r.name + " (" + cnt(r) + ")", r.name === sel.region));
  if (co && !co.regions.some((r) => r.name === sel.region)) sel.region = "*";
  const re = co && co.regions.find((r) => r.name === sel.region);
  const as = $("ge-area");
  $("ge-area-wrap").hidden = !(re && re.areas.length > 1);
  as.replaceChildren(opt("*", "All areas", sel.area === "*"));
  if (re) for (const a of re.areas) as.appendChild(opt(a.name, a.name + " (" + cnt(a) + ")", a.name === sel.area));
  if (!re || !re.areas.some((a) => a.name === sel.area)) sel.area = "*";
}
function onPick(id) {
  if (id === "ge-country") { sel = { country: $("ge-country").value, region: "*", area: "*" }; }
  else if (id === "ge-region") { sel.region = $("ge-region").value; sel.area = "*"; }
  else sel.area = $("ge-area").value;
  fillRegions(); updatePickInfo(); sfx.play("click");
  if (map) map.flyToCams(selectedCams(true));
}
function selectedCams(ignoreView) {
  let list = cams.filter((c) => inSel(c, sel));
  if (!ignoreView && $("ge-inview").checked && map && map.inView) list = list.filter((c) => map.inView(c));
  return list;
}
function updatePickInfo() {
  const all = selectedCams(), ok = all.filter((c) => c.readable).length;
  const secs = ok * 0.35 / 1;
  $("ge-pick").textContent = ok ? fmt(ok) + " scannable cams" + (all.length > ok ? " (" + fmt(all.length - ok) + " view-only skipped)" : "") + " · full scan ~" + (secs >= 90 ? Math.round(secs / 60) + " min" : Math.round(secs) + " s") + " on a PC"
    : all.length ? fmt(all.length) + " cams, all view-only here" : "no cams";
  window.__ge.pick = { sel: { ...sel }, total: all.length, scannable: ok };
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
  $("ge-stop").addEventListener("click", () => { window.__ge.stopAt = performance.now(); sfx.play("click"); if (abort) abort.abort(); });
  $("ge-suggest").addEventListener("click", (e) => { const b = e.target.closest(".ge-chip"); if (!b) return; $("ge-query").value = b.textContent; sfx.play("click"); });
  $("results").addEventListener("click", (e) => { const b = e.target.closest(".ge-result"); if (b) selectHit(b.dataset.cam); });

  try {
    cams = await loadCams({ live: params.get("live") === "1" });
  } catch (e) { $("ge-msg").textContent = "Couldn't load the camera list: " + e.message; $("bootCams").textContent = "FAILED"; bootDone("Camera list failed"); sfx.play("error"); return; }
  window.__ge.cams = cams.length;
  $("bootCams").textContent = cams.length.toLocaleString() + " CAMS";
  tree = buildTree(cams);
  window.__ge.tree = tree.map((c) => ({ code: c.code, name: c.name, regions: c.regions.map((r) => r.name + ":" + r.readable + "/" + r.total) }));
  buildPicker();

  try {
    map = createMap($("map"), { cams, onAction: (act, id) => { sfx.play("click"); if (act === "scan") startScan(null, cams.find((c) => c.id === id)); else viewCam(id); } });
    window.__ge.provider = map.provider;
    $("mapProv").textContent = map.provider === "openfreemap" ? "OpenFreeMap dark" : "OSM (dark filter)";
  } catch (e) { $("bootMap").textContent = "FAILED"; $("ge-msg").textContent = "Map failed: " + e.message; console.error(e); }
  for (const id of ["ge-country", "ge-region", "ge-area"]) $(id).addEventListener("change", () => onPick(id));
  $("ge-inview").addEventListener("change", updatePickInfo);
  if (map && map.onMove) map.onMove(() => { if ($("ge-inview").checked) updatePickInfo(); });
  if (map) map.flyToCams(selectedCams());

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
if (!new URLSearchParams(location.search).has("noinit")) init();
