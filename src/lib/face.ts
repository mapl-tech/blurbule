// Shared (client + server) vocabulary for skin tone and facial features, plus the matching score.
// No runtime imports (a type only), so it can run in the browser, on the server and in the seed script.
import type { SkinType } from "./skin-types";

// ---------- Skin tone: depth (ten steps, fair to very deep) + undertone ----------

/**
 * How light or deep skin is: six named shades, Fair, Light, Medium, Tan, Deep and Very deep, with an in-between step
 * after each of the first four, so a person between two can say so (anyone between Tan–deep and Deep, or Deep and Very
 * deep, picks both). Every step has a swatch per undertone, mixed like a foundation range; `neutral` stands in when the
 * undertone isn't known.
 *
 * The ten steps are the Monk Skin Tone Scale (Dr. Ellis Monk, with Google): the user chose it on 2026-12-18 ("using
 * monks 10 shade scale, create the 10 shades with people"). The neutral swatches are its ten colours, unchanged. Warm,
 * cool and olive turn its hue and change its richness by as much as they did on the earlier scale, so each still reads
 * as skin (a fixed shift turned the palest olive green). Each step's face is in lib/tone-faces.ts; Very deep's is the
 * guide's Espresso (the user, the same day: "redo the strip with espresso as very deep"), whose skin reads within
 * 1.5 L* of Monk 10, as Tan's, Bronze's and Walnut's do of Monk 7 to 9.
 */
export const SKIN_DEPTHS = [
  { depth: 1, name: "Fair", named: true, hex: { warm: "#f5ede3", neutral: "#f6ede4", cool: "#f7ede5", olive: "#f3eee5" } },
  { depth: 2, name: "Fair–light", named: false, hex: { warm: "#f2e7d9", neutral: "#f3e7db", cool: "#f4e7dd", olive: "#eee8dd" } },
  { depth: 3, name: "Light", named: true, hex: { warm: "#f4ebcd", neutral: "#f7ead0", cool: "#fae9d2", olive: "#f0ecd4" } },
  { depth: 4, name: "Light–medium", named: false, hex: { warm: "#e5dab7", neutral: "#eadaba", cool: "#eed8bc", olive: "#e2dbbf" } },
  { depth: 5, name: "Medium", named: true, hex: { warm: "#d3bf92", neutral: "#d7bd96", cool: "#dbbb9a", olive: "#cdc09c" } },
  { depth: 6, name: "Medium–tan", named: false, hex: { warm: "#9c804f", neutral: "#a07e56", cool: "#a57c5c", olive: "#94815b" } },
  { depth: 7, name: "Tan", named: true, hex: { warm: "#805d3c", neutral: "#825c43", cool: "#835b49", olive: "#795f45" } },
  { depth: 8, name: "Tan–deep", named: false, hex: { warm: "#604230", neutral: "#604134", cool: "#614139", olive: "#5b4434" } },
  { depth: 9, name: "Deep", named: true, hex: { warm: "#393128", neutral: "#3a312a", cool: "#3a302b", olive: "#37322b" } },
  { depth: 10, name: "Very deep", named: true, hex: { warm: "#28231e", neutral: "#292420", cool: "#292321", olive: "#272420" } },
] as const;

export const UNDERTONES = [
  // The clues the undertones blog post backs (white paper in daylight, how sun treats you, olive misses), not the vein
  // and jewellery tests it calls unreliable (text audit 2026-12-18, P36).
  { value: "warm", label: "Warm", hint: "Golden or yellow next to white paper in daylight; sun turns you golden, not rosy." },
  { value: "cool", label: "Cool", hint: "Pinker next to white paper in daylight; you burn and stay rosy." },
  { value: "neutral", label: "Neutral", hint: "A mix of both: neither pink nor golden wins." },
  { value: "olive", label: "Olive", hint: "A greenish cast; many foundations look too yellow, too orange or ashy on you." },
] as const;

export type Undertone = (typeof UNDERTONES)[number]["value"];

/**
 * "Not sure" is a real answer (the user, 2026-12-12: "someone should be able to say they dont know"), so nobody is made
 * to guess. It's stored as 'unsure', never counts toward a match, and pages then show only the shade.
 */
export const UNDERTONE_UNSURE = "unsure";
export type UndertoneAnswer = Undertone | typeof UNDERTONE_UNSURE;
export const UNDERTONE_ANSWERS = ["warm", "cool", "neutral", "olive", UNDERTONE_UNSURE] as const;
/** The undertone when the person has said one, or null for "Not sure" (or nothing). */
export const knownUndertone = (u?: string | null): Undertone | null =>
  u && UNDERTONES.some((x) => x.value === u) ? (u as Undertone) : null;

export const isDepth = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= SKIN_DEPTHS.length;
const step = (depth: number) => SKIN_DEPTHS[Math.min(SKIN_DEPTHS.length, Math.max(1, Math.round(depth))) - 1];

/** "Light–medium" */
export const depthName = (depth: number) => step(depth).name;

/** The swatch for a depth, in the person's undertone when it's known. */
export function skinHex(depth: number, undertone?: string | null): string {
  const hex = step(depth).hex;
  const known = knownUndertone(undertone);
  return known ? hex[known] : hex.neutral;
}

// ---------- Shades: where a person sits on the scale ----------
// One step, or two side by side for someone between them. Both count fully: an artist on either is on your shade.
// Stored as skin_depth (the lighter) and skin_depth_2 (the next step, or null).

/** One shade, or two neighbouring shades lighter first. */
export const isShades = (v: unknown): v is number[] =>
  Array.isArray(v) && (v.length === 1 || (v.length === 2 && v[1] === v[0] + 1)) && v.every(isDepth);

/** The shades from a stored pair of columns. */
export const toShades = (depth: number, depth2?: number | null): number[] => (depth2 ? [depth, depth2] : [depth]);

/** The columns to store shades in. */
export const shadeColumns = (shades: number[]): [number, number | null] => [shades[0], shades[1] ?? null];

/** Shades from the address bar or a form (`depth=5&depth=6`): valid ones only, or null. */
export function parseShades(v: unknown): number[] | null {
  const list = (Array.isArray(v) ? v : v == null ? [] : [v]).map(Number);
  const sorted = [...new Set(list)].sort((a, b) => a - b);
  return isShades(sorted) ? sorted : null;
}

/** `depth=5&depth=6`, for links that carry someone's shades. */
export const shadesQuery = (shades: number[]) => shades.map((d) => `depth=${d}`).join("&");

/** "Medium", or "Medium and Medium–tan". */
export const shadesName = (shades: number[]) => shades.map(depthName).join(" and ");

/** Steps between the nearest of two sets of shades: 0 when they share one. */
export const shadeGap = (a: number[], b: number[]) => Math.min(...a.flatMap((x) => b.map((y) => Math.abs(x - y))));

/** "Light–medium, warm undertone", or just the shades when the undertone isn't known. */
export const describeSkin = (shades: number[], undertone?: string | null) =>
  knownUndertone(undertone) ? `${shadesName(shades)}, ${undertone} undertone` : shadesName(shades);

/** "Medium, warm" for side-by-side tables, or just "Medium" when the undertone isn't known. */
const toneWords = (shades: number[], undertone?: string | null) =>
  knownUndertone(undertone) ? `${shadesName(shades)}, ${undertone}` : shadesName(shades);

/**
 * How each step's own face on the site (lib/tone-faces.ts) reads, as the skin tone finder reads a photo: the CIELAB L*
 * of the middle half of the face's skin by lightness (lib/faceScan.ts). Measured on the headshots the user picked on
 * 2026-12-18. From Medium to Deep the faces were set to even steps (about 8.6 apart), so no two neighbours look alike. A
 * photo that reads lighter than Fair's face is Fair, and one that reads deeper than Very deep's face is Very deep.
 */
const FACE_L = [79.4, 77.3, 72.7, 70.5, 65.8, 57.2, 48.7, 40.1, 31.5, 23.9] as const;

/**
 * Where a photo's skin sits on the scale, from its CIELAB lightness. A photo reads differently from a flat swatch (it is
 * exposed for the face, and light on the cheeks lifts the average), so each step is placed where its own face reads
 * (FACE_L), and a photo between two faces sits between their steps in proportion. Within a quarter step of a shade it
 * gives that shade; between two, it gives both. A first guess, for the person to confirm or change.
 */
export function shadesFromPhotoLightness(L: number): number[] {
  const last = FACE_L.length - 1;
  // The first face that reads deeper than the photo: the photo sits between its step and the one before.
  const deeper = FACE_L.findIndex((f) => f < L);
  const x = deeper === 0 ? 1 : deeper < 0 ? last + 1 : deeper + (FACE_L[deeper - 1] - L) / (FACE_L[deeper - 1] - FACE_L[deeper]);
  const below = Math.floor(x);
  const past = x - below;
  return past > 0.25 && past < 0.75 && below < SKIN_DEPTHS.length ? [below, below + 1] : [Math.round(x)];
}

export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lin = (c: number) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

// ---------- Facial features ----------
// Each feature has a fixed list of options. Scans suggest an option; the person confirms or changes it.

export const FEATURES = {
  faceShape: {
    label: "Face shape",
    weight: 1,
    options: ["oval", "round", "square", "heart", "oblong", "diamond"],
  },
  eyeShape: {
    label: "Eye shape",
    weight: 1.5,
    options: ["almond", "round", "narrow"],
  },
  lidType: {
    label: "Eyelids",
    weight: 2, // the single biggest driver of how eye makeup has to be applied
    options: ["visible crease", "hooded", "monolid", "deep-set"],
  },
  eyeTilt: {
    label: "Eye tilt",
    weight: 1,
    options: ["upturned", "straight", "downturned"],
  },
  eyeSpacing: {
    label: "Eye spacing",
    weight: 0.75,
    options: ["close-set", "average", "wide-set"],
  },
  noseWidth: {
    label: "Nose width",
    weight: 0.5,
    options: ["narrow", "medium", "wide"],
  },
  lipFullness: {
    label: "Lips",
    weight: 1,
    options: ["thin", "medium", "full"],
  },
  lipBalance: {
    label: "Lip balance",
    weight: 0.5,
    options: ["fuller top lip", "balanced", "fuller bottom lip"],
  },
  browArch: {
    label: "Brows",
    weight: 0.75,
    options: ["straight", "soft arch", "high arch"],
  },
} as const;

export type FeatureKey = keyof typeof FEATURES;
export type FeatureSet = { [K in FeatureKey]: (typeof FEATURES)[K]["options"][number] };
export type PartialFeatureSet = Partial<{ [K in FeatureKey]: string }>;
export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];

/** Features a photo can't reliably reveal: the person must choose these themselves. */
export const MANUAL_FEATURES: FeatureKey[] = ["lidType"];

/** Numeric ratios from the front photo (all scale-free, so photo size doesn't matter). */
export type Measurements = {
  faceLengthToWidth: number;
  jawToCheek: number;
  foreheadToCheek: number;
  eyeOpenness: number;
  eyeTiltDeg: number;
  eyeSpacing: number;
  noseToEyeGap: number;
  lipHeightToWidth: number;
  upperToLowerLip: number;
  browArch: number;
};

// Typical spread of each ratio across faces, used to put them on a common scale when comparing.
const MEASUREMENT_SPREAD: Record<keyof Measurements, number> = {
  faceLengthToWidth: 0.1,
  jawToCheek: 0.06,
  foreheadToCheek: 0.06,
  eyeOpenness: 0.06,
  eyeTiltDeg: 3,
  eyeSpacing: 0.12,
  noseToEyeGap: 0.12,
  lipHeightToWidth: 0.08,
  upperToLowerLip: 0.15,
  browArch: 0.04,
};

// ---------- Matching ----------

export type FaceProfileForMatch = {
  /** One shade, or two neighbouring shades, 1 (Fair) to 10 (Very deep): see SKIN_DEPTHS. */
  shades: number[];
  undertone: UndertoneAnswer;
  /** Never part of the score: it only breaks ties between equal matches (lib/queries.ts), and shows side by side. */
  skinType?: SkinType | null;
  features: PartialFeatureSet;
  measurements?: Measurements | null;
};

export type MatchReason = { label: string; strong: boolean };
export type MatchResult = { score: number; reasons: MatchReason[] };

const UNDERTONE_SIMILARITY: Record<string, number> = {
  "warm|warm": 1,
  "cool|cool": 1,
  "neutral|neutral": 1,
  "olive|olive": 1,
  "neutral|warm": 0.6,
  "neutral|cool": 0.6,
  "neutral|olive": 0.6,
  "olive|warm": 0.5,
  "cool|olive": 0.3,
  "cool|warm": 0,
};

function undertoneSimilarity(a: string, b: string) {
  return UNDERTONE_SIMILARITY[[a, b].sort().join("|")] ?? 0;
}

// Options are ordered, so a neighbouring option (e.g. "medium" vs "full") earns partial credit.
function featureSimilarity(key: FeatureKey, a?: string, b?: string): number | null {
  if (!a || !b) return null;
  if (a === b) return 1;
  const opts = FEATURES[key].options as readonly string[];
  const ordered = key !== "faceShape" && key !== "lidType";
  if (!ordered) return 0;
  return Math.abs(opts.indexOf(a) - opts.indexOf(b)) === 1 ? 0.4 : 0;
}

/** How much each part counts toward a match. Skin tone counts most: with the undertone, over half the score. */
const MATCH_WEIGHTS = { tone: 0.45, undertone: 0.1, features: 0.35, geometry: 0.1 };
/** Skin tone credit by how many depth steps apart the nearest shades are: 0, 1, 2, 3 or more. */
const TONE_BY_GAP = [1, 0.6, 0.2, 0];

/**
 * Similarity between a learner and an expert, 0–100, from every face detail both have given, skin tone counting most:
 *   skin tone (depth step)  45%
 *   undertone               10% (only when both have said one; otherwise the rest share its part)
 *   confirmed features      35% (weighted; eyelids and eye shape count most)
 *   measured proportions    10% (only when both have a front-photo scan; otherwise the rest share its part)
 * The skin tone reason, when there is one, always comes first, so a card's first chip says how close the skin is.
 */
export function matchScore(learner: FaceProfileForMatch, expert: FaceProfileForMatch): MatchResult {
  const reasons: MatchReason[] = [];

  // Sharing a shade scores fully, the shade next door 0.6, two steps apart 0.2, and three or more nothing. With two
  // shades on either side, the nearest pair counts.
  const depthGap = shadeGap(learner.shades, expert.shades);
  const tone = TONE_BY_GAP[Math.min(depthGap, TONE_BY_GAP.length - 1)];
  const nearest = expert.shades.find((e) => learner.shades.some((l) => Math.abs(l - e) === depthGap)) ?? expert.shades[0];
  const skin: MatchReason | null =
    depthGap === 0
      ? { label: `Same skin tone (${depthName(nearest)})`, strong: true }
      : depthGap === 1
        ? { label: `Close skin tone (${depthName(nearest)})`, strong: false }
        : null;

  // "Not sure" on either side: the undertone doesn't count, for or against.
  const under =
    knownUndertone(learner.undertone) && knownUndertone(expert.undertone) ? undertoneSimilarity(learner.undertone, expert.undertone) : null;
  if (under === 1) reasons.push({ label: `${cap(expert.undertone)} undertone`, strong: true });

  let featureTotal = 0;
  let featureWeight = 0;
  for (const key of FEATURE_KEYS) {
    const sim = featureSimilarity(key, learner.features[key], expert.features[key]);
    if (sim === null) continue;
    const w = FEATURES[key].weight;
    featureTotal += sim * w;
    featureWeight += w;
    if (sim === 1 && w >= 1) {
      reasons.push({ label: describeFeature(key, expert.features[key]!), strong: w >= 1.5 });
    }
  }
  const features = featureWeight ? featureTotal / featureWeight : 0;

  let geometry: number | null = null;
  if (learner.measurements && expert.measurements) {
    let sumSq = 0;
    let n = 0;
    for (const k of Object.keys(MEASUREMENT_SPREAD) as (keyof Measurements)[]) {
      const a = learner.measurements[k];
      const b = expert.measurements[k];
      if (typeof a !== "number" || typeof b !== "number") continue;
      sumSq += ((a - b) / MEASUREMENT_SPREAD[k]) ** 2;
      n++;
    }
    if (n) geometry = Math.exp(-sumSq / n / 2);
  }

  const W = MATCH_WEIGHTS;
  const underW = under === null ? 0 : W.undertone;
  const total = W.tone + underW + W.features + (geometry === null ? 0 : W.geometry);
  const score = (100 * (W.tone * tone + underW * (under ?? 0) + W.features * features + W.geometry * (geometry ?? 0))) / total;

  reasons.sort((a, b) => Number(b.strong) - Number(a.strong));
  return { score: Math.round(score), reasons: (skin ? [skin, ...reasons] : reasons).slice(0, 4) };
}

export type FeatureComparison = {
  key: FeatureKey | "skin" | "skinType";
  label: string;
  theirs: string;
  yours: string | null;
  /** same, close (a neighbouring option or the next skin depth step), different, or null when you haven't said. */
  likeness: "same" | "close" | "different" | null;
};

/** Side by side, feature by feature: where an artist's face is like yours. Most important first. */
export function compareFeatures(learner: FaceProfileForMatch | null, expert: FaceProfileForMatch): FeatureComparison[] {
  const gap = learner ? shadeGap(learner.shades, expert.shades) : null;
  const rows: FeatureComparison[] = [
    {
      key: "skin",
      label: "Skin tone",
      theirs: toneWords(expert.shades, expert.undertone),
      yours: learner ? toneWords(learner.shades, learner.undertone) : null,
      likeness:
        gap === null
          ? null
          : gap === 0 && (!knownUndertone(learner!.undertone) || !knownUndertone(expert.undertone) || learner!.undertone === expert.undertone)
            ? "same"
            : gap <= 1
              ? "close"
              : "different",
    },
  ];
  if (expert.skinType) {
    const yours = learner?.skinType ?? null;
    rows.push({
      key: "skinType",
      label: "Skin type",
      theirs: expert.skinType,
      yours,
      likeness: yours === null ? null : yours === expert.skinType ? "same" : skinTypesClose(yours, expert.skinType) ? "close" : "different",
    });
  }
  const keys = [...FEATURE_KEYS].sort((a, b) => FEATURES[b].weight - FEATURES[a].weight);
  for (const key of keys) {
    const theirs = expert.features[key];
    if (!theirs) continue;
    const yours = learner?.features[key] ?? null;
    const sim = featureSimilarity(key, yours ?? undefined, theirs);
    rows.push({ key, label: FEATURES[key].label, theirs, yours, likeness: sim === null ? null : sim === 1 ? "same" : sim > 0 ? "close" : "different" });
  }
  return rows;
}

/** Oily and dry are opposites; every other pair of different types shares something (combination is part of both). */
function skinTypesClose(a: SkinType, b: SkinType) {
  return !(a === "oily" && b === "dry") && !(a === "dry" && b === "oily");
}

/** An eyelid type as it reads mid-sentence: "hooded eyelids", "monolids", "deep-set eyes", "visible lid creases". */
export function lidPhrase(value: string): string {
  switch (value) {
    case "monolid":
      return "monolids";
    case "deep-set":
      return "deep-set eyes";
    case "visible crease":
      return "visible lid creases";
    default:
      return `${value} eyelids`;
  }
}

export function describeFeature(key: FeatureKey, value: string): string {
  switch (key) {
    case "faceShape":
      return `${cap(value)} face`;
    case "eyeShape":
      return `${cap(value)} eyes`;
    case "lidType":
      return value === "visible crease" ? "Visible lid crease" : `${cap(value)} eyes`;
    case "eyeTilt":
      return value === "straight" ? "Straight eye tilt" : `${cap(value)} eyes`;
    case "eyeSpacing":
      return value === "average" ? "Average eye spacing" : `${cap(value)} eyes`;
    case "noseWidth":
      return `${cap(value)} nose`;
    case "lipFullness":
      return `${cap(value)} lips`;
    case "lipBalance":
      return cap(value);
    case "browArch":
      return value === "straight" ? "Straight brows" : `${cap(value)} brows`;
  }
}


const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Minimum score to make the shortlist. */
export const SHORTLIST_THRESHOLD = 55;
