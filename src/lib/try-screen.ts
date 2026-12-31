import "server-only";
import { all, run } from "@/lib/db";

/**
 * The screen on Tries' words (the user, 2026-12-31): people who unlocked a look talk about its products and steps
 * freely ("the comment section can share what is in the tutorial but it would mostly be see by people who unlocked it"),
 * and members who didn't unlock it still see "limited comments", buyers' comments among them, "screened such that they
 * are safe for viewing by non-paid people".
 *
 * So each comment, and each Try's note, is read here as it's saved: if it names one of the look's products (its brand,
 * name or shade, whole or in part), any makeup brand on our list, a step of a tutorial or a shade code, it's kept for
 * people who unlocked the look (buyers_only = 1). No guessing by machine: plain word lists and patterns, and when in
 * doubt, it's held back. Read again for every Try of a look when its products change (rescreenLook).
 */

/** Makeup and skincare brands, as people write them, short forms included. Words people use for other things aren't here alone. */
export const MAKEUP_BRANDS: readonly string[] = [
  // Drugstore
  "maybelline", "l oreal", "loreal", "revlon", "covergirl", "cover girl", "nyx", "e l f", "elf", "elf cosmetics", "milani",
  "wet n wild", "wetnwild", "essence", "catrice", "rimmel", "physicians formula", "almay", "neutrogena", "max factor",
  "bourjois", "sally hansen", "burt s bees", "hard candy", "flower beauty", "jordana", "la girl", "l a girl", "makeup revolution",
  "revolution beauty", "sleek makeup", "barry m", "w7", "kiko", "kiko milano", "profusion", "bh cosmetics", "black radiance",
  "black opal", "iman cosmetics", "sacha cosmetics", "ruby kisses", "nyx professional", "colourpop", "colorpop", "jeffree star",
  "morphe", "bperfect", "juvia s place", "juvias place", "juvia",
  // Prestige
  "mac", "m a c", "mac cosmetics", "nars", "fenty", "fenty beauty", "rare beauty", "charlotte tilbury", "tilbury", "dior",
  "chanel", "ysl", "yves saint laurent", "giorgio armani", "armani", "armani beauty", "tom ford", "pat mcgrath", "pmg",
  "hourglass", "bobbi brown", "laura mercier", "clinique", "estee lauder", "estee", "lancome", "guerlain", "givenchy",
  "gucci beauty", "shiseido", "clarins", "sisley", "la mer", "make up for ever", "makeup forever", "make up forever", "mufe",
  "urban decay", "too faced", "tarte", "benefit", "benefit cosmetics", "smashbox", "stila", "it cosmetics", "bareminerals",
  "bare minerals", "anastasia beverly hills", "abh", "huda", "huda beauty", "natasha denona", "kvd", "kat von d", "becca",
  "laura geller", "lime crime", "dose of colors", "kylie cosmetics", "haus labs", "rhode", "glossier", "milk makeup",
  "kosas", "saie", "tower 28", "merit beauty", "ilia", "rms beauty", "westman atelier", "victoria beckham beauty",
  "lisa eldridge", "byredo", "patrick ta", "makeup by mario", "danessa myricks", "mented", "uoma", "ofra", "beauty bakerie",
  "fashion fair", "nudestix", "jones road", "kjaer weis", "ere perez", "iconic london", "sephora collection", "sephora",
  "ulta", "ulta beauty", "summer fridays", "hermes beauty", "valentino beauty", "prada beauty", "sigma beauty", "sigma",
  "real techniques", "ecotools", "beautyblender", "beauty blender", "zoeva", "wayne goss", "pixi", "fwee", "clio", "romand",
  "rom nd", "peripera", "etude", "etude house", "innisfree", "3ce", "laneige", "sulwhasoo", "dear dahlia", "hince", "amuse",
  "tirtir", "missha", "half magic", "about face", "selena gomez",
  // Skincare often named with makeup
  "cerave", "cetaphil", "la roche posay", "the ordinary", "paula s choice", "drunk elephant", "tatcha", "glow recipe",
  "supergoop", "eltamd", "elta md", "bioderma", "embryolisse", "mario badescu", "kiehl s", "kiehls", "dermalogica",
  "first aid beauty", "sol de janeiro", "aquaphor", "vaseline", "nivea", "olay",
];

/** Words a brand often carries that people leave off ("Fenty Beauty" is "Fenty"). */
const BRAND_SUFFIXES = new Set(["beauty", "cosmetics", "makeup", "make", "up", "professional", "pro", "labs", "lab", "london", "paris", "new", "york", "beverly", "hills", "milano", "collection", "by", "the", "co", "studio", "skin", "skincare", "and"]);

/** Words a product name carries that don't name it ("Pillow Talk Lipstick" is "Pillow Talk"). */
const GENERIC = new Set([
  "lipstick", "lip", "lips", "liner", "gloss", "balm", "oil", "stain", "tint", "matte", "satin", "sheer", "cream", "creamy",
  "liquid", "powder", "pressed", "loose", "stick", "pencil", "pen", "foundation", "concealer", "corrector", "primer", "setting",
  "spray", "mist", "blush", "bronzer", "highlighter", "highlight", "contour", "eyeshadow", "eye", "eyes", "shadow", "palette",
  "mascara", "brow", "brows", "gel", "pomade", "lash", "lashes", "glue", "brush", "sponge", "serum", "moisturizer", "moisturiser",
  "spf", "sunscreen", "cleanser", "toner", "base", "skin", "tint", "tinted", "long", "wear", "longwear", "lasting", "waterproof",
  "volume", "volumizing", "lengthening", "soft", "glow", "radiant", "luminous", "natural", "finish", "the", "a", "and", "of",
  "for", "with", "in", "on", "by", "my", "your", "all", "day", "mini", "travel", "size", "full", "new", "pro", "ultra", "super",
  "duo", "trio", "quad", "set", "kit", "refill", "shade", "color", "colour", "nude", "light", "medium", "deep", "dark", "fair",
  "tan", "warm", "cool", "neutral", "pink", "red", "brown", "black", "white", "clear", "gold", "rose", "peach", "berry", "plum",
  "it", "so", "one", "two", "no", "s", "x", "ml", "oz", "g", "pot", "jar", "tube", "face", "cheek", "cheeks", "lid", "lids",
  "perfect", "perfecting", "smooth", "smoothing", "blurring", "blur", "filter", "hydrating", "hydra", "dewy", "plump", "plumping",
]);

const ORDINALS = "first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|last|final|1st|2nd|3rd|[0-9]+th";
const NUMBERS = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[0-9]+";

/** Lowercase, accents and punctuation gone, one space between words, a space at each end: matching " word " is by whole words. */
export function screenText(s: string) {
  return ` ${s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, " ").replace(/[^a-z0-9]+/g, " ").trim()} `;
}

/** The words that name a product: its brand (and the brand without "Beauty" and the like), its name, its name without the generic words, its shade. */
function productTerms(p: { brand: string | null; name: string | null; shade: string | null }) {
  const terms = new Set<string>();
  const add = (t: string) => {
    const s = screenText(t).trim();
    if (!s) return;
    const words = s.split(" ");
    // A single short word, or one that's only generic ("Light", "Soft glow"), would hold back ordinary comments.
    if (words.every((w) => GENERIC.has(w) || BRAND_SUFFIXES.has(w))) return;
    if (words.length === 1 && s.length < 3) return;
    terms.add(s);
  };
  if (p.brand) {
    add(p.brand);
    const words = screenText(p.brand).trim().split(" ");
    add(words.filter((w) => !BRAND_SUFFIXES.has(w)).join(" "));
    // Each telling word of a brand alone: "Charlotte Tilbury" is "Tilbury" too.
    for (const w of words) if (w.length >= 4 && !BRAND_SUFFIXES.has(w) && !GENERIC.has(w)) add(w);
  }
  if (p.name) {
    add(p.name);
    const telling = screenText(p.name).trim().split(" ").filter((w) => !GENERIC.has(w));
    // Without the generic words: "Pillow Talk Lipstick" is "Pillow Talk", "Soft Pinch Liquid Blush" is "Pinch".
    add(telling.join(" "));
  }
  if (p.shade) add(p.shade);
  return terms;
}

/** A tutorial's steps, codes and shade numbers: "step 4", "4th step", "the second step", "NC30", "#123", "shade 2", "at 3:15". */
const PATTERNS: RegExp[] = [
  new RegExp(`\\bsteps?\\s*(?:#|no\\.?|number)?\\s*(?:${NUMBERS})\\b`, "i"),
  new RegExp(`\\b(?:${ORDINALS})\\s+(?:and\\s+(?:${ORDINALS})\\s+)?steps?\\b`, "i"),
  new RegExp(`\\b(?:chapter|part)\\s*(?:${NUMBERS})\\b`, "i"),
  /#\s?\d+/,
  /\b[a-z]{1,4}-?\d{1,4}(?:\.\d+)?[a-z]?\b/i,
  /\b(?:shade|colou?r|tone|no)\s*(?:#|no\.?|number)?\s*\d/i,
  /\b\d{1,2}:\d{2}\b/,
];

/** Lowercase, without accents, punctuation kept: for the patterns, which read "#", ":" and "-". */
const plain = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const BRAND_TERMS = new Set(MAKEUP_BRANDS.map((b) => screenText(b).trim()));

/**
 * Whether `text` is kept for people who unlocked the look: it names one of `terms` (the look's products, lookTerms), a
 * brand on our list, a step or a shade code. Links and handles never get this far (lib/self-promotion.ts).
 */
export function holdsBack(text: string, terms: Iterable<string>) {
  if (!text.trim()) return false;
  const words = screenText(text);
  for (const t of BRAND_TERMS) if (words.includes(` ${t} `)) return true;
  for (const t of terms) if (words.includes(` ${t} `)) return true;
  const p = plain(text);
  return PATTERNS.some((re) => re.test(p));
}

/** The words that name a look's products: the ones it lists now, and every one it listed when someone bought it. */
export async function lookTerms(lookId: string) {
  const now = await all<{ brand: string; name: string; shade: string | null }>("SELECT brand, name, shade FROM look_products WHERE look_id = ?", lookId);
  const kept = await all<{ products: string }>("SELECT products FROM look_snapshots WHERE look_id = ?", lookId);
  const terms = new Set<string>();
  for (const p of now) for (const t of productTerms(p)) terms.add(t);
  for (const k of kept) {
    try {
      for (const p of JSON.parse(k.products) as { brand?: string; name?: string; shade?: string | null }[]) {
        for (const t of productTerms({ brand: p.brand ?? null, name: p.name ?? null, shade: p.shade ?? null })) terms.add(t);
      }
    } catch {
      // A version that can't be read adds nothing: the look's own list and the brand list still apply.
    }
  }
  return terms;
}

/** Reads every Try of a look again, with its comments: after its products change. */
export async function rescreenLook(lookId: string) {
  const terms = await lookTerms(lookId);
  const tries = await all<{ id: string; note: string; note_buyers_only: number | string }>("SELECT id, note, note_buyers_only FROM tries WHERE look_id = ?", lookId);
  for (const t of tries) {
    const held = holdsBack(t.note, terms) ? 1 : 0;
    if (held !== Number(t.note_buyers_only)) await run("UPDATE tries SET note_buyers_only = ? WHERE id = ?", held, t.id);
  }
  const comments = await all<{ id: string; body: string; buyers_only: number | string }>(
    "SELECT c.id, c.body, c.buyers_only FROM try_comments c JOIN tries t ON t.id = c.try_id WHERE t.look_id = ?",
    lookId,
  );
  for (const c of comments) {
    const held = holdsBack(c.body, terms) ? 1 : 0;
    if (held !== Number(c.buyers_only)) await run("UPDATE try_comments SET buyers_only = ? WHERE id = ?", held, c.id);
  }
}
