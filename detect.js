// Better recall from COCO-SSD on small (320-352 px) traffic-cam frames, for every class.
// COCO-SSD resizes its input to 300x300 internally, so upscaling the whole frame alone changes nothing;
// what helps is lower per-class thresholds and (Thorough mode) 2x2 overlapping tiles, each tile ~2x zoomed,
// merged with the full frame by class-wise non-max suppression.

// Per-class detector floor. Tuned on hand-labelled London night frames (see README).
export const CLASS_MIN = { bus: 0.25, truck: 0.3, car: 0.3, person: 0.3, bicycle: 0.25, motorcycle: 0.25, handbag: 0.2, backpack: 0.2, umbrella: 0.25, dog: 0.3 };
export const DEFAULT_MIN = 0.35;
export const classMin = (cls, userMin) => Math.min(userMin ?? 1, CLASS_MIN[cls] ?? DEFAULT_MIN);

function iou(a, b) {
  const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]), y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return i / (a[2] * a[3] + b[2] * b[3] - i || 1);
}

export function nms(dets, thr = 0.5) {
  const out = [];
  for (const d of [...dets].sort((a, b) => b.score - a.score)) {
    if (!out.some((o) => o.class === d.class && (iou(o.bbox, d.bbox) > thr || contains(o.bbox, d.bbox)))) out.push(d);
  }
  return out;
}
// a tile can see half a bus; drop a same-class box mostly inside a bigger kept one
function contains(big, small) {
  const x1 = Math.max(big[0], small[0]), y1 = Math.max(big[1], small[1]);
  const x2 = Math.min(big[0] + big[2], small[0] + small[2]), y2 = Math.min(big[1] + big[3], small[1] + small[3]);
  return (Math.max(0, x2 - x1) * Math.max(0, y2 - y1)) / (small[2] * small[3] || 1) > 0.8;
}

const tileCanvas = document.createElement("canvas");
/** model = cocoSsd model. thorough: add 2x2 tiles. Returns merged detections in frame pixels (score >= 0.15). */
export async function detectFrame(model, canvas, thorough) {
  const W = canvas.width, H = canvas.height;
  let all = await model.detect(canvas, 50, 0.15);
  if (thorough) {
    const tw = Math.round(W * 0.6), th = Math.round(H * 0.6);
    tileCanvas.width = tw * 2; tileCanvas.height = th * 2;
    const g = tileCanvas.getContext("2d");
    for (const [tx, ty] of [[0, 0], [W - tw, 0], [0, H - th], [W - tw, H - th]]) {
      g.drawImage(canvas, tx, ty, tw, th, 0, 0, tw * 2, th * 2);
      const d = await model.detect(tileCanvas, 30, 0.15);
      for (const x of d) {
        const [bx, by, bw, bh] = x.bbox;
        // ignore boxes cut by an inner tile edge (the other tile / full frame sees them whole)
        const cut = (bx < 2 && tx > 0) || (by < 2 && ty > 0) || (bx + bw > tw * 2 - 2 && tx + tw < W) || (by + bh > th * 2 - 2 && ty + th < H);
        if (cut) continue;
        all.push({ class: x.class, score: x.score, bbox: [tx + bx / 2, ty + by / 2, bw / 2, bh / 2], tile: true });
      }
    }
  }
  return nms(all, 0.45);
}

/** Boxes of another class that may really be the wanted one (e.g. a big boxy "truck" that is a bus). */
export function alsoCount(cls, d, W, H) {
  if (cls === "bus" && (d.class === "truck" || d.class === "car")) {
    const [, , w, h] = d.bbox;
    return (w > W * 0.16 || h > H * 0.22) && h > w * 0.55; // big and tall/boxy
  }
  if (cls === "car" && d.class === "truck") return d.bbox[2] < W * 0.2; // vans
  if (cls === "bicycle" && d.class === "motorcycle") return true;
  return false;
}
