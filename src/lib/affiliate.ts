import "server-only";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { all, one, run, nowIso } from "./db";
import { SITE_URL } from "./site-url";

// ---------------------------------------------------------------------------------------------
// Product links. Rules set by the business:
//   1. Any online store is accepted, as long as the link is real: a link is "verified" only if the page exists AND
//      it matches the item's brand and name (any store since 2026-12-11, the user's rule), and the artist's own store
//      too (the user, 2026-12-17). Learners see every product and its cleaned link, checked or not, as a store may not
//      let us open its pages; a verified one has a badge (components/ProductList.tsx). A link that goes to the wrong
//      page, or isn't allowed, has none until it's fixed.
//   2. Artists can't use links that earn them money or credit (the user, 2026-12-11): affiliate, referral, discount
//      and tracking codes are stripped, a discount-code page gives way to the product page it opens, shorteners and
//      affiliate redirectors are refused, and a link that picks up a code on its way to the store is replaced by the
//      page it ends at. Stores Blurbule has an affiliate programme with (RETAILERS) get its code.
//   3. Checking a link means this server opens it, so it only ever opens public web addresses, never one inside a
//      private network or this machine.
// ---------------------------------------------------------------------------------------------

type Retailer = {
  id: string;
  name: string;
  domains: string[];
  /** Env var that holds this retailer's affiliate setting for the platform. */
  affiliateEnv: string;
  /** How the affiliate code is applied: a query parameter, or a network deep-link template with {url}. */
  affiliateMode: "param" | "template";
  affiliateParam?: string;
  /** Domains that belong to a single brand: the brand check passes on the domain itself. */
  brand?: string;
};

// Stores with something extra: an affiliate programme with Blurbule, a tidier link (Amazon) or a single brand. Links
// to any other store are accepted too (rule 1).
export const RETAILERS: Retailer[] = [
  {
    id: "amazon",
    name: "Amazon",
    domains: ["amazon.com", "amazon.co.uk", "amazon.ca", "amazon.com.au", "amazon.de", "amazon.fr", "amazon.in", "amazon.ae", "amazon.co.jp", "amazon.com.mx", "amazon.com.br"],
    affiliateEnv: "AMAZON_ASSOCIATE_TAG",
    affiliateMode: "param",
    affiliateParam: "tag",
  },
  { id: "sephora", name: "Sephora", domains: ["sephora.com", "sephora.ca", "sephora.fr", "sephora.co.uk"], affiliateEnv: "SEPHORA_AFFILIATE_TEMPLATE", affiliateMode: "template" },
  { id: "ulta", name: "Ulta Beauty", domains: ["ulta.com"], affiliateEnv: "ULTA_AFFILIATE_TEMPLATE", affiliateMode: "template" },
  { id: "boots", name: "Boots", domains: ["boots.com"], affiliateEnv: "BOOTS_AFFILIATE_TEMPLATE", affiliateMode: "template" },
  { id: "cultbeauty", name: "Cult Beauty", domains: ["cultbeauty.com", "cultbeauty.co.uk"], affiliateEnv: "CULTBEAUTY_AFFILIATE_TEMPLATE", affiliateMode: "template" },
  { id: "fenty", name: "Fenty Beauty", domains: ["fentybeauty.com"], affiliateEnv: "FENTY_AFFILIATE_TEMPLATE", affiliateMode: "template", brand: "Fenty Beauty" },
  { id: "mac", name: "MAC Cosmetics", domains: ["maccosmetics.com"], affiliateEnv: "MAC_AFFILIATE_TEMPLATE", affiliateMode: "template", brand: "MAC" },
  { id: "nars", name: "NARS", domains: ["narscosmetics.com"], affiliateEnv: "NARS_AFFILIATE_TEMPLATE", affiliateMode: "template", brand: "NARS" },
  { id: "charlottetilbury", name: "Charlotte Tilbury", domains: ["charlottetilbury.com"], affiliateEnv: "CHARLOTTETILBURY_AFFILIATE_TEMPLATE", affiliateMode: "template", brand: "Charlotte Tilbury" },
  { id: "rarebeauty", name: "Rare Beauty", domains: ["rarebeauty.com"], affiliateEnv: "RAREBEAUTY_AFFILIATE_TEMPLATE", affiliateMode: "template", brand: "Rare Beauty" },
  { id: "elf", name: "e.l.f. Cosmetics", domains: ["elfcosmetics.com"], affiliateEnv: "ELF_AFFILIATE_TEMPLATE", affiliateMode: "template", brand: "e.l.f." },
  { id: "glossier", name: "Glossier", domains: ["glossier.com"], affiliateEnv: "GLOSSIER_AFFILIATE_TEMPLATE", affiliateMode: "template", brand: "Glossier" },
];

// Shorteners and affiliate redirect networks: these hide where a link goes and who earns from it.
const REDIRECT_HOSTS = [
  "amzn.to", "a.co", "bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "rebrand.ly", "linktr.ee",
  "linksynergy.com", "click.linksynergy.com", "go.skimresources.com", "skimlinks.com", "shareasale.com",
  "rstyle.me", "liketoknow.it", "shopstyle.com", "shopmy.us", "howl.me", "narrativ.com", "anrdoezrs.net",
  "dpbolvw.net", "jdoqocy.com", "kqzyfj.com", "tkqlhce.com", "awin1.com", "pjtra.com", "pntra.com",
  "sjv.io", "impact.com", "ojrq.net", "evyy.net", "pxf.io", "go2cloud.org", "ltk.app", "geni.us",
  // More shorteners, creator storefronts and affiliate networks (Shopify Collabs, LTK, Partnerize, Pepperjam, CJ,
  // Skimlinks, Sovrn, Webgains, Tradedoubler and others), and stores' own affiliate gateways.
  "amzn.com", "amzn.eu", "amzn.asia", "amzlink.to", "ebay.us", "collabs.shop", "liketk.it", "shopltk.com", "shop-links.co",
  "prf.hn", "fave.co", "viglink.com", "sovrn.co", "redirectingat.com", "skimresources.com", "s.click.aliexpress.com",
  "pntrs.com", "pntrac.com", "gopjn.com", "pjatr.com", "avantlink.com", "webgains.com", "tradedoubler.com", "admitad.com",
  "flexlinkspro.com", "flexlinks.com", "zanox.com", "cfjump.com", "tradetracker.net", "7eer.net", "emjcd.com", "qksrv.net",
  "afcyhf.com", "lduhtrp.net", "tqlkg.com", "ftjcfx.com", "awltovhc.com", "yceml.net", "apmebf.com", "magik.ly",
  "goto.walmart.com", "goto.target.com", "shopstyle.it", "app.link", "page.link", "is.gd", "buff.ly", "cutt.ly",
  "shorturl.at", "rb.gy", "t.ly", "tiny.cc", "bl.ink", "dub.sh",
];

// Social media, messaging, video, link-in-bio, booking and payment pages: never a product's page, and no way to send
// learners to an artist elsewhere (the user, 2026-12-11: no self-promotion).
const NOT_A_STORE_HOSTS = [
  "instagram.com", "instagr.am", "tiktok.com", "facebook.com", "fb.com", "fb.me", "m.me", "messenger.com", "youtube.com",
  "youtu.be", "x.com", "twitter.com", "snapchat.com", "pinterest.com", "pin.it", "threads.net", "threads.com",
  "whatsapp.com", "wa.me", "t.me", "telegram.me", "telegram.org", "discord.gg", "discord.com", "linkedin.com", "twitch.tv",
  "onlyfans.com", "patreon.com", "ko-fi.com", "buymeacoffee.com", "linktr.ee", "beacons.ai", "campsite.bio", "bio.link",
  "lnk.bio", "tap.bio", "solo.to", "hoo.be", "carrd.co", "stan.store", "calendly.com", "booksy.com", "vagaro.com",
  "fresha.com", "styleseat.com", "glossgenius.com", "setmore.com", "acuityscheduling.com", "cash.app", "venmo.com",
  "paypal.me", "paypal.com", "vsco.co", "tumblr.com", "reddit.com", "weibo.com", "xiaohongshu.com", "xhslink.com",
  "douyin.com", "bilibili.com", "line.me", "kakao.com", "wechat.com", "maps.google.com", "maps.app.goo.gl",
  "linkin.bio", "linkpop.com", "msha.ke", "allmylinks.com", "bio.site", "snipfeed.co", "linkr.bio", "direct.me",
];

// Query parameters that carry affiliate IDs or tracking. All are removed.
const STRIP_PARAMS = new Set([
  "tag", "ascsubtag", "linkcode", "linkid", "creative", "creativeasin", "camp", "ref", "ref_", "psc", "th",
  "affid", "aff", "affiliate", "affiliate_id", "aff_id", "affsource", "irclickid", "irgwc", "clickid",
  "ranmid", "raneaid", "ransiteid", "siteid", "sv1", "sv_campaign_id", "awc", "cjevent", "om_mmc", "om_rid",
  "gclid", "fbclid", "mc_cid", "mc_eid", "srsltid", "ttclid", "twclid", "igshid", "rfsn", "sscid", "pid",
  "smid", "spla", "dib", "dib_tag", "crid", "sprefix", "qid", "sr", "keywords",
]);
const AFFILIATE_LIKE = new Set(["tag", "ascsubtag", "affid", "aff", "affiliate", "affiliate_id", "aff_id", "irclickid", "ranmid", "raneaid", "ransiteid", "awc", "cjevent", "rfsn", "sscid", "clickid"]);
// On any other store only parameters that are plainly tracking or affiliate codes go: the rest may pick the product
// or its shade (a "pid" or "variant"), and taking them off could open a different item.
const TRACKING_PARAMS = new Set([
  "gclid", "gbraid", "wbraid", "dclid", "fbclid", "msclkid", "yclid", "mc_cid", "mc_eid", "igshid", "ttclid", "twclid",
  "srsltid", "_ga", "_gl", "irclickid", "irgwc", "clickid", "cjevent", "awc", "ranmid", "raneaid", "ransiteid", "affid",
  "aff", "affiliate", "affiliate_id", "aff_id", "affsource", "rfsn", "sscid", "om_mmc", "om_rid", "sv1", "sv_campaign_id",
]);
// Referral, creator and discount codes, from stores' own referral apps (UpPromote, GoAffPro, Refersion, Rewardful,
// Tapfiliate and the like) and affiliate networks' landing pages: on any store they only credit someone and never pick
// the product, so they always go. So does "ref", except on a page whose script may read it as the product's reference.
const CODE_PARAMS = new Set([
  "ref_id", "refid", "ref_code", "refcode", "referral", "referral_code", "referralcode", "referral_id", "referrer", "refer",
  "invite", "invite_code", "invitecode", "inviter", "via", "fpr", "fp_ref", "sca_ref", "aic", "tap_a", "tap_s", "a_aid",
  "a_bid", "afmc", "ps_partner_key", "ps_xid", "gspk", "gsxid", "fbuy_ref_code", "im_ref", "irgwc", "partner", "partner_id",
  "partnerid", "partner_code", "creator", "creator_code", "creatorcode", "creator_id", "influencer", "influencer_code",
  "influencer_id", "ambassador", "ambassador_code", "ambassador_id", "affiliate_code", "aff_code", "affcode", "afftrack",
  "affref", "aff_click_id", "aff_source", "clickref", "pubref", "avad", "wgu", "wgexpiry", "tduid", "admitad_uid", "cjdata",
  "campid", "mkcid", "mkrid", "mkevt", "toolid", "customid", "afid", "clkid", "lnm", "wmlspartner", "affiliates_ad_id",
  "veh", "c3ch", "c3nid", "discount", "discount_code", "discountcode", "coupon", "coupon_code", "couponcode", "promo",
  "promo_code", "promocode", "voucher", "voucher_code", "vouchercode",
]);
const isCodeParam = (key: string) => CODE_PARAMS.has(key) || /^(?:aff_sub|subid|sub_id)\d*$/.test(key);
/** Pages whose script may take "ref" as the product's reference ("article.php?ref=123"): there it stays. */
const SCRIPT_PAGE = /\.(?:php|aspx?|cfm|jsp|cgi|pl)$/i;
/** A discount-code page ("/discount/CODE?redirect=/products/…"), which applies someone's code before the product. */
const DISCOUNT_PATH = /^(?:\/[a-z]{2}(?:-[a-z]{2,4})?)?\/discount\/[^/]+\/?$/i;

/** Whether an address applies a referral, affiliate or discount code: one in its query, or a discount-code page. */
function carriesCode(address: string) {
  const u = new URL(address);
  if (DISCOUNT_PATH.test(u.pathname)) return true;
  return [...u.searchParams.keys()].some((key) => {
    const k = key.toLowerCase();
    return k === "ref" || AFFILIATE_LIKE.has(k) || isCodeParam(k);
  });
}

/** Where a link goes, as the check needs it: its store's name, the domains that count as that store, its one brand. */
type Store = { name: string; domains: string[]; brand?: string };

export type CleanResult =
  | { ok: true; cleanUrl: string; store: Store; retailer: Retailer | null; removedAffiliate: boolean }
  | { ok: false; error: string };

/** The site a host belongs to: "www.boots.com" → "boots.com", "shop.loja.com.br" → "loja.com.br". */
function siteOf(host: string) {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  const country = parts.length > 2 && parts[parts.length - 1].length === 2;
  const keep = country && ["co", "com", "net", "org", "ac", "gov", "edu", "ne", "or", "go"].includes(parts[parts.length - 2]) ? 3 : 2;
  return parts.slice(-keep).join(".");
}

/** Names only a private network uses: a store's page is never at one of these. */
const LOCAL_NAMES = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|test|example|invalid|onion|arpa)$/i;

/** A link's host and port could belong to a public store: a name with a dot, not a bare IP or a local name. */
function looksPublic(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return !isIP(host) && host.includes(".") && !LOCAL_NAMES.test(host) && (!url.port || url.port === "443" || url.port === "80");
}

/** Addresses a check may never open: this machine, private networks, link-local and the other reserved ranges. */
const PRIVATE = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) PRIVATE.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["2001:db8::", 32], ["64:ff9b::", 96]] as const) {
  PRIVATE.addSubnet(net, bits, "ipv6");
}
const isPrivate = (address: string) => {
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  return mapped ? PRIVATE.check(mapped, "ipv4") : PRIVATE.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");
};

/** Whether a host's addresses are all public ("public"), any isn't ("private"), or it has none ("missing"). */
async function reach(host: string): Promise<"public" | "private" | "missing"> {
  try {
    const found = await lookup(host, { all: true, verbatim: true });
    if (!found.length) return "missing";
    return found.some((a) => isPrivate(a.address)) ? "private" : "public";
  } catch {
    return "missing";
  }
}

export function cleanProductUrl(input: string): CleanResult {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { ok: false, error: "That isn’t a valid web address. Paste the full product page link, starting with https://." };
  }
  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:") return { ok: false, error: "Only https:// product page links are accepted." };

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!looksPublic(url)) return { ok: false, error: "That isn’t a store’s web page. Paste the product page link from the store’s website." };
  if (NOT_A_STORE_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) {
    return {
      ok: false,
      error: "That’s a social media, messaging or booking page, not a store. Paste the product’s page from a store that sells it.",
    };
  }
  if (REDIRECT_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) {
    return {
      ok: false,
      error: "Shortened and affiliate links aren’t accepted. Open the product and paste its full page address from the store.",
    };
  }
  const retailer = RETAILERS.find((r) => r.domains.some((d) => host === d || host.endsWith(`.${d}`))) ?? null;
  let removedAffiliate = false;

  if (DISCOUNT_PATH.test(url.pathname)) {
    // A discount-code page applies someone's code, then opens the page in its "redirect": learners get only that page.
    const target = url.searchParams.get("redirect") ?? "";
    let page: URL | null;
    try {
      page = target.startsWith("/") ? new URL(target, url.origin) : null;
    } catch {
      page = null;
    }
    if (!page || page.origin !== url.origin || DISCOUNT_PATH.test(page.pathname)) {
      return { ok: false, error: "That link applies a discount code instead of opening a product. Paste the product’s own page from the store." };
    }
    url = page;
    removedAffiliate = true;
  }

  if (!retailer) {
    // Any other store: its own page, less the tracking and any affiliate, referral or discount code. Its name comes
    // from the page itself.
    const scriptPage = SCRIPT_PAGE.test(url.pathname);
    for (const key of [...url.searchParams.keys()]) {
      const k = key.toLowerCase();
      if (TRACKING_PARAMS.has(k) || k.startsWith("utm_") || isCodeParam(k) || (k === "ref" && !scriptPage)) {
        if (AFFILIATE_LIKE.has(k) || isCodeParam(k)) removedAffiliate = true;
        url.searchParams.delete(key);
      }
    }
    url.hash = "";
    return { ok: true, cleanUrl: url.toString(), store: { name: host, domains: [siteOf(host)] }, retailer: null, removedAffiliate };
  }

  if (retailer.id === "amazon") {
    // Canonical Amazon product URL: /dp/ASIN with no parameters at all.
    const asin = url.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i)?.[1];
    if (!asin) return { ok: false, error: "That Amazon link isn’t a product page. Open the product itself and copy its address." };
    removedAffiliate = url.searchParams.has("tag") || /\/ref=/.test(url.pathname);
    return { ok: true, cleanUrl: `https://${url.hostname}/dp/${asin.toUpperCase()}`, store: retailer, retailer, removedAffiliate };
  }

  for (const key of [...url.searchParams.keys()]) {
    const k = key.toLowerCase();
    if (STRIP_PARAMS.has(k) || k.startsWith("utm_") || isCodeParam(k)) {
      if (AFFILIATE_LIKE.has(k) || isCodeParam(k)) removedAffiliate = true;
      url.searchParams.delete(key);
    }
  }
  url.hash = "";
  return { ok: true, cleanUrl: url.toString(), store: retailer, retailer, removedAffiliate };
}

/** Adds the platform's affiliate code. Returns the clean URL unchanged for a store without one, or before it's set up. */
export function withPlatformAffiliate(cleanUrl: string, retailer: Retailer | null): { url: string; configured: boolean } {
  if (!retailer) return { url: cleanUrl, configured: false };
  const setting = process.env[retailer.affiliateEnv];
  if (!setting) return { url: cleanUrl, configured: false };
  if (retailer.affiliateMode === "param" && retailer.affiliateParam) {
    const u = new URL(cleanUrl);
    u.searchParams.set(retailer.affiliateParam, setting);
    return { url: u.toString(), configured: true };
  }
  if (!setting.includes("{url}")) return { url: cleanUrl, configured: false };
  return { url: setting.replace("{url}", encodeURIComponent(cleanUrl)), configured: true };
}

/** The store a link goes to, when it's one of the stores with something extra (an affiliate programme with Blurbule). */
export function retailerFor(address: string): Retailer | null {
  try {
    const host = new URL(address).hostname.toLowerCase().replace(/^www\./, "");
    return RETAILERS.find((r) => r.domains.some((d) => host === d || host.endsWith(`.${d}`))) ?? null;
  } catch {
    return null;
  }
}

/**
 * Where a product link counts in our team's record of stores (the admin Affiliates page): a store Blurbule has a
 * programme with, or any other by its site ("uk.spacenk.com" → "spacenk.com"), so its regional and www addresses are
 * one store. Null for an address that isn't a store's page at all (social media, a shortener, an affiliate redirect).
 */
export function storeOf(address: string): { retailer: Retailer | null; site: string; host: string } | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const retailer = RETAILERS.find((r) => r.domains.some((d) => host === d || host.endsWith(`.${d}`))) ?? null;
  if (retailer) return { retailer, site: siteOf(host), host };
  const refused = [...NOT_A_STORE_HOSTS, ...REDIRECT_HOSTS].some((d) => host === d || host.endsWith(`.${d}`));
  return refused || !looksPublic(url) ? null : { retailer: null, site: siteOf(host), host };
}

/**
 * A checked product link as it goes out: with Blurbule's code for its store as things stand now, so a code added after
 * the link was checked still goes on it (and one taken away comes off). What was stored at the check when there's no
 * clean link to work from.
 */
export function storeLink(p: { clean_url: string | null; affiliate_url: string | null }): string | null {
  if (!p.clean_url) return p.affiliate_url;
  try {
    return withPlatformAffiliate(p.clean_url, retailerFor(p.clean_url)).url;
  } catch {
    return p.affiliate_url ?? p.clean_url;
  }
}

/**
 * Each store with a programme, and its code: set up and working, set but not working (a template without {url}, which
 * withPlatformAffiliate can't use), or not set. Never the code itself.
 */
export function affiliateStatus() {
  return RETAILERS.map((r) => {
    const setting = process.env[r.affiliateEnv]?.trim() ?? "";
    const works = !!setting && (r.affiliateMode === "param" || setting.includes("{url}"));
    return { id: r.id, name: r.name, env: r.affiliateEnv, mode: r.affiliateMode, configured: works, broken: !!setting && !works };
  });
}

// ---------- Page verification ----------

const STOPWORDS = new Set(["the", "and", "a", "an", "of", "for", "with", "in", "to", "by", "de", "la", "le", "ml", "oz", "fl", "g", "mini", "new", "size"]);

function tokens(s: string): string[] {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&amp;/g, " ")
    // Initials written with dots or middle dots are one word, on the store's page and in the item alike: "e.l.f." is
    // "elf" and "L.A. Girl" is "la girl" (the user, 2027-01-01: an e.l.f. eyeliner's link was marked as not matching,
    // because every single letter was dropped below and the brand never turned up on e.l.f.'s own page).
    .replace(/\b[a-z](?:[.\u00b7\u2022\u2027][a-z])+\b[.\u00b7\u2022\u2027]?/g, (m) => m.replace(/[^a-z]/g, ""))
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

function decodeEntities(s: string) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function extractPageIdentity(html: string) {
  const pick = (re: RegExp) => decodeEntities(html.match(re)?.[1]?.trim() ?? "");
  const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitle = pick(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i) ||
    pick(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:title["']/i);
  const h1 = pick(/<h1[^>]*>([\s\S]*?)<\/h1>/i).replace(/<[^>]+>/g, " ");
  const jsonLd: string[] = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (node: unknown): void => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) return node.forEach(walk);
        const o = node as Record<string, unknown>;
        const type = String(o["@type"] ?? "");
        if (/product/i.test(type)) {
          if (typeof o.name === "string") jsonLd.push(o.name);
          const brand = o.brand as Record<string, unknown> | string | undefined;
          if (typeof brand === "string") jsonLd.push(brand);
          else if (brand && typeof brand.name === "string") jsonLd.push(brand.name);
        }
        if (o["@graph"]) walk(o["@graph"]);
      };
      walk(JSON.parse(m[1]));
    } catch {
      /* ignore malformed JSON-LD */
    }
  }
  // What the store calls itself, for "Buy at …" on a store Blurbule doesn't list: short, and with letters in it.
  const site = (pick(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']*)["']/i) ||
    pick(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:site_name["']/i)).replace(/\s+/g, " ").trim();
  const siteName = site.length <= 40 && /\p{L}/u.test(site) ? site : "";
  return { title, siteName, text: [title, ogTitle, h1, ...jsonLd].join(" ") };
}

const BLOCK_PATTERNS = /captcha|robot check|access denied|are you a human|unusual traffic|pardon our interruption/i;

export type VerifyOutcome = {
  status: "verified" | "mismatch" | "not_found" | "unreachable";
  detail: string;
  pageTitle: string | null;
  /** What the store calls itself on the page, when it says. */
  siteName?: string;
  /** Where the link ended up, when that's another site than the one pasted (a store sending it on elsewhere), or when
   *  it picked up a code on the way. */
  movedTo?: string;
  /** The link picked up a referral, affiliate or discount code on its way to the page: learners get movedTo instead. */
  viaCode?: boolean;
};

/**
 * Opens a link the way a browser would, one redirect at a time, so every address on the way is checked first: only
 * public ones are opened. Returns the page, where it ended up and every address on the way.
 */
async function openPublic(url: string): Promise<{ res: Response; url: string; hops: string[] } | "private" | "missing" | "loop"> {
  let current = url;
  const hops: string[] = [];
  for (let hop = 0; hop < 6; hop++) {
    hops.push(current);
    const u = new URL(current);
    if ((u.protocol !== "https:" && u.protocol !== "http:") || !looksPublic(u)) return "private";
    const where = await reach(u.hostname);
    if (where !== "public") return where;
    const res = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: {
        // An honest name, not a browser's: a store that turns it away is checked by hand in the admin page instead.
        "User-Agent": `Mozilla/5.0 (compatible; BlurbuleLinkCheck/1.0; +${SITE_URL})`,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) return { res, url: current, hops };
    current = new URL(next, current).toString();
  }
  return "loop";
}

export async function checkProductPage(cleanUrl: string, store: Store, item: { brand: string; name: string }): Promise<VerifyOutcome> {
  let opened: Awaited<ReturnType<typeof openPublic>>;
  try {
    opened = await openPublic(cleanUrl);
  } catch {
    return { status: "unreachable", detail: "The store didn’t respond. We’ll try again automatically.", pageTitle: null };
  }
  if (opened === "private") return { status: "not_found", detail: "That link doesn’t lead to a public web page. Paste the product page from the store’s website.", pageTitle: null };
  if (opened === "missing") return { status: "not_found", detail: "We couldn’t find that website. Check the link.", pageTitle: null };
  if (opened === "loop") return { status: "unreachable", detail: "The store kept redirecting the page. We’ll try again automatically.", pageTitle: null };
  const { res } = opened;

  if (res.status === 404 || res.status === 410) {
    return { status: "not_found", detail: "The store says this page doesn’t exist. Check the link, or paste the product’s current page.", pageTitle: null };
  }
  if (!res.ok) {
    return { status: "unreachable", detail: "The store didn’t let us check this page just now. We’ll try again automatically.", pageTitle: null };
  }

  // A store Blurbule lists has to stay on its own domains. Any other may send the link on to another site (its shop in
  // another country, say): that page is what's checked, and its address is what learners get.
  const finalHost = new URL(opened.url).hostname.replace(/^www\./, "");
  const stays = store.domains.some((d) => finalHost === d || finalHost.endsWith(`.${d}`));
  if (!stays && (RETAILERS as Store[]).includes(store)) {
    return { status: "mismatch", detail: `The link redirects away from ${store.name} (to ${finalHost}).`, pageTitle: null };
  }

  const html = (await res.text()).slice(0, 1_500_000);
  const { title, siteName, text } = extractPageIdentity(html);
  if (!text.trim() || BLOCK_PATTERNS.test(title)) {
    return { status: "unreachable", detail: `${siteName || store.name} showed a bot check instead of the product. We’ll try again automatically.`, pageTitle: title || null };
  }

  const pageTokens = new Set(tokens(text));
  const brandTokens = tokens(item.brand);
  const brandOk =
    (store.brand && tokens(store.brand).join(" ") === brandTokens.join(" ")) ||
    (brandTokens.length > 0 && brandTokens.every((t) => pageTokens.has(t)));
  const nameTokens = tokens(item.name);
  const hits = nameTokens.filter((t) => pageTokens.has(t)).length;
  const nameOk = nameTokens.length > 0 && hits / nameTokens.length >= 0.6;

  // A link that picks up a referral, affiliate or discount code on its way, even on the store's own site, would credit
  // someone every time a learner opened it: then learners get the page it ends at, less the code.
  const viaCode = opened.hops.slice(1).some(carriesCode);
  const found = { pageTitle: title || null, siteName: siteName || undefined, movedTo: stays && !viaCode ? undefined : opened.url, viaCode };
  if (brandOk && nameOk) {
    return { status: "verified", detail: "Page found and it matches this product.", ...found };
  }
  const missing = !brandOk ? `the brand “${item.brand}”` : `the product name “${item.name}”`;
  return {
    status: "mismatch",
    detail: `The page${title ? ` (“${title.slice(0, 90)}”)` : ""} doesn’t mention ${missing}. Check that the link and the item details describe the same product.`,
    ...found,
  };
}

/**
 * Up to 5 of a look's products whose check is due: never checked, or the store blocked or didn't answer more than 6
 * hours ago. They're marked as being checked straight away, so several page views at once check each link only once.
 */
export async function staleProductIds(lookId: string): Promise<string[]> {
  const ids = (await all<{ id: string }>(
    `SELECT id FROM look_products WHERE look_id = ? AND verify_status IN ('unreachable','pending')
       AND (checked_at IS NULL OR checked_at < ?) LIMIT 5`,
    lookId, new Date(Date.now() - 6 * 3600_000).toISOString(),
  )).map((r) => r.id);
  if (ids.length) await run(`UPDATE look_products SET checked_at = ? WHERE id IN (${ids.map(() => "?").join(",")})`, nowIso(), ...ids);
  return ids;
}

/** What a link says once someone at Blurbule has opened it by hand (the store turned the automatic check away). */
export const HAND_CHECKED = {
  verified: "Checked by Blurbule: the page matches this product.",
  mismatch: "Checked by Blurbule: this link goes to a different product. Paste the store’s page for the exact product and shade.",
} as const;

/** The checker's note for a link that passes through a referral or discount page before the store. */
export const THROUGH_REFERRAL = "This link goes through a referral or discount page before the store. Paste the product’s own page from the store.";

/**
 * A link the checker couldn't match to its product (the store's page didn't name it, or the link left the store's own
 * site) is one to double-check, not to fix (the user, 2027-01-01: "A product link flagged as not matching should not block
 * publishing, it should just warn to double-check. Learners should see a flagged link."). Still to fix: one our team
 * opened and found to be a different product, and one that goes through a referral or discount page first, which would
 * credit someone's code each time a learner opened it.
 */
export const toDoubleCheck = (p: { verify_status: string; verify_detail?: string | null }) =>
  p.verify_status === "mismatch" &&
  !(p.verify_detail ?? "").startsWith(HAND_CHECKED.mismatch) &&
  !(p.verify_detail ?? "").startsWith(THROUGH_REFERRAL);

/** Whether learners get a product's store link: checked, waiting for our team, or one the artist was asked to double-check. */
export const learnersSeeLink = (p: { verify_status: string; verify_detail?: string | null }) =>
  p.verify_status === "verified" || p.verify_status === "unreachable" || toDoubleCheck(p);

/** A link accepted from its own words (linkNamesProduct), and one left for our team to open by hand. */
export const LINK_NAMED = "Checked from its link: the store didn’t let us open the page, but the link names this product. Make sure it’s for the right shade.";
const TEAM_CHECKS = "The store didn’t let us open this page, so our team will check the link by hand.";
export const TEAM_WILL_CHECK = `${TEAM_CHECKS} You can still publish, and learners see the link meanwhile.`;

/**
 * For a store that won't let the checker open its pages (Sephora's product pages, say), or doesn't answer: whether the
 * link's own words name the product, as most stores put its name in the address
 * (…/product/triclone-skin-tech-medium-coverage-foundation-with-fermented-arnica-P502185). Loose on purpose (the user,
 * 2026-12-15: "not super stringent"): half the words of the product's name, the brand not needed, plurals and small
 * words left out. The shade can't be told from it.
 */
export function linkNamesProduct(url: string, item: { name: string }) {
  let path: string;
  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    return false;
  }
  const stem = (t: string) => (t.length > 3 && t.endsWith("s") ? t.slice(0, -1) : t);
  const inLink = new Set(tokens(path).map(stem));
  const name = [...new Set(tokens(item.name).map(stem))];
  return name.length > 0 && name.filter((t) => inLink.has(t)).length >= Math.ceil(name.length / 2);
}

/**
 * Links our team is to open by hand (the Affiliates page): the store turned the check away and the link's words didn't
 * name the product. In looks still on the site, drafts too, as the artist may be about to publish. `p` and `l`: the
 * product and its look.
 */
export const LINK_TO_CHECK_SQL = `p.verify_status = 'unreachable' AND p.clean_url IS NOT NULL AND p.checked_at IS NOT NULL
  AND p.verify_detail LIKE '${TEAM_CHECKS.replace(/'/g, "''")}%'
  AND l.removed_at IS NULL AND l.left_at IS NULL AND l.deleted_at IS NULL`;

/**
 * Someone at Blurbule has opened a link the checker couldn't (the user, 2026-12-15): it's the product the artist named,
 * or a different one. Settles every link to that page for that product still waiting, in any look, keeping the note
 * that a code was taken out. Null if it was settled already. Returns the looks it was in, to tell their artists.
 */
export async function settleByHand(productId: string, verdict: "verified" | "mismatch") {
  const p = await one<{ clean_url: string; brand: string; name: string; shade: string | null }>(
    "SELECT clean_url, brand, name, shade FROM look_products WHERE id = ? AND verify_status = 'unreachable' AND clean_url IS NOT NULL",
    productId,
  );
  if (!p) return null;
  const rows = await all<{ id: string; look_id: string; verify_detail: string | null }>(
    `SELECT id, look_id, verify_detail FROM look_products WHERE ${SAME_PAGE_AND_PRODUCT} AND verify_status = 'unreachable'`,
    p.clean_url, p.brand, p.name, p.shade,
  );
  let settled = 0;
  for (const r of rows) {
    const note = r.verify_detail?.includes(AFFILIATE_NOTE_MARK) ? AFFILIATE_REMOVED_NOTE : "";
    settled += Number(
      (await run(
        "UPDATE look_products SET verify_status = ?, verify_detail = ?, checked_at = ? WHERE id = ? AND verify_status = 'unreachable'",
        verdict, HAND_CHECKED[verdict] + note, nowIso(), r.id,
      )).changes,
    );
  }
  return settled ? { product: p, looks: [...new Set(rows.map((r) => r.look_id))] } : null;
}

/** Added to a link's status when an affiliate, referral or discount code was taken out of it. */
export const AFFILIATE_REMOVED_NOTE = " Any affiliate, referral or discount code was taken out of the link.";
/** In that note, old wording and new: how a check by hand keeps it. */
export const AFFILIATE_NOTE_MARK = "code was taken out of the link.";

/** The same store page for the same product (brand, name and shade, whatever their capitals), in any look. */
export const SAME_PAGE_AND_PRODUCT = `clean_url = ? AND lower(brand) = lower(?) AND lower(name) = lower(?) AND lower(COALESCE(shade, '')) = lower(COALESCE(?, ''))`;

/** Cleans, re-applies the platform affiliate code and checks the page for one stored product. */
export async function verifyStoredProduct(productId: string) {
  const p = await one<{ id: string; brand: string; name: string; shade: string | null; submitted_url: string }>(
    "SELECT id, brand, name, shade, submitted_url FROM look_products WHERE id = ?",
    productId,
  );
  if (!p) return;
  const cleaned = cleanProductUrl(p.submitted_url);
  if (!cleaned.ok) {
    await run(
      `UPDATE look_products SET verify_status='rejected', verify_detail=?, clean_url=NULL, affiliate_url=NULL, retailer=NULL, checked_at=? WHERE id=?`,
      cleaned.error,
      nowIso(),
      p.id,
    );
    return;
  }
  let outcome = await checkProductPage(cleaned.cleanUrl, cleaned.store, p);
  if (outcome.status === "unreachable") {
    // The store turned the check away, but someone at Blurbule may already have opened this page for this product.
    const seen = await one<{ verify_status: "verified" | "mismatch" }>(
      `SELECT verify_status FROM look_products
        WHERE ${SAME_PAGE_AND_PRODUCT} AND id != ? AND verify_status IN ('verified', 'mismatch') AND verify_detail LIKE 'Checked by Blurbule:%'
        ORDER BY checked_at DESC LIMIT 1`,
      cleaned.cleanUrl, p.brand, p.name, p.shade, p.id,
    );
    if (seen) outcome = { status: seen.verify_status, detail: HAND_CHECKED[seen.verify_status], pageTitle: null };
    // Or the link's own words name the product: then it's accepted (the user, 2026-12-15). If not, our team opens it by
    // hand (LINK_TO_CHECK_SQL), and the look can be published meanwhile; it's tried again when the look is next opened,
    // at most every 6 hours (staleProductIds), in case the store lets us in. A link the store turned away before this
    // rule isn't on our team's list: its next check reads its words first.
    else if (linkNamesProduct(cleaned.cleanUrl, p)) outcome = { status: "verified", detail: LINK_NAMED, pageTitle: null };
    else outcome = { ...outcome, detail: TEAM_WILL_CHECK };
  }
  // A store Blurbule doesn't list that sent the link on to another site, or any link that picked up a code on its way:
  // learners get where it really goes, less any tracking, so a redirect never carries anyone's code.
  let link = cleaned.cleanUrl;
  let retailer = cleaned.retailer;
  if (outcome.movedTo && (!cleaned.retailer || outcome.viaCode)) {
    const moved = cleanProductUrl(outcome.movedTo);
    if (moved.ok) [link, retailer] = [moved.cleanUrl, moved.retailer];
    else if (outcome.viaCode) {
      outcome = {
        status: "mismatch",
        detail: THROUGH_REFERRAL,
        pageTitle: outcome.pageTitle,
      };
    }
  }
  const aff = withPlatformAffiliate(link, retailer);
  const note = cleaned.removedAffiliate || outcome.viaCode ? AFFILIATE_REMOVED_NOTE : "";
  const name = retailer?.name ?? (outcome.siteName || new URL(link).hostname.replace(/^www\./, ""));
  await run(
    `UPDATE look_products SET verify_status=?, verify_detail=?, page_title=?, clean_url=?, affiliate_url=?, retailer=?, checked_at=? WHERE id=?`,
    outcome.status,
    outcome.detail + note,
    outcome.pageTitle,
    link,
    aff.url,
    name,
    nowIso(),
    p.id,
  );
}
