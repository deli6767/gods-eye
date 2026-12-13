// Scan loop: fetch snapshots a few at a time, detect, filter by class/score/colour, or (open mode) rerank crops with MobileCLIP.
import { loadSnapshot } from "./feeds/feeds.js";
import { boxColour } from "./colour.js";
import { detectFrame, classMin, alsoCount } from "./detect.js";
import { candidates, scoreCrops } from "./openvocab.js";

const CACHE_MS = 60000;      // never re-download the same camera sooner than this
const CACHE_MAX = 40;        // keep memory flat on phones during 3,000-cam scans
const MIN_GAP_MS = 120;      // global gap between snapshot request starts (polite pacing)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Scanner {
  constructor(model) {
    this.model = model;
    this.cache = new Map();  // cam.id -> { at, canvas, dets, thorough }
    this.lastStart = 0;
    this.detectChain = Promise.resolve(); // model.detect runs one at a time
  }

  async snap(cam, thorough = false, signal = null) {
    const hit = this.cache.get(cam.id);
    if (hit && Date.now() - hit.at < CACHE_MS && (hit.thorough || !thorough)) return { ...hit, cached: true };
    const wait = this.lastStart + MIN_GAP_MS - Date.now();
    this.lastStart = Math.max(Date.now(), this.lastStart + MIN_GAP_MS);
    if (wait > 0) await sleep(wait);
    if (signal && signal.aborted) throw new Error("stopped");
    const img = await loadSnapshot(cam);
    if (signal && signal.aborted) throw new Error("stopped");
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext("2d", { willReadFrequently: true }).drawImage(img, 0, 0);
    const job = async () => { const t0 = performance.now(); const dets = await detectFrame(this.model, canvas, thorough); return { dets, ms: performance.now() - t0 }; };
    const { dets, ms } = await (this.detectChain = this.detectChain.then(job, job));
    const entry = { at: Date.now(), canvas, dets, ms, thorough };
    this.cache.delete(cam.id); this.cache.set(cam.id, entry);
    while (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value);
    return { ...entry, cached: false };
  }

  /**
   * opts: { cams, query, minScore, concurrency, signal, thorough, ov (open-vocab model), ovQuery (encoded text),
   *         onProgress(p), onHit(hit), onCam(cam, info), onStart(cam) }
   */
  async run(opts) {
    const { cams, query, minScore = 0.4, concurrency = 4, signal, thorough = false } = opts;
    const open = query.mode === "open";
    const stats = { total: cams.length, scanned: 0, failed: 0, hits: 0, detections: 0, ms: 0, detMs: 0, ovMs: 0, crops: 0, cached: 0, t0: performance.now() };
    let next = 0;
    const emit = () => opts.onProgress && opts.onProgress({ ...stats, elapsed: performance.now() - stats.t0 });
    const worker = async () => {
      while (!signal?.aborted) {
        const i = next++;
        if (i >= cams.length) return;
        const cam = cams[i];
        try {
          opts.onStart && opts.onStart(cam);
          const s = await this.snap(cam, thorough, signal);
          if (signal?.aborted) return;
          const W = s.canvas.width, H = s.canvas.height;
          stats.scanned++;
          if (s.cached) stats.cached++; else stats.detMs += s.ms;
          let mine, matches;
          if (!open) {
            mine = s.dets.filter((d) => query.classes.some((c) => (d.class === c || alsoCount(c, d, W, H))) &&
              d.score >= classMin(query.classes.includes(d.class) ? d.class : query.classes[0], minScore));
            matches = mine;
            if (query.colour) {
              const ctx = s.canvas.getContext("2d", { willReadFrequently: true });
              matches = [];
              for (const d of mine) { const c = boxColour(ctx, d.bbox, cam.source, query.colour); if (c.match) matches.push({ ...d, colour: c }); }
            }
            matches = matches.map((d) => query.classes.includes(d.class) ? d : { ...d, class: query.classes[0] + "?", alias: d.class });
          } else {
            const cands = candidates(s.dets, W, H, query.anchors);
            const t0 = performance.now();
            const scored = await scoreCrops(opts.ov, opts.ovQuery, s.canvas, cands);
            stats.ovMs += performance.now() - t0; stats.crops += cands.length;
            mine = scored;
            const thr = opts.openMin ?? 0.6;
            matches = scored.filter((x) => x.score >= thr).map((x) => ({ class: query.short, score: x.score, bbox: x.bbox, kind: x.kind }));
            // keep only the best few, non-overlapping
            matches.sort((a, b) => b.score - a.score); matches = matches.slice(0, 3);
          }
          stats.detections += mine.length;
          opts.onCam && opts.onCam(cam, { objects: mine.length, matches: matches.length, canvas: s.canvas, at: s.at,
            dets: open ? s.dets.filter((d) => d.score >= 0.4) : s.dets.filter((d) => d.score >= classMin(d.class, minScore)), matchDets: matches });
          if (matches.length) {
            matches.sort((a, b) => b.score - a.score);
            stats.hits++;
            opts.onHit && opts.onHit({ cam, at: s.at, canvas: s.canvas, matches, objects: mine.length });
          }
        } catch (e) {
          if (signal?.aborted) return;
          stats.failed++;
          stats.scanned++;
          opts.onCam && opts.onCam(cam, { error: String(e.message || e) });
        }
        emit();
      }
    };
    emit();
    await Promise.all(Array.from({ length: concurrency }, worker));
    emit();
    return { ...stats, elapsed: performance.now() - stats.t0 };
  }
}

// deterministic shuffle so tests can reproduce a sample
export function sample(list, n, seed) {
  let a = list.slice();
  let s = seed == null ? (Math.random() * 2 ** 32) >>> 0 : seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return n > 0 && n < a.length ? a.slice(0, n) : a;
}
