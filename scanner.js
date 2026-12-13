// Scan loop: fetch snapshots in small batches, run COCO-SSD, filter by class/score/colour.
import { loadSnapshot } from "./feeds/feeds.js";
import { boxColour } from "./colour.js";

const CACHE_MS = 60000;      // never re-download the same camera sooner than this
const MIN_GAP_MS = 150;      // global gap between snapshot request starts (polite pacing)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Scanner {
  constructor(model) {
    this.model = model;
    this.cache = new Map();  // cam.id -> { at, canvas, dets }
    this.lastStart = 0;
    this.detectChain = Promise.resolve(); // model.detect runs one at a time
  }

  async snap(cam) {
    const hit = this.cache.get(cam.id);
    if (hit && Date.now() - hit.at < CACHE_MS) return { ...hit, cached: true };
    const wait = this.lastStart + MIN_GAP_MS - Date.now();
    this.lastStart = Math.max(Date.now(), this.lastStart + MIN_GAP_MS);
    if (wait > 0) await sleep(wait);
    const img = await loadSnapshot(cam);
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext("2d", { willReadFrequently: true }).drawImage(img, 0, 0);
    const t0 = performance.now();
    const dets = await (this.detectChain = this.detectChain.then(() => this.model.detect(canvas, 30, 0.25)));
    const entry = { at: Date.now(), canvas, dets, ms: performance.now() - t0 };
    this.cache.set(cam.id, entry);
    if (this.cache.size > 80) {
      for (const [k, v] of [...this.cache].sort((a, b) => a[1].at - b[1].at).slice(0, this.cache.size - 60)) {
        if (Date.now() - v.at >= CACHE_MS) this.cache.delete(k);
      }
    }
    return { ...entry, cached: false };
  }

  /**
   * opts: { cams, query:{classes,colour}, minScore, concurrency, signal, onProgress(p), onHit(hit), onCam(cam, info) }
   * Resolves with the final stats.
   */
  async run(opts) {
    const { cams, query, minScore = 0.4, concurrency = 4, signal } = opts;
    const stats = { total: cams.length, scanned: 0, failed: 0, hits: 0, detections: 0, ms: 0, cached: 0 };
    let next = 0;
    const emit = () => opts.onProgress && opts.onProgress({ ...stats });
    const worker = async () => {
      while (!signal?.aborted) {
        const i = next++;
        if (i >= cams.length) return;
        const cam = cams[i];
        try {
          opts.onStart && opts.onStart(cam);
          const s = await this.snap(cam);
          if (signal?.aborted) return;
          stats.scanned++;
          stats.ms += s.ms || 0;
          if (s.cached) stats.cached++;
          const mine = s.dets.filter((d) => query.classes.includes(d.class) && d.score >= minScore);
          stats.detections += mine.length;
          let matches = mine;
          if (query.colour) {
            const ctx = s.canvas.getContext("2d", { willReadFrequently: true });
            matches = [];
            for (const d of mine) {
              const c = boxColour(ctx, d.bbox, cam.source, query.colour);
              if (c.match) matches.push({ ...d, colour: c });
            }
          }
          opts.onCam && opts.onCam(cam, { objects: mine.length, matches: matches.length, canvas: s.canvas, at: s.at,
            dets: s.dets.filter((d) => d.score >= minScore), matchDets: matches });
          if (matches.length) {
            matches.sort((a, b) => b.score - a.score);
            stats.hits++;
            opts.onHit && opts.onHit({ cam, at: s.at, canvas: s.canvas, matches, objects: mine.length });
          }
        } catch (e) {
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
    return stats;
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
