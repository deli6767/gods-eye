// Parse "red bus", "bikes", "purse", "traffic lights" ... into COCO-SSD classes + optional colour.

export const COCO = ["person","bicycle","car","motorcycle","airplane","bus","train","truck","boat","traffic light",
  "fire hydrant","stop sign","parking meter","bench","bird","cat","dog","horse","sheep","cow","elephant","bear",
  "zebra","giraffe","backpack","umbrella","handbag","tie","suitcase","frisbee","skis","snowboard","sports ball",
  "kite","baseball bat","baseball glove","skateboard","surfboard","tennis racket","bottle","wine glass","cup",
  "fork","knife","spoon","bowl","banana","apple","sandwich","orange","broccoli","carrot","hot dog","pizza",
  "donut","cake","chair","couch","potted plant","bed","dining table","toilet","tv","laptop","mouse","remote",
  "keyboard","cell phone","microwave","oven","toaster","sink","refrigerator","book","clock","vase","scissors",
  "teddy bear","hair drier","toothbrush"];

export const COLOURS = ["red","blue","green","yellow","white","black","orange"];

// synonym -> list of COCO classes
const SYN = {
  purse: ["handbag"], bag: ["handbag","backpack","suitcase"], handbag: ["handbag"], pocketbook: ["handbag"],
  rucksack: ["backpack"], luggage: ["suitcase"], suitcase: ["suitcase"],
  bike: ["bicycle"], cycle: ["bicycle"], cyclist: ["bicycle"], bicycle: ["bicycle"],
  motorbike: ["motorcycle"], scooter: ["motorcycle"], moped: ["motorcycle"], motorcycle: ["motorcycle"],
  person: ["person"], people: ["person"], pedestrian: ["person"], human: ["person"], man: ["person"],
  woman: ["person"], crowd: ["person"], walker: ["person"], child: ["person"], kid: ["person"],
  car: ["car"], taxi: ["car"], cab: ["car"], sedan: ["car"], suv: ["car"], auto: ["car"], automobile: ["car"],
  van: ["car","truck"], pickup: ["truck"], lorry: ["truck"], truck: ["truck"],
  vehicle: ["car","truck","bus","motorcycle"],
  bus: ["bus"], coach: ["bus"], minibus: ["bus"], "double decker": ["bus"], doubledecker: ["bus"],
  "double-decker": ["bus"],
  plane: ["airplane"], aeroplane: ["airplane"], airplane: ["airplane"], jet: ["airplane"],
  train: ["train"], tram: ["train"], subway: ["train"], metro: ["train"],
  boat: ["boat"], ship: ["boat"], ferry: ["boat"], yacht: ["boat"],
  "traffic light": ["traffic light"], "traffic signal": ["traffic light"], stoplight: ["traffic light"],
  "stop light": ["traffic light"], signal: ["traffic light"],
  hydrant: ["fire hydrant"], "fire hydrant": ["fire hydrant"], "stop sign": ["stop sign"], sign: ["stop sign"],
  "parking meter": ["parking meter"], meter: ["parking meter"],
  phone: ["cell phone"], mobile: ["cell phone"], "cell phone": ["cell phone"], television: ["tv"],
  sofa: ["couch"], table: ["dining table"], plant: ["potted plant"], teddy: ["teddy bear"],
  puppy: ["dog"], pigeon: ["bird"], seagull: ["bird"], bin: [], ball: ["sports ball"], football: ["sports ball"],
  brolly: ["umbrella"], parasol: ["umbrella"],
};
for (const c of COCO) if (!SYN[c]) SYN[c] = [c];
const COLOUR_ALIAS = { grey: null, gray: null, crimson: "red", scarlet: "red", navy: "blue" };

function singular(w) {
  const out = [w];
  if (w.endsWith("ies")) out.push(w.slice(0, -3) + "y");
  if (w.endsWith("es")) out.push(w.slice(0, -2));
  if (w.endsWith("s")) out.push(w.slice(0, -1));
  return out;
}

function lookup(phrase) {
  for (const cand of singular(phrase)) if (SYN[cand]) return SYN[cand];
  return null;
}

const STOP = ["a", "an", "the", "find", "show", "me", "any", "some", "look", "for", "search"];
const EXTRA = { lady: ["person"], ladies: ["person"], guy: ["person"], girl: ["person"], boy: ["person"], men: ["person"], women: ["person"], persons: ["person"], bloke: ["person"] };
for (const k in EXTRA) if (!SYN[k]) SYN[k] = EXTRA[k];

/** -> { ok, mode: "coco"|"open", classes[], anchors[], colour|null, label, short, text, error? }
 *  coco: every word is a known object (+ at most one colour), e.g. "red bus", "yellow taxi", "dog".
 *  open: anything else ("lady with a red purse", "man on a bike", "purple car") -> MobileCLIP rerank. */
export function parseQuery(text, forceOpen = false) {
  const raw = String(text || "").toLowerCase().replace(/[^a-z- ]+/g, " ").replace(/\s+/g, " ").trim();
  const words = raw.split(" ").filter((w) => w && !STOP.includes(w));
  if (!words.length) return { ok: false, error: "Type something to look for, e.g. red bus or man on a bike." };
  let colour = null, unknown = 0;
  const anchors = [], nouns = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (COLOURS.includes(w) && !colour) { colour = w; continue; }
    if (COLOUR_ALIAS[w]) { colour = colour || COLOUR_ALIAS[w]; continue; }
    const two = words[i + 1] ? lookup(w + " " + words[i + 1]) : null;
    const hit = two || lookup(w);
    if (hit && hit.length) { anchors.push(...hit); nouns.push(two ? w + " " + words[i + 1] : w); if (two) i++; }
    else unknown++;
  }
  const uniq = [...new Set(anchors)];
  if (!forceOpen && !unknown && nouns.length === 1 && uniq.length) {
    return { ok: true, mode: "coco", classes: uniq, anchors: uniq, colour, text: raw, short: (colour ? colour + " " : "") + nouns[0], label: (colour ? colour + " " : "") + uniq.join(" / ") };
  }
  const t = raw.replace(/^(find|show me|look for|search for)\s+/, "");
  return { ok: true, mode: "open", classes: [], anchors: uniq, colour, text: t, short: t.length > 22 ? t.slice(0, 21) + "…" : t, label: t + " (AI search)" };
}

export function parseQueryOld(text) {
  const words = String(text || "").toLowerCase().replace(/[^a-z\- ]+/g, " ").split(/\s+/).filter(Boolean)
    .filter((w) => !["a", "an", "the", "find", "show", "me", "any", "some"].includes(w));
  let colour = null;
  const rest = [];
  for (const w of words) {
    if (COLOURS.includes(w)) colour = w;
    else if (w in COLOUR_ALIAS) {
      if (COLOUR_ALIAS[w]) colour = COLOUR_ALIAS[w];
      else return { ok: false, error: '"' + w + '" isn\'t supported. Colours: ' + COLOURS.join(", ") };
    } else rest.push(w);
  }
  if (!rest.length) {
    return { ok: false, error: colour ? 'Add an object after "' + colour + '", e.g. "' + colour + ' bus".' : "Type something to look for, e.g. red bus." };
  }
  // longest phrase first: "traffic light", then single words
  let classes = lookup(rest.join(" "));
  if (!classes) {
    classes = [];
    for (let i = 0; i < rest.length; i++) {
      const two = rest[i] + " " + (rest[i + 1] || "");
      const hit = (rest[i + 1] && lookup(two)) || lookup(rest[i]);
      if (hit) { classes.push(...hit); if (rest[i + 1] && lookup(two)) i++; }
    }
    classes = [...new Set(classes)];
  }
  if (!classes || !classes.length) {
    return { ok: false, error: 'Don\'t know "' + rest.join(" ") + '". Try: person, car, bus, truck, bike, motorcycle, handbag, umbrella, dog, traffic light...' };
  }
  const label = (colour ? colour + " " : "") + classes.join(" / ");
  return { ok: true, classes, colour, label };
}
