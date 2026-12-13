// Dominant-colour check for a detected box. Ignores burned-in timestamp / logo overlays.

// Rectangles (fractions of the frame: x0,y0,x1,y1) where the camera burns in text or logos.
// Measured on real snapshots from each source.
export const OVERLAYS = {
  nycdot: [[0, 0, 1, 0.14]],
  caltrans: [[0, 0, 0.6, 0.2], [0, 0.88, 1, 1]],
  tfl: [[0.7, 0, 1, 0.2], [0, 0, 0.25, 0.08], [0.25, 0.92, 0.75, 1]],
};
const DEFAULT_OVERLAY = [[0, 0, 1, 0.1], [0, 0.9, 1, 1]];

const NAMES = ["red", "orange", "yellow", "green", "blue", "white", "black"];

function classify(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  const v = mx / 255, s = mx === 0 ? 0 : d / mx;
  if (v < 0.2) return "black";
  if (s < 0.2) return v > 0.72 ? "white" : (v < 0.3 ? "black" : "grey");
  if (s < 0.3 || v < 0.18) return "muted"; // relaxed: dark night reds still count
  let h;
  if (d === 0) h = 0;
  else if (mx === r) h = 60 * (((g - b) / d + 6) % 6);
  else if (mx === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  if (h < 18 || h >= 335) return "red";
  if (h < 40) return "orange";
  if (h < 70) return "yellow";
  if (h < 170) return "green";
  if (h < 265) return "blue";
  return "other"; // purple / pink: not a query colour
}

/**
 * ctx: 2D context of the full snapshot canvas. box: [x,y,w,h] in canvas px.
 * Returns { fracs:{red,...}, dominant, match, frac }.
 */
export function boxColour(ctx, box, source, wanted) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const [bx, by, bw, bh] = box;
  // inner 70%: less road/background at the edges
  const ix = Math.max(0, Math.floor(bx + bw * 0.15)), iy = Math.max(0, Math.floor(by + bh * 0.15));
  const iw = Math.min(W - ix, Math.floor(bw * 0.7)), ih = Math.min(H - iy, Math.floor(bh * 0.7));
  const fracs = Object.fromEntries(NAMES.concat(["grey", "muted", "other"]).map((n) => [n, 0]));
  if (iw < 2 || ih < 2) return { fracs, dominant: null, match: false, frac: 0 };
  const ov = (OVERLAYS[source] || DEFAULT_OVERLAY).map(([a, b, c, d]) => [a * W, b * H, c * W, d * H]);
  const data = ctx.getImageData(ix, iy, iw, ih).data;
  let n = 0;
  for (let y = 0; y < ih; y++) {
    const py = iy + y;
    for (let x = 0; x < iw; x++) {
      const px = ix + x;
      let skip = false;
      for (const o of ov) if (px >= o[0] && px < o[2] && py >= o[1] && py < o[3]) { skip = true; break; }
      if (skip) continue;
      const i = (y * iw + x) * 4;
      fracs[classify(data[i], data[i + 1], data[i + 2])]++;
      n++;
    }
  }
  if (n < 20) return { fracs, dominant: null, match: false, frac: 0 };
  for (const k in fracs) fracs[k] /= n;
  // dominant named colour: chromatic colours need 15% of the box, white/black need more.
  let dominant = null, best = 0;
  for (const c of NAMES) {
    const need = c === "white" ? 0.3 : c === "black" ? 0.5 : 0.1;
    if (fracs[c] >= need && fracs[c] / need > best) { best = fracs[c] / need; dominant = c; }
  }
  const frac = wanted ? fracs[wanted] : 0;
  let match = false;
  if (wanted) {
    if (wanted === "white" || wanted === "black") match = dominant === wanted;
    else {
      // chromatic: enough of the box, and no other chromatic colour clearly bigger
      const others = NAMES.slice(0, 5).filter((c) => c !== wanted).map((c) => fracs[c]);
      match = fracs[wanted] >= 0.1 && fracs[wanted] >= Math.max(...others) * 0.7;
    }
  }
  return { fracs, dominant, match, frac };
}
