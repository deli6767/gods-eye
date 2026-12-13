// Open-vocabulary search ("lady with a red purse", "man on a bike", "white van") in the browser.
// MobileCLIP-S0 (Apple, via Transformers.js, quantized ~55 MB, cached by the browser after the first load)
// scores image crops against the typed text. Crops come from COCO-SSD boxes (people, bags, vehicles, animals)
// plus a coarse tile grid for things COCO doesn't know. Runs on WebAssembly, so it works on phones without WebGPU.

const TJS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";
export const MODEL_ID = "Xenova/mobileclip_s0";
const SIZE = 256; // MobileCLIP-S0 input size

let loading = null;
const listeners = new Set();
const files = {};
function report(p) {
  if (p && p.file && (p.status === "progress" || p.status === "done" || p.status === "initiate")) {
    const f = files[p.file] || (files[p.file] = { loaded: 0, total: 0 });
    if (p.total) f.total = p.total;
    if (p.loaded != null) f.loaded = p.loaded;
    if (p.status === "done" && f.total) f.loaded = f.total;
  }
  let loaded = 0, total = 0;
  for (const f of Object.values(files)) { loaded += f.loaded; total += f.total; }
  for (const l of listeners) { try { l({ loaded, total, file: p && p.file, status: p && p.status }); } catch { /* ignore */ } }
}

/** Loads once; later calls share the same promise. onProgress({loaded,total}) in bytes. */
export function loadOpenVocab(onProgress) {
  if (onProgress) listeners.add(onProgress);
  if (!loading) {
    loading = (async () => {
      const t0 = performance.now();
      const T = await import(TJS_URL);
      T.env.allowLocalModels = false;
      const o = { progress_callback: report };
      const m = { dtype: "q8", device: "wasm", progress_callback: report };
      const [tok, text, proc, vis] = await Promise.all([
        T.AutoTokenizer.from_pretrained(MODEL_ID, o),
        T.CLIPTextModelWithProjection.from_pretrained(MODEL_ID, m),
        T.AutoProcessor.from_pretrained(MODEL_ID, o),
        T.CLIPVisionModelWithProjection.from_pretrained(MODEL_ID, m),
      ]);
      let bytes = 0; for (const f of Object.values(files)) bytes += f.total || f.loaded;
      return { T, tok, text, proc, vis, loadMs: performance.now() - t0, bytes, chain: Promise.resolve() };
    })().catch((e) => { loading = null; throw e; });
  }
  return loading;
}

const NEG_BASE = [
  "an empty road", "cars driving on a road", "a building", "trees and bushes", "the sky", "a street at night",
  "a person walking", "a bus", "a truck", "a parked car", "road markings", "a traffic sign", "a blurry image",
];

/** Text side, once per scan. Returns { emb: number[][], nPos, prompts } */
export async function encodeQuery(ov, q) {
  const text = q.text;
  const pos = ["a photo of " + text, "a CCTV camera image of " + text];
  const qn = " " + text.toLowerCase() + " ";
  const negs = NEG_BASE.filter((n) => {
    const core = n.replace(/^(an?|the) /, "");
    return !qn.includes(" " + core + " ") && !text.toLowerCase().includes(core);
  });
  if (q.anchors.includes("person") && !/^(a |an )?(person|people|man|woman|lady|guy)$/.test(text)) negs.push("a person", "a group of people");
  const prompts = pos.concat(negs.map((n) => "a photo of " + n));
  const inputs = ov.tok(prompts, { padding: "max_length", truncation: true });
  const { text_embeds } = await ov.text(inputs);
  return { emb: text_embeds.normalize().tolist(), nPos: pos.length, prompts };
}

const BIG = ["person", "bicycle", "car", "motorcycle", "bus", "truck", "dog", "cat", "horse", "bird", "handbag", "backpack", "umbrella", "suitcase", "bench", "boat", "train"];

/** Candidate regions in a frame: COCO boxes first, a 3x2 tile grid when boxes are scarce. */
export function candidates(dets, W, H, anchors) {
  const want = anchors && anchors.length ? anchors : BIG;
  const out = dets.filter((d) => d.score >= 0.2 && want.includes(d.class) && d.bbox[2] >= 8 && d.bbox[3] >= 8)
    .sort((a, b) => b.score - a.score).slice(0, 8)
    .map((d) => ({ bbox: d.bbox, kind: "box", cls: d.class }));
  if (out.length < 2) {
    const tw = W * 0.45, th = H * 0.6;
    for (const y of [0, H - th]) for (const x of [0, (W - tw) / 2, W - tw]) out.push({ bbox: [x, y, tw, th], kind: "tile", cls: "area" });
  }
  return out.slice(0, 10);
}

function cropCanvas(src, bbox) {
  const [x, y, w, h] = bbox;
  const W = src.width, H = src.height;
  // a bit of context around the box (a bag next to a person), squared, clamped to the frame
  const side = Math.min(Math.max(W, H), Math.max(w, h) * 1.3, Math.max(w, h) + 60);
  const cx = x + w / 2, cy = y + h / 2;
  let sx = Math.max(0, cx - side / 2), sy = Math.max(0, cy - side / 2);
  let sw = Math.min(side, W - sx), sh = Math.min(side, H - sy);
  sx = Math.max(0, Math.min(sx, W - sw)); sy = Math.max(0, Math.min(sy, H - sh));
  const c = document.createElement("canvas");
  c.width = c.height = SIZE;
  const g = c.getContext("2d");
  g.fillStyle = "#808080"; g.fillRect(0, 0, SIZE, SIZE);
  const s = SIZE / Math.max(sw, sh);
  g.drawImage(src, sx, sy, sw, sh, (SIZE - sw * s) / 2, (SIZE - sh * s) / 2, sw * s, sh * s);
  return c;
}

/** Scores every candidate: returns [{ bbox, kind, cls, score }] where score = P(query) vs the negatives. */
export async function scoreCrops(ov, query, canvas, cands) {
  if (!cands.length) return [];
  const run = async () => {
    const imgs = cands.map((cd) => ov.T.RawImage.fromCanvas(cropCanvas(canvas, cd.bbox)));
    const inputs = await ov.proc(imgs);
    const { image_embeds } = await ov.vis(inputs);
    return image_embeds.normalize().tolist();
  };
  const emb = await (ov.chain = ov.chain.then(run, run)); // one model call at a time
  const T = query.emb;
  return emb.map((v, i) => {
    const logits = T.map((t) => { let s = 0; for (let k = 0; k < v.length; k++) s += v[k] * t[k]; return 100 * s; });
    const mx = Math.max(...logits);
    const ex = logits.map((l) => Math.exp(l - mx));
    const sum = ex.reduce((a, b) => a + b, 0);
    let p = 0; for (let k = 0; k < query.nPos; k++) p += ex[k] / sum;
    return { ...cands[i], score: p };
  });
}
