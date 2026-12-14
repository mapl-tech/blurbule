// No self-promotion on Blurbule (the user, 2026-12-11: "the site should not allow people to self promote for example put
// links to their social media, their phone number, address, etc"). Everything people write that others read is checked
// here before it's saved: names, an artist's bio, look titles, step names, subtitles and product details. Product links
// are checked in affiliate.ts (a store's page, never a social media, messaging or booking page). Photos, videos and live
// sessions can't be read this way: the terms forbid it there too, and our team looks for it when checking videos and
// session recordings.
//
// It looks for what people use to take a learner elsewhere, and leaves ordinary makeup words alone: "Instagram brows",
// "the viral TikTok blush", "St. Tropez", "Fit Me 220", "No. 5" and "follow me as I blend" are all fine.

/**
 * What was found: a web address, an email address, a phone number, an @handle, an invitation to find or contact them
 * somewhere else (their social media, their website, "DM me"), or a street address.
 */
export type Promotion = "link" | "email" | "phone" | "handle" | "elsewhere" | "address";

/**
 * "about": a name or an artist's bio, where people describe themselves, so mentions of their social media and street
 * addresses are looked for too. "content": a look's title, steps, subtitles and products, which talk about makeup.
 */
export type PromotionField = "about" | "content";

// The endings of web addresses people use.
const TLDS = [
  "com", "net", "org", "co", "io", "me", "ly", "link", "links", "bio", "page", "site", "online", "store", "shop", "beauty",
  "app", "tv", "gg", "info", "biz", "xyz", "art", "studio", "club", "live", "social", "blog", "vip", "pro", "world",
  "life", "style", "makeup", "salon", "spa", "fashion", "website", "web", "email", "mobi", "uk", "us", "ca", "au", "nz",
  "ie", "in", "ng", "gh", "ke", "za", "jm", "tt", "fr", "de", "es", "it", "nl", "be", "ch", "br", "mx", "ar", "cl", "ae",
  "sa", "sg", "ph", "my", "pk", "cn", "hk", "tw", "jp", "kr", "ru", "eu", "ai", "cc", "ws", "gl", "gd", "to", "ee",
];
// Endings that are everyday words too: "Done.It looks great", a sentence missing its space, isn't a web address.
const WORDLIKE = new Set(["it", "in", "me", "my", "us", "to", "be", "es", "de", "sa", "ar", "co", "ca", "art", "studio", "live", "social", "blog", "pro", "world", "life", "style", "page", "site", "web", "email", "links", "link", "shop", "store", "beauty", "makeup", "salon", "spa", "fashion", "online", "club", "info", "app"]);
const LABEL = String.raw`[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?`;
const DOMAIN = new RegExp(String.raw`(?<![\w@.-])${LABEL}(?:\.${LABEL})*\.(${TLDS.join("|")})(?![a-z0-9-])`, "gi");
const SCHEME = /\bhttps?:\/\/\S|\bwww\.\S/i;
// "glambymia dot com", "glambymia (dot) com", "glambymia . com"
const SPELLED_DOT = /\b[a-z0-9-]{2,}\s*(?:\(dot\)|\[dot\]|\bdot\b)\s*(?:com|net|org|co|io|me|shop|store|uk)\b|\b[a-z0-9-]{2,}\s+\.\s*(?:com|net|org)\b/i;

const EMAIL =
  /[a-z0-9._%+-]+\s*(?:@|\(at\)|\[at\])\s*[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}|(?:\bat|@|\(at\)|\[at\])\s*(?:g-?mail|yahoo|hotmail|outlook|icloud|aol|proton(?:mail)?|gmx|yandex|zoho)\b/i;
// An @ with a name straight after it: "@miaglam" ("@ the studio", with a space, is just "at").
const HANDLE = /(?:^|[^\w@.])@[a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?(?![\w@])/i;
// Digits with the spaces, dots, dashes, slashes and brackets phone numbers are written with.
const PHONE_LIKE = /\+?\(?\d[\d\s().\-‐-—/]{5,24}\d/g;

const PLATFORMS = String.raw`instagram|insta|ig|tik\s?tok|youtube|yt|facebook|fb|snapchat|snap|twitter|x\.com|threads|pinterest|whats\s?app|telegram|wechat|weixin|kakao(?:talk)?|line\s+id|discord|twitch|only\s?fans|patreon|linktree|linkedin|vsco|tumblr|reddit|douyin|xiaohongshu|rednote|weibo|bilibili|cash\s?app|venmo|zelle|paypal`;
// Asking people to find them, or get in touch, somewhere else. Not "follow me as I blend", "join me on this look" or
// "book me for a live session": those happen here.
const ELSEWHERE = new RegExp(
  [
    String.raw`\b(?:dm|pm|inbox|message|text|e-?mail|whats\s?app|contact|reach|ring)\s+(?:me|us)\b`,
    String.raw`\bhit\s+(?:me|us)\s+up\b`,
    String.raw`\bcall\s+(?:me|us)\s+(?:on|at|anytime|any\s+time|directly|via|now|today|to\s+book)\b`,
    String.raw`\b(?:follow|find|add)\s+(?:me|us)\s+(?:on|at|over\s+(?:on|at)|@)(?!\s+(?:blurbule|here|this|my\s+(?:blurbule|live)|a\s+live|live))`,
    String.raw`\bfollow\s+(?:me|us)\s+for\s+more\b`,
    String.raw`\blink\s+in\s+(?:my\s+)?bio\b`,
    String.raw`\bmy\s+(?:socials?|social\s+media|handles?|channel|website|web\s?site|site|shop|online\s+store|blog|podcast|links?|e-?mail|address|contact\s+details|${PLATFORMS})\b`,
    String.raw`\b(?:book|pay|contact|message|hire)\s+(?:me|us)\s+(?:directly|privately|off\s+(?:the\s+)?(?:app|site|blurbule))\b`,
    String.raw`\boutside\s+(?:of\s+)?blurbule\b`,
    String.raw`\bsubscribe\s+to\s+(?:my|me|our)\b`,
  ].join("|"),
  "i",
);
// In a name or a bio: their social media by name, with "on" or "at" before it or a colon after it ("on Instagram",
// "IG: mia"). "Instagram brows" is a look, and fine.
const SOCIAL_ABOUT = new RegExp(
  String.raw`\b(?:on|at|via|check\s+out\s+my)\s+(?:${PLATFORMS})\b|\b(?:${PLATFORMS})\s*(?::|-\s|\bhandle\b|\baccount\b|\bpage\b|\bid\b|\bchannel\b)`,
  "i",
);
// A number, a street's name and what it is ("221B Baker Street", "12 Main St"), but not "1 St Tropez", which has no
// name between, nor "2 years on the road".
const NOT_A_STREET_NAME = String.raw`(?!(?:years?|months?|weeks?|days?|hours?|on|in|at|the|of|a|an|my|our|your|and|for|to|with)\b)`;
const ADDRESS = new RegExp(
  [
    String.raw`\b\d{1,5}[a-z]?\s+(?:${NOT_A_STREET_NAME}[a-z][a-z.'-]*\s+){1,3}(?:street|st|road|rd|avenue|ave|boulevard|blvd|lane|ln|terrace|crescent|highway|hwy|parkway|pkwy)\b\.?(?!\s*(?:tropez|ives|lucia|kitts|barths)\b)`,
    String.raw`\b(?:p\.?\s?o\.?\s+box|post\s+office\s+box)\s*\d+`,
    String.raw`\b(?:suite|apt|apartment)\s*#?\s*\d+[a-z]?\b`,
  ].join("|"),
  "i",
);
// Postcodes: a UK one ("SW1A 1AA"), or a US state and ZIP code ("NY 10001").
const POSTCODE =
  /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b|\b(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\s+\d{5}(?:-\d{4})?\b/;

function hasWebAddress(text: string) {
  if (SCHEME.test(text) || SPELLED_DOT.test(text)) return true;
  for (const m of text.matchAll(DOMAIN)) {
    if (WORDLIKE.has(m[1].toLowerCase()) && /^[A-Z][a-z]/.test(m[1])) continue;
    return true;
  }
  return false;
}

function hasPhone(text: string) {
  for (const m of text.matchAll(PHONE_LIKE)) {
    const groups = m[0].split(/\D+/).filter(Boolean);
    const digits = groups.join("");
    if (digits.length < 7 || digits.length > 15) continue;
    // Counting ("1 2 3 4 5 6 7"), a date ("2026-12-11", "11/12/2026") or years ("2015 - 2026") isn't a phone number.
    if (groups.filter((g) => g.length === 1).length > 2) continue;
    const written = m[0].trim();
    if (/^\d{4}([-/.])\d{1,2}\1\d{1,2}$/.test(written) || /^\d{1,2}([-/.])\d{1,2}\1\d{2,4}$/.test(written)) continue;
    if (groups.length === 2 && groups.every((g) => /^(?:19|20)\d\d$/.test(g))) continue;
    return true;
  }
  return false;
}

/** The first kind of self-promotion in `text`, or null when there's none. */
export function findSelfPromotion(text: string, field: PromotionField): Promotion | null {
  // Full-width and other look-alike letters count as the plain ones ("ＩＧ"), and invisible characters are ignored.
  const t = text.normalize("NFKC").replace(/[­​-‏⁠﻿]/g, "");
  if (EMAIL.test(t)) return "email";
  if (hasWebAddress(t)) return "link";
  if (HANDLE.test(t)) return "handle";
  if (hasPhone(t)) return "phone";
  if (ELSEWHERE.test(t)) return "elsewhere";
  if (field === "about") {
    if (SOCIAL_ABOUT.test(t)) return "elsewhere";
    if (ADDRESS.test(t) || POSTCODE.test(t)) return "address";
  }
  return null;
}

const WHY: Record<Promotion, string> = {
  link: "Take out the web address: links to websites and social media can’t be shared on Blurbule.",
  email: "Take out the email address: contact details can’t be shared on Blurbule.",
  phone: "Take out the phone number: contact details can’t be shared on Blurbule.",
  handle: "Take out the @handle: social media accounts can’t be shared on Blurbule.",
  elsewhere: "Take out the invitation to find or contact you somewhere else: everything happens here on Blurbule.",
  address: "Take out the address: contact details can’t be shared on Blurbule.",
};

/** Why `text` can't be saved, in the words a form shows, or null when it's fine. */
export function selfPromotionError(text: string | null | undefined, field: PromotionField): string | null {
  const found = text ? findSelfPromotion(text, field) : null;
  return found ? WHY[found] : null;
}

/** For a form's text field: `.refine(...withoutPromotion("about"))` refuses self-promotion, saying what to take out. */
export function withoutPromotion(field: PromotionField) {
  return [
    (text: string) => !findSelfPromotion(text, field),
    { error: (issue: { input?: unknown }) => selfPromotionError(String(issue.input ?? ""), field) ?? WHY.elsewhere },
  ] as const;
}

/** The same for one of many things saved at once, saying which: "In the step “…”, take out the @handle: …". */
export function selfPromotionAt(where: string, text: string, field: PromotionField): string | null {
  const why = selfPromotionError(text, field);
  return why ? `In ${where}, ${why.charAt(0).toLowerCase()}${why.slice(1)}` : null;
}
