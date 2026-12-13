// Region picker data, built from the camera list itself (country -> region/state -> optional sub-area).
// New countries / states show up automatically when cams.json grows.

let names = null;
try { names = new Intl.DisplayNames(["en"], { type: "region" }); } catch { names = null; }
export function countryName(cc) {
  if (!cc) return "Unknown";
  try { return (names && names.of(String(cc).toUpperCase())) || cc; } catch { return cc; }
}

// NYC DOT cams carry region "New York City - <borough>": they belong to the state "New York", borough is the sub-area.
export function regionOf(c) {
  const r = c.region || "Unknown";
  return r.startsWith("New York City") ? "New York" : r;
}

export function areaOf(c) {
  if (c.area) return String(c.area);
  if (c.source === "caltrans") { const d = String(c.id).split(":")[1]; if (d && /^d\d+$/.test(d)) return "District " + d.slice(1); }
  if (c.region && c.region.startsWith("New York City - ")) return "NYC " + c.region.slice(16);
  return null;
}

const natural = (a, b) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });

/** -> sorted array of { code, name, total, readable, regions: [{ name, total, readable, areas: [{ name, total, readable }] }] } */
export function buildTree(cams) {
  const cs = new Map();
  for (const c of cams) {
    const code = c.country || "??";
    let co = cs.get(code);
    if (!co) cs.set(code, (co = { code, name: countryName(code), total: 0, readable: 0, rmap: new Map() }));
    const rn = regionOf(c);
    let re = co.rmap.get(rn);
    if (!re) co.rmap.set(rn, (re = { name: rn, total: 0, readable: 0, amap: new Map() }));
    const an = areaOf(c);
    if (an) {
      let ar = re.amap.get(an);
      if (!ar) re.amap.set(an, (ar = { name: an, total: 0, readable: 0 }));
      ar.total++; if (c.readable) ar.readable++;
    }
    co.total++; re.total++;
    if (c.readable) { co.readable++; re.readable++; }
  }
  return [...cs.values()].sort((a, b) => natural(a.name, b.name)).map((co) => ({
    code: co.code, name: co.name, total: co.total, readable: co.readable,
    regions: [...co.rmap.values()].sort((a, b) => natural(a.name, b.name)).map((re) => ({
      name: re.name, total: re.total, readable: re.readable,
      areas: [...re.amap.values()].sort((a, b) => natural(a.name, b.name)),
    })),
  }));
}

/** sel = { country: code|"*", region: name|"*", area: name|"*" } */
export function matches(c, sel) {
  if (sel.country !== "*" && (c.country || "??") !== sel.country) return false;
  if (sel.region !== "*" && regionOf(c) !== sel.region) return false;
  if (sel.area !== "*" && areaOf(c) !== sel.area) return false;
  return true;
}

export function label(sel, tree) {
  if (sel.country === "*") return "everywhere";
  const co = tree.find((x) => x.code === sel.country);
  const parts = [];
  if (sel.area !== "*") parts.push(sel.area);
  if (sel.region !== "*") parts.push(sel.region);
  parts.push(co ? co.name : sel.country);
  return parts.join(", ");
}
