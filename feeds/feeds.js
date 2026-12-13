// God's Eye camera-feed layer (browser ES module).
// Sources: TfL JamCams (London), Caltrans CCTV (California), NYC DOT (New York City).
// Camera schema (same as cams.json):
//   { id, name, lat, lon, country, region, snapshotUrl, readable, source, videoUrl? }
// readable === true  -> snapshot host sends CORS headers; safe to draw on a canvas and read pixels.
// readable === false -> no CORS (NYC DOT). snapshotUrl() routes it through proxy.py automatically.

export const TFL_LIST_URL = "https://api.tfl.gov.uk/Place/Type/JamCam";
export const NYC_LIST_URL = "https://webcams.nyctmc.org/api/cameras";
export const caltransListUrl = (d) =>
  "https://cwwp2.dot.ca.gov/data/d" + d + "/cctv/cctvStatusD" + String(d).padStart(2, "0") + ".json";

// Snapshot hosts that answered GET + Origin with Access-Control-Allow-Origin (measured 2026-12-11).
const READABLE_HOSTS = new Set(["s3-eu-west-1.amazonaws.com", "cwwp2.dot.ca.gov"]);

// Public static site (GitHub Pages): there is no proxy. Nothing is ever routed through /proxy.
const PROXY_DISABLED = true;
let proxyBase = null;

/** Point the loader at proxy.py, e.g. setProxyBase("/proxy?url="). */
export function setProxyBase(base) {
  proxyBase = base;
}

function getProxyBase() {
  if (PROXY_DISABLED) return null;
  if (proxyBase !== null) return proxyBase;
  if (typeof location !== "undefined" && /^https?:$/.test(location.protocol)) return "/proxy?url=";
  return null;
}

/** URL of an upstream URL passed through proxy.py. */
export function proxyUrl(url) {
  const base = getProxyBase();
  return base ? base + encodeURIComponent(url) : url; // no proxy on the static site: direct URL
}

const truthy = (v) => String(v).trim().toLowerCase() === "true";
const hostOf = (u) => {
  try { return new URL(u).hostname.toLowerCase(); } catch { return ""; }
};
const isReadable = (u) => READABLE_HOSTS.has(hostOf(u));

async function fetchJson(url, timeoutMs = 20000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: "no-cache" });
    if (!r.ok) throw new Error(url + " -> HTTP " + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

// ---- normalizers: raw source JSON -> common schema ----

export function normalizeTfl(data) {
  const out = [];
  for (const p of data) {
    const props = {};
    for (const a of p.additionalProperties || []) props[a.key] = a.value;
    if (!truthy(props.available) || !props.imageUrl) continue;
    const cam = {
      id: "tfl:" + p.id,
      name: p.commonName || p.id,
      lat: Number(p.lat),
      lon: Number(p.lon),
      country: "GB",
      region: "London",
      snapshotUrl: props.imageUrl,
      readable: isReadable(props.imageUrl),
      source: "tfl",
    };
    if (props.videoUrl) cam.videoUrl = props.videoUrl;
    out.push(cam);
  }
  return out;
}

export function normalizeCaltrans(data, district) {
  const out = [];
  for (const row of data.data || []) {
    const c = row.cctv || {};
    if (!truthy(c.inService)) continue;
    const loc = c.location || {};
    const img = ((c.imageData || {}).static || {}).currentImageURL || "";
    const lat = Number(loc.latitude), lon = Number(loc.longitude);
    if (!img || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const slug = img.split("/").pop().replace(/\.[^.]+$/, "");
    out.push({
      id: "caltrans:d" + district + ":" + slug,
      name: (loc.locationName || slug).trim(),
      lat, lon,
      country: "US",
      region: "California",
      snapshotUrl: img,
      readable: isReadable(img),
      source: "caltrans",
    });
  }
  return out;
}

export function normalizeNyc(data) {
  const out = [];
  for (const c of data) {
    if (!truthy(c.isOnline) || !c.imageUrl) continue;
    out.push({
      id: "nycdot:" + c.id,
      name: c.name || c.id,
      lat: Number(c.latitude),
      lon: Number(c.longitude),
      country: "US",
      region: "New York City" + (c.area ? " - " + c.area : ""),
      snapshotUrl: c.imageUrl,
      readable: isReadable(c.imageUrl),
      source: "nycdot",
    });
  }
  return out;
}

// ---- live fetchers ----

async function liveTfl() {
  return normalizeTfl(await fetchJson(TFL_LIST_URL));
}

async function liveCaltrans() {
  const ds = Array.from({ length: 12 }, (_, i) => i + 1);
  const parts = await Promise.allSettled(
    ds.map(async (d) => normalizeCaltrans(await fetchJson(caltransListUrl(d), 45000), d))
  );
  const ok = parts.filter((p) => p.status === "fulfilled");
  if (!ok.length) throw new Error("caltrans: all districts failed");
  const okDistricts = new Set(ds.filter((_, i) => parts[i].status === "fulfilled").map((d) => "d" + d));
  return { cams: ok.flatMap((p) => p.value), okDistricts, complete: ok.length === ds.length };
}

async function liveNyc(useProxy) {
  // webcams.nyctmc.org sends no CORS header, so a browser can only read the list via the proxy.
  try {
    return normalizeNyc(await fetchJson(NYC_LIST_URL, 15000));
  } catch (e) {
    if (!useProxy || PROXY_DISABLED) throw e;
    return normalizeNyc(await fetchJson(proxyUrl(NYC_LIST_URL), 20000));
  }
}

let bundledPromise = null;
function loadBundled(bundledUrl) {
  if (!bundledPromise) {
    const url = bundledUrl || new URL("./cams.json", import.meta.url).href;
    bundledPromise = fetchJson(url).catch((e) => { bundledPromise = null; throw e; });
  }
  return bundledPromise;
}

/**
 * Load the camera list.
 * Tries each source live; a source that fails falls back to that source's entries in the bundled cams.json.
 * options:
 *   sources:    array of "tfl" | "caltrans" | "nycdot" (default all)
 *   live:       false to use only the bundled cams.json (default true)
 *   useProxy:   use proxy.py for the NYC list (default: true when the page is served over http)
 *   bundledUrl: override location of cams.json
 *   onStatus:   callback({ source, mode: "live" | "bundled" | "failed", count, error? })
 * Returns an array of cameras sorted by source, then id, with a non-enumerable
 * .info property: { tfl: "live" | "bundled" | "failed", ... }.
 */
export async function loadCams(options = {}) {
  const LIVE_SOURCES = ["tfl", "caltrans", "nycdot"];
  const live = options.live !== false;
  const useProxy = options.useProxy ?? (getProxyBase() !== null);
  const status = (s) => { try { options.onStatus && options.onStatus(s); } catch { /* ignore */ } };

  let bundled = null;
  const bundledFor = async (src) => {
    if (!bundled) bundled = await loadBundled(options.bundledUrl).catch(() => []);
    return bundled.filter((c) => c.source === src);
  };

  // Default: the three live-capable sources plus every other source found in the bundled cams.json.
  let sources = options.sources;
  if (!sources) {
    if (!bundled) bundled = await loadBundled(options.bundledUrl).catch(() => []);
    sources = LIVE_SOURCES.concat([...new Set(bundled.map((c) => c.source))].filter((x) => !LIVE_SOURCES.includes(x)));
  }

  const info = {};
  const results = await Promise.all(sources.map(async (src) => {
    if (live && LIVE_SOURCES.includes(src)) {
      try {
        let cams;
        if (src === "tfl") cams = await liveTfl();
        else if (src === "caltrans") {
          const r = await liveCaltrans();
          cams = r.cams;
          if (!r.complete) {
            const fill = (await bundledFor(src)).filter((c) => !r.okDistricts.has(c.id.split(":")[1]));
            cams = cams.concat(fill);
          }
        } else if (src === "nycdot") cams = await liveNyc(useProxy);
        else throw new Error("unknown source " + src);
        if (!cams.length) throw new Error("empty live list");
        info[src] = "live";
        status({ source: src, mode: "live", count: cams.length });
        return cams;
      } catch (e) {
        const cams = await bundledFor(src);
        info[src] = cams.length ? "bundled" : "failed";
        status({ source: src, mode: info[src], count: cams.length, error: String(e) });
        return cams;
      }
    }
    const cams = await bundledFor(src);
    info[src] = cams.length ? "bundled" : "failed";
    status({ source: src, mode: info[src], count: cams.length });
    return cams;
  }));

  const cams = results.flat().sort((a, b) =>
    a.source < b.source ? -1 : a.source > b.source ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  Object.defineProperty(cams, "info", { value: info, enumerable: false });
  return cams;
}

function withBust(url) {
  const u = new URL(url, typeof location !== "undefined" ? location.href : "http://localhost/");
  u.searchParams.set("_", Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
  return u.toString();
}

/**
 * Snapshot URL with a cache-busting query param (all three hosts accept it and still return the JPEG).
 * options:
 *   via:  "auto" (default: direct if cam.readable, through proxy.py if not), "direct", or "proxy"
 *   bust: false to skip the cache-busting param
 * Use it as the src of <img crossorigin="anonymous"> (or fetch it) before drawing to a canvas.
 */
export function snapshotUrl(cam, options = {}) {
  const via = options.via || "auto";
  const useProxy = !PROXY_DISABLED && (via === "proxy" || (via === "auto" && !cam.readable));
  const url = useProxy ? proxyUrl(cam.snapshotUrl) : cam.snapshotUrl;
  return options.bust === false ? url : withBust(url);
}

/**
 * Load one fresh snapshot as an HTMLImageElement with crossOrigin = "anonymous", so it can be
 * drawn to a canvas and read with getImageData without tainting (when cam.readable, or via proxy.py).
 */
export function loadSnapshot(cam, options = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const url = snapshotUrl(cam, options);
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("snapshot failed: " + cam.id + " (" + url + ")"));
    img.src = url;
  });
}

/**
 * Poll a camera's snapshot every intervalMs (default 60000). Snapshots refresh every ~1-5 minutes,
 * so polling faster than ~30 s mostly re-downloads the same frame.
 * cb(img, cam, info): img is a loaded HTMLImageElement (crossOrigin anonymous), or null on failure
 * with info.error set. info.url is the URL used.
 * Returns a stop() function. options are passed to snapshotUrl (e.g. { via: "direct" }).
 */
export function onRefresh(cam, cb, intervalMs = 60000, options = {}) {
  let stopped = false;
  let timer = null;
  const tick = async () => {
    try {
      const img = await loadSnapshot(cam, options);
      if (!stopped) cb(img, cam, { url: img.src, at: Date.now() });
    } catch (e) {
      if (!stopped) cb(null, cam, { url: snapshotUrl(cam, { ...options, bust: false }), error: e });
    }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  tick();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}
