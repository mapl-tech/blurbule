// Demo data for local development: `npm run seed` (delete data/makemeup.db first to start fresh). Then copy it into the
// database with `npm run copy-sqlite -- data/makemeup.db` (README.md, "Run it").
// Everyone here is fictional. Each face is an AI-generated photo of a person who doesn't exist, and each look's
// photo is that same face with the look's makeup rendered onto it, so before and after match exactly.
// Where the photos came from: scripts/seed-assets/README.md.
import { DatabaseSync } from "node:sqlite";
import { DateTime } from "luxon";
import { copyFileSync, mkdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { randomUUID, randomBytes, scryptSync } from "node:crypto";
import { SCHEMA } from "../src/lib/schema.ts";
import { tutorialFees } from "../src/lib/money.ts";

const root = join(import.meta.dirname, "..");
mkdirSync(join(root, "data"), { recursive: true });
const db = new DatabaseSync(join(root, "data", "makemeup.db"));
db.exec(SCHEMA);

if (db.prepare("SELECT COUNT(*) AS n FROM users").get()!.n) {
  console.log("data/makemeup.db already has data. Delete it to seed again.");
  process.exit(0);
}

const PASSWORD = "makeup123";
const hash = (pw: string) => {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(pw, salt, 64).toString("hex")}`;
};
const run = (sql: string, ...p: (string | number | null)[]) => db.prepare(sql).run(...p);

const ASSETS = join(import.meta.dirname, "seed-assets");

/** Stores a demo photo the way an upload is stored: a JPEG under storage/, recorded in files. */
function savePhoto(ownerId: string, kind: "bare_photo" | "look_photo", file: string) {
  const id = randomUUID();
  const rel = join(ownerId, kind, `${id}.jpg`);
  const abs = join(root, "storage", rel);
  mkdirSync(dirname(abs), { recursive: true });
  copyFileSync(join(ASSETS, file), abs);
  run("INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, ?, ?, 'image/jpeg', ?)", id, ownerId, kind, rel, statSync(abs).size);
  return id;
}

function user(name: string, email: string, role: string, timezone: string, first?: string) {
  const id = randomUUID();
  // The first name is all other people see (src/lib/names.ts). A first name of two words ("Mei Lin") is passed in.
  const firstName = first ?? name.trim().split(/\s+/)[0];
  const lastName = name.trim().slice(firstName.length).trim();
  const now = new Date().toISOString();
  run(
    // Demo accounts count as confirmed, so they can pay without following an email link. Each is on one side: artists
    // teach, everyone else (the admin too) learns.
    `INSERT INTO users (id, email, password_hash, name, first_name, last_name, display_name, role, timezone, email_verified_at, learner_since, artist_since)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, email, hash(PASSWORD), name, firstName, lastName, firstName, role, timezone, now,
    role === "expert" ? null : now, role === "expert" ? now : null,
  );
  return id;
}

type Features = {
  faceShape: string; eyeShape: string; lidType: string; eyeTilt: string; eyeSpacing: string;
  noseWidth: string; lipFullness: string; lipBalance: string; browArch: string;
};

/**
 * The face scan with its bare front photo (`<photo>-bare.jpg`). The demo has front photos only. An artist's is their
 * artist side's and anyone else's their learner one: private either way, used only for matching.
 */
function faceProfile(userId: string, depth: number, undertone: string, features: Features, photo: string, skinType: string | null = null) {
  const front = savePhoto(userId, "bare_photo", `${photo}-bare.jpg`);
  const now = new Date().toISOString();
  run(
    `INSERT INTO face_profiles (user_id, side, skin_depth, undertone, skin_type, features, detected, measurements, photo_front, photo_left, photo_right, consent_at, updated_at)
     VALUES (?, (SELECT CASE WHEN role = 'expert' THEN 'artist' ELSE 'learner' END FROM users WHERE id = ?), ?, ?, ?, ?, '{}', NULL, ?, NULL, NULL, ?, ?)`,
    userId, userId, depth, undertone, skinType, JSON.stringify(features), front, now, now,
  );
}

/** The demo artists' skin types, in the order they're listed: every type appears, so ties and skin notes show. */
const DEMO_SKIN_TYPES = ["combination", "oily", "dry", "normal", "combination", "oily", "dry", "normal"];

// ---------- Looks ----------

/** Blend two #rrggbb colours: t=0 gives a, t=1 gives b. */
function mix(a: string, b: string, t: number) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

/** The colours a look's photo shows: the main lid shade, the blush and the lipstick. */
type LookColours = { shadow: string; blush: string; lips: string };

/** The swatch colour shown beside each product, taken from the shades the artist actually wears in the look. */
function swatchFor(category: string, m: LookColours, skin: string): string | null {
  switch (category) {
    case "Foundation": return skin;
    case "Concealer": return mix(skin, "#fff4e8", 0.12);
    case "Eyeshadow": return m.shadow;
    case "Blush": return m.blush;
    case "Eyeliner": return "#1d1517";
    case "Lip liner": return mix(m.lips, "#000000", 0.18);
    case "Lipstick": return m.lips;
    default: return null; // primer, translucent powder: no colour to show
  }
}

/** A chapter of a demo tutorial: what the step is, how long it takes in the video, and the products used in it. */
type Chapter = { title: string; minutes: number; products: Product[] };
type LookDef = { title: string; summary: string; tags: string[]; difficulty: string; price: number; photo: string; makeup: LookColours; chapters: Chapter[] };

/**
 * A published look. `skin` is the skin colour in the artist's photo, shown as the foundation swatch. The demo looks
 * have no video files; their length is what their chapters add up to, so the chapters still read as a tutorial.
 */
function addLook(expertId: string, skin: string, bare: string, def: LookDef, daysAgo: number, verified: boolean) {
  const id = randomUUID();
  // The before is a copy of the artist's bare photo, the one the look's photo was painted on, so the pair lines up
  // exactly. Their face profile keeps its own copy, which nobody else sees.
  const before = savePhoto(expertId, "look_photo", bare);
  const front = savePhoto(expertId, "look_photo", `${def.photo}.jpg`);
  const published = new Date(Date.now() - daysAgo * 86400000).toISOString();
  const seconds = def.chapters.reduce((n, c) => n + c.minutes * 60, 0);
  run(
    `INSERT INTO looks (id, expert_id, title, summary, style_tags, difficulty, price_cents, photo_before, photo_front, photo_left, photo_right, video_seconds, status, created_at, published_at, review_status, reviewed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 'published', ?, ?, ?, ?)`,
    id, expertId, def.title, def.summary, JSON.stringify(def.tags), def.difficulty, def.price * 100, before, front, seconds, published, published,
    verified ? "verified" : "waiting", verified ? published : null,
  );
  let start = 0;
  for (const c of def.chapters) {
    const chapterId = randomUUID();
    run("INSERT INTO look_chapters (id, look_id, start_sec, title) VALUES (?, ?, ?, ?)", chapterId, id, start, c.title);
    start += c.minutes * 60;
    for (const [category, brand, name, shade, url] of c.products) {
      run(
        `INSERT INTO look_products (id, look_id, chapter_id, category, brand, name, shade, shade_hex, submitted_url, verify_status, verify_detail)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'Not checked yet. Learners won''t see this link until it''s verified.')`,
        randomUUID(), id, chapterId, category, brand, name, shade, swatchFor(category, def.makeup, skin), url,
      );
    }
  }
}

type Product = [category: string, brand: string, name: string, shade: string, url: string];

/** Charlotte Tilbury gives each lipstick shade its own page. */
const LIPSTICK_PAGES: Record<string, string> = {
  "Red Carpet Red": "https://www.charlottetilbury.com/us/product/matte-revolution-red-carpet-red-2",
  "Walk of No Shame": "https://www.charlottetilbury.com/us/product/matte-revolution-walk-of-no-shame",
  "Super Model": "https://www.charlottetilbury.com/us/product/matte-revolution-lipstick-super-model",
  "Super Fabulous": "https://www.charlottetilbury.com/us/product/matte-revolution-lipstick-super-fabulous",
};

/** The products a demo artist uses, by category, in the shades of one look. */
const CATALOG = (shades: LookShades): Record<string, Product> => ({
  Primer: ["Primer", "Milk Makeup", "Hydro Grip Primer", "", "https://www.sephora.com/product/hydro-grip-primer-P452643"],
  Foundation: ["Foundation", "Fenty Beauty", "Pro Filt'r Fluid Flex Natural Matte Longwear Foundation", shades.foundation, `https://fentybeauty.com/products/pro-filtr-fluid-flex-natural-matte-longwear-foundation-${shades.foundation.toLowerCase()}`],
  Concealer: ["Concealer", "NARS", "Radiant Creamy Concealer", shades.concealer, "https://www.narscosmetics.com/USA/radiant-creamy-concealer/999NACRCC0001.html"],
  Powder: ["Powder", "Laura Mercier", "Translucent Loose Setting Powder", "Translucent", "https://www.sephora.com/product/translucent-loose-setting-powder-P109908"],
  Eyeshadow: ["Eyeshadow", "Huda Beauty", "Naughty Nude Eyeshadow Palette", "", "https://www.sephora.com/product/huda-beauty-naughty-nude-eyeshadow-palette-P471156"],
  Eyeliner: ["Eyeliner", "Stila", "Stay All Day Waterproof Liquid Eye Liner", "Intense Black", "https://www.sephora.com/product/stay-all-day-waterproof-liquid-eye-liner-P253818"],
  Blush: ["Blush", "Rare Beauty", "Soft Pinch Liquid Blush", shades.blush, "https://www.rarebeauty.com/products/soft-pinch-liquid-blush"],
  "Lip liner": ["Lip liner", "MAC", "Lip Pencil", shades.lipShade, "https://www.maccosmetics.com/products/lip-pencil"],
  Lipstick: ["Lipstick", "Charlotte Tilbury", "Matte Revolution Lipstick", shades.lip, LIPSTICK_PAGES[shades.lip]],
});

type LookShades = { foundation: string; concealer: string; blush: string; lip: string; lipShade: string };
/** A demo tutorial's chapters: the step, its minutes in the video, and the catalogue products used in it. */
type Plan = [title: string, minutes: number, uses: string[]][];

type ExpertDef = {
  /** Photo file prefix in seed-assets, and the skin colour measured in that photo. */
  photo: string; skin: string;
  name: string; email: string; tz: string; undertone: string; features: Features;
  /** What learners see, when it isn't simply the first word of the name. */
  firstName?: string;
  /** Skin depth step, 1 (Fair) to 9 (Deep): SKIN_DEPTHS in src/lib/face.ts. */
  depth: number;
  bio: string; years: number; specialties: string[]; verified: boolean; live?: { minutes: number; price: number };
  looks: { title: string; summary: string; tags: string[]; difficulty: string; price: number; photo: string; makeup: LookColours; shades: LookShades; plan: Plan }[];
};

const EXPERTS: ExpertDef[] = [
  {
    photo: "amara", skin: "#bb744e",
    name: "Amara Okafor", email: "amara@makemeup.test", tz: "Africa/Lagos", depth: 9, undertone: "warm",
    features: { faceShape: "oval", eyeShape: "almond", lidType: "hooded", eyeTilt: "straight", eyeSpacing: "average", noseWidth: "wide", lipFullness: "full", lipBalance: "balanced", browArch: "soft arch" },
    bio: "Bridal and soft-glam artist with hooded eyes myself, so every technique I teach is built for lids that hide the crease. Twelve years in Lagos and London.",
    years: 12, specialties: ["soft glam", "bridal"], verified: true, live: { minutes: 45, price: 45 },
    looks: [
      { title: "Soft glam for hooded eyes", summary: "A warm bronze eye placed with eyes open so it never disappears, plus a satin base for deep skin.", tags: ["soft glam"], difficulty: "intermediate", price: 24,
        photo: "amara-soft-glam-hooded",
        makeup: { shadow: "#8a4b2a", blush: "#b0412e", lips: "#7a2e24" },
        shades: { foundation: "586W", concealer: "Cacao", blush: "Grace", lip: "Super Fabulous", lipShade: "Chestnut" }, plan: [
          ["Hydrate and grip", 4, ["Primer"]],
          ["Thin base, built only where needed", 6, ["Foundation"]],
          ["Brighten, then set immediately", 5, ["Concealer", "Powder"]],
          ["Place the crease with eyes open", 10, ["Eyeshadow"]],
          ["Lift with blush", 3, ["Blush"]],
          ["Line, fill, blot", 4, ["Lip liner", "Lipstick"]],
        ] },
      { title: "Bridal glow, all day", summary: "Long-wear bridal base and lifted eye that survives tears, heat and photos.", tags: ["bridal", "soft glam"], difficulty: "advanced", price: 38,
        photo: "amara-bridal-glow",
        makeup: { shadow: "#6e3b2a", blush: "#9e3b2c", lips: "#8b3a32" },
        shades: { foundation: "586W", concealer: "Amande", blush: "Grace", lip: "Walk of No Shame", lipShade: "Chestnut" }, plan: [
          ["Prep for long wear", 5, ["Primer"]],
          ["A base that lasts", 8, ["Foundation"]],
          ["Conceal and lock it in", 6, ["Concealer", "Powder"]],
          ["A lifted eye that survives tears", 12, ["Eyeshadow"]],
          ["Glow on the high points", 4, ["Blush"]],
          ["A lip that lasts the day", 5, ["Lip liner", "Lipstick"]],
        ] },
    ],
  },
  {
    photo: "meilin", skin: "#dbb4a0",
    name: "Mei Lin Chen", firstName: "Mei Lin", email: "meilin@makemeup.test", tz: "Asia/Singapore", depth: 3, undertone: "neutral",
    features: { faceShape: "round", eyeShape: "almond", lidType: "monolid", eyeTilt: "upturned", eyeSpacing: "average", noseWidth: "medium", lipFullness: "medium", lipBalance: "balanced", browArch: "straight" },
    bio: "Monolid specialist. I teach gradient eyes and graphic liner that actually show when your eyes are open.",
    years: 8, specialties: ["natural"], verified: false, live: { minutes: 30, price: 30 },
    looks: [
      { title: "Gradient monolid in 15 minutes", summary: "A soft gradient from lash line up, so the colour shows with eyes open.", tags: ["everyday"], difficulty: "beginner", price: 15,
        photo: "meilin-gradient-monolid",
        makeup: { shadow: "#a8646c", blush: "#e28a8a", lips: "#c4566a" },
        shades: { foundation: "216N", concealer: "Vanilla", blush: "Hope", lip: "Super Model", lipShade: "Soar" }, plan: [
          ["Quick prep", 2, ["Primer"]],
          ["A sheer base", 3, ["Foundation"]],
          ["Spot-conceal and set", 2, ["Concealer", "Powder"]],
          ["The gradient, from the lash line up", 5, ["Eyeshadow"]],
          ["Blush and lip", 3, ["Blush", "Lip liner", "Lipstick"]],
        ] },
    ],
  },
  {
    photo: "priya", skin: "#dca983",
    name: "Priya Raman", email: "priya@makemeup.test", tz: "Europe/London", depth: 6, undertone: "olive",
    features: { faceShape: "oval", eyeShape: "almond", lidType: "deep-set", eyeTilt: "straight", eyeSpacing: "average", noseWidth: "medium", lipFullness: "full", lipBalance: "fuller bottom lip", browArch: "high arch" },
    bio: "South Asian bridal and festive looks. Olive undertones are my thing: no more foundations that turn grey or orange.",
    years: 10, specialties: ["bridal", "full glam"], verified: true, live: { minutes: 60, price: 70 },
    looks: [
      { title: "Festive full glam for olive skin", summary: "Gold-cut crease adapted for deep-set eyes, with an olive-correct base.", tags: ["full glam", "evening"], difficulty: "advanced", price: 32,
        photo: "priya-festive-full-glam",
        makeup: { shadow: "#b98c4e", blush: "#b5584a", lips: "#8e2a3a" },
        shades: { foundation: "346N", concealer: "Caramel", blush: "Encourage", lip: "Walk of No Shame", lipShade: "Spice" }, plan: [
          ["Prime and grip", 4, ["Primer"]],
          ["An olive-correct base", 8, ["Foundation"]],
          ["Conceal and bake", 7, ["Concealer", "Powder"]],
          ["Cut the gold crease for deep-set eyes", 16, ["Eyeshadow"]],
          ["Sculpt with blush", 4, ["Blush"]],
          ["A deep spice lip", 6, ["Lip liner", "Lipstick"]],
        ] },
    ],
  },
  {
    photo: "sofia", skin: "#eeb38a",
    name: "Sofia Herrera", email: "sofia@makemeup.test", tz: "America/Mexico_City", depth: 5, undertone: "warm",
    features: { faceShape: "heart", eyeShape: "round", lidType: "visible crease", eyeTilt: "straight", eyeSpacing: "wide-set", noseWidth: "narrow", lipFullness: "medium", lipBalance: "fuller top lip", browArch: "soft arch" },
    bio: "Everyday, ten-minute makeup that looks like your skin, only better. Lots of tips for wide-set eyes.",
    years: 6, specialties: ["everyday", "no-makeup makeup", "natural"], verified: false,
    looks: [
      { title: "Ten-minute no-makeup makeup", summary: "Skin-first and fresh: tinted base, a brushed-up brow and a lip stain.", tags: ["no-makeup makeup", "everyday"], difficulty: "beginner", price: 12,
        photo: "sofia-no-makeup-makeup",
        makeup: { shadow: "#a8745a", blush: "#d97a6a", lips: "#c0605a" },
        shades: { foundation: "356W", concealer: "Custard", blush: "Joy", lip: "Super Model", lipShade: "Whirl" }, plan: [
          ["Prep and a sheer tint", 3, ["Primer", "Foundation"]],
          ["Conceal only where needed", 2, ["Concealer", "Powder"]],
          ["Brushed-up brows", 1, []],
          ["A wash of colour on the lids", 1, ["Eyeshadow"]],
          ["Cream blush", 1, ["Blush"]],
          ["A blotted lip stain", 2, ["Lip liner", "Lipstick"]],
        ] },
    ],
  },
  {
    photo: "nia", skin: "#e29963",
    name: "Nia Johnson", email: "nia@makemeup.test", tz: "America/New_York", depth: 7, undertone: "warm",
    features: { faceShape: "round", eyeShape: "almond", lidType: "hooded", eyeTilt: "downturned", eyeSpacing: "average", noseWidth: "wide", lipFullness: "full", lipBalance: "balanced", browArch: "soft arch" },
    bio: "Hooded, downturned eyes and a round face: I lift everything. Bold lips and soft glam for real life.",
    years: 9, specialties: ["everyday", "soft glam", "bold lip"], verified: false, live: { minutes: 45, price: 40 },
    looks: [
      { title: "Lifted eye for downturned, hooded lids", summary: "A floating wing and lifted outer shadow that counteract a downturned tilt.", tags: ["soft glam"], difficulty: "intermediate", price: 20,
        photo: "nia-lifted-eye-downturned",
        makeup: { shadow: "#6a3a2a", blush: "#a8402e", lips: "#6e2a22" },
        shades: { foundation: "416W", concealer: "Truffle", blush: "Grace", lip: "Super Fabulous", lipShade: "Chestnut" }, plan: [
          ["Hydrate and grip", 3, ["Primer"]],
          ["A thin base", 5, ["Foundation"]],
          ["Lift the under-eye", 4, ["Concealer", "Powder"]],
          ["Lift the outer shadow", 8, ["Eyeshadow"]],
          ["Draw the floating wing", 6, ["Eyeliner"]],
          ["Blush and lip", 4, ["Blush", "Lip liner", "Lipstick"]],
        ] },
      { title: "Statement red, no bleeding", summary: "A true red for warm deep skin, lined and layered to last through dinner.", tags: ["bold lip", "evening"], difficulty: "beginner", price: 10,
        photo: "nia-statement-red",
        makeup: { shadow: "#7a4a36", blush: "#a8402e", lips: "#9e1b22" },
        shades: { foundation: "416W", concealer: "Truffle", blush: "Grace", lip: "Red Carpet Red", lipShade: "Cherry" }, plan: [
          ["Prep the skin", 3, ["Primer"]],
          ["An even base", 5, ["Foundation"]],
          ["Clean edges around the mouth", 3, ["Concealer", "Powder"]],
          ["Soft definition on the eyes", 3, ["Eyeshadow"]],
          ["A touch of blush", 1, ["Blush"]],
          ["Line, fill and layer the red", 5, ["Lip liner", "Lipstick"]],
        ] },
    ],
  },
  {
    photo: "hana", skin: "#cea197",
    name: "Hana Sato", email: "hana@makemeup.test", tz: "Asia/Tokyo", depth: 2, undertone: "cool",
    features: { faceShape: "oblong", eyeShape: "narrow", lidType: "monolid", eyeTilt: "straight", eyeSpacing: "average", noseWidth: "narrow", lipFullness: "thin", lipBalance: "balanced", browArch: "straight" },
    bio: "Editorial and graphic looks for monolids and fair, cool skin. I love colour.",
    years: 7, specialties: ["editorial"], verified: false,
    looks: [
      { title: "Graphic floating liner", summary: "A clean graphic line placed above the fold so it shows with eyes open.", tags: ["editorial"], difficulty: "advanced", price: 18,
        photo: "hana-graphic-floating-liner",
        makeup: { shadow: "#9aa7c9", blush: "#e7a0b0", lips: "#c25a78" },
        shades: { foundation: "156C", concealer: "Chantilly", blush: "Hope", lip: "Super Model", lipShade: "Soar" }, plan: [
          ["Prime the lids and skin", 3, ["Primer"]],
          ["A light base", 5, ["Foundation"]],
          ["Conceal and set", 4, ["Concealer", "Powder"]],
          ["Wash the lid", 3, ["Eyeshadow"]],
          ["Map the floating line, eyes open", 9, ["Eyeliner"]],
          ["Blush and a soft lip", 4, ["Blush", "Lip liner", "Lipstick"]],
        ] },
    ],
  },
  {
    photo: "zainab", skin: "#b3745a",
    name: "Zainab Bello", email: "zainab@makemeup.test", tz: "America/Jamaica", depth: 9, undertone: "neutral",
    features: { faceShape: "square", eyeShape: "almond", lidType: "visible crease", eyeTilt: "upturned", eyeSpacing: "average", noseWidth: "wide", lipFullness: "full", lipBalance: "fuller bottom lip", browArch: "high arch" },
    bio: "Full glam and smokey eyes for the deepest skin tones. Colour that shows up and a base that never looks ashy.",
    years: 11, specialties: ["full glam", "smokey eye", "evening"], verified: true, live: { minutes: 60, price: 60 },
    looks: [
      { title: "Smokey eye for deep skin", summary: "A rich espresso smoke with a pop of gold, and a base with zero grey cast.", tags: ["smokey eye", "full glam", "evening"], difficulty: "intermediate", price: 26,
        photo: "zainab-smokey-eye-deep-skin",
        makeup: { shadow: "#2a1510", blush: "#8e2c2c", lips: "#5a1e1e" },
        shades: { foundation: "596N", concealer: "Café", blush: "Grace", lip: "Walk of No Shame", lipShade: "Nightmoth" }, plan: [
          ["Prime and grip", 4, ["Primer"]],
          ["A base with no grey cast", 7, ["Foundation"]],
          ["Conceal and set", 5, ["Concealer", "Powder"]],
          ["Build the espresso smoke", 14, ["Eyeshadow"]],
          ["A pop of gold on the lid", 3, []],
          ["Blush and a deep lip", 5, ["Blush", "Lip liner", "Lipstick"]],
        ] },
    ],
  },
  {
    photo: "grace", skin: "#da8d66",
    name: "Grace Mensah", email: "grace@makemeup.test", tz: "Europe/London", depth: 8, undertone: "neutral",
    features: { faceShape: "diamond", eyeShape: "round", lidType: "hooded", eyeTilt: "straight", eyeSpacing: "wide-set", noseWidth: "medium", lipFullness: "full", lipBalance: "balanced", browArch: "soft arch" },
    bio: "Makeup for mature skin: textures that don't settle into lines, and brightness without glitter.",
    years: 20, specialties: ["mature skin", "natural", "everyday"], verified: false, live: { minutes: 30, price: 35 },
    looks: [
      { title: "Fresh and bright for mature skin", summary: "Light-reflecting base, a cream blush, and soft definition for hooded lids.", tags: ["mature skin", "natural"], difficulty: "beginner", price: 16,
        photo: "grace-fresh-mature-skin",
        makeup: { shadow: "#7a5a4a", blush: "#b8605a", lips: "#9a4a46" },
        shades: { foundation: "556N", concealer: "Walnut", blush: "Encourage", lip: "Super Model", lipShade: "Chestnut" }, plan: [
          ["Hydrate first", 4, ["Primer"]],
          ["A light-reflecting base", 6, ["Foundation"]],
          ["Brighten without settling into lines", 4, ["Concealer", "Powder"]],
          ["Soft definition for hooded lids", 6, ["Eyeshadow"]],
          ["Cream blush, placed high", 2, ["Blush"]],
          ["Line and fill the lip", 3, ["Lip liner", "Lipstick"]],
        ] },
    ],
  },
];

// ---------- Create ----------

user("Blurbule Admin", "admin@makemeup.test", "admin", "UTC");

const ada = user("Ada Eze", "ada@makemeup.test", "learner", "America/New_York");
faceProfile(ada, 7, "warm", { faceShape: "oval", eyeShape: "almond", lidType: "hooded", eyeTilt: "straight", eyeSpacing: "average", noseWidth: "wide", lipFullness: "full", lipBalance: "balanced", browArch: "soft arch" }, "ada");

EXPERTS.forEach((e, idx) => {
  const id = user(e.name, e.email, "expert", e.tz, e.firstName);
  run(
    `INSERT INTO expert_profiles (user_id, bio, years_experience, specialties, verified, verified_at, live_enabled, live_minutes, live_price_cents, recording_consent_at, payout_country, payout_status, stripe_account_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'US', 'connected', ?)`,
    id, e.bio, e.years, JSON.stringify(e.specialties), e.verified ? 1 : 0, e.verified ? new Date().toISOString() : null,
    e.live ? 1 : 0, e.live?.minutes ?? null, e.live ? e.live.price * 100 : null, e.live ? new Date().toISOString() : null, `acct_test_${id.slice(0, 8)}`,
  );
  faceProfile(id, e.depth, e.undertone, e.features, e.photo, DEMO_SKIN_TYPES[idx % DEMO_SKIN_TYPES.length]);
  // `verified` now means our team has checked this artist's demo videos: each look carries it.
  e.looks.forEach((l, i) =>
    addLook(id, e.skin, `${e.photo}-bare.jpg`, { ...l, chapters: l.plan.map(([title, minutes, uses]) => ({ title, minutes, products: uses.map((c) => CATALOG(l.shades)[c]) })) }, idx * 3 + i, e.verified),
  );
  if (e.live) {
    // The next four weeks, date by date in the artist's time zone: weekdays 9 to 5, Saturdays 10 to 2.
    const today = DateTime.now().setZone(e.tz).startOf("day");
    for (let i = 0; i < 28; i++) {
      const day = today.plus({ days: i });
      const block = day.weekday <= 5 ? [9 * 60, 17 * 60] : day.weekday === 6 ? [10 * 60, 14 * 60] : null;
      if (block) run("INSERT INTO available_hours (id, expert_id, date, start_min, end_min) VALUES (?, ?, ?, ?, ?)", randomUUID(), id, day.toISODate(), block[0], block[1]);
    }
  }
});

// Ada has already unlocked one tutorial (two days ago, through the test checkout), so her library and the
// "in your library" states have something to show. Same rows the real checkout writes: payment, purchase, earning.
{
  const look = db.prepare("SELECT id, expert_id, price_cents FROM looks WHERE title = ?").get("Statement red, no bleeding") as
    { id: string; expert_id: string; price_cents: number };
  const f = tutorialFees(look.price_cents);
  const paymentId = randomUUID();
  const paidAt = new Date(Date.now() - 2 * 86400000).toISOString();
  run(
    `INSERT INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents, total_cents,
       expert_net_cents, platform_cents, status, provider, created_at, paid_at)
     VALUES (?, ?, ?, 'video', ?, ?, ?, ?, ?, ?, ?, 'paid', 'test', ?, ?)`,
    paymentId, ada, look.expert_id, look.id, f.priceCents, f.userFeeCents, f.expertFeeCents, f.totalCents, f.expertNetCents, f.platformCents, paidAt, paidAt,
  );
  run("INSERT INTO purchases (user_id, look_id, payment_id, last_viewed_at, created_at) VALUES (?, ?, ?, ?, ?)", ada, look.id, paymentId, paidAt, paidAt);
  run(
    "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at, created_at) VALUES (?, ?, ?, 'earning', ?, 'Tutorial video sale', ?, ?)",
    randomUUID(), look.expert_id, paymentId, f.expertNetCents, paidAt, paidAt,
  );
}

console.log(`Seeded ${EXPERTS.length} artists, 1 learner and 1 admin.

  Learner  ada@makemeup.test     / ${PASSWORD}
  Artist   nia@makemeup.test     / ${PASSWORD}   (any artist email above works)
  Admin    admin@makemeup.test   / ${PASSWORD}
`);
