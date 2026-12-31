// The Seller Tax Information artists give on the Payouts page (the user, 2026-12-15: "Instead of a W-9 or W-8BEN, include
// a 'Seller Tax Information' form ... 1. Legal First & Last Name 2. Date of Birth 3. Country of Tax Residence & Residential
// Street Address 4. Personal Tax ID Number (SIN for Canada, SSN/ITIN for U.S., or local personal tax number) 5. Canadian
// GST/HST Registration Number"). Blurbule is run by MAPL TECH Inc., a Canadian corporation: US IRS forms don't apply,
// and Canada's rules for digital platforms (Income Tax Act Part XX) ask for these. No imports, so the form and the server
// share them.

/** Which version of the form someone filled in, kept with their answers. */
export const SELLER_TAX_VERSION = "Seller Tax Information (December 2026)";

/** What they tick to send it. */
export const SELLER_TAX_CERTIFICATION =
  "I confirm this information is true, correct and complete, and that the tax number is mine. I’ll update it here within 30 days if anything changes.";

/** Canada's provinces and territories, by their postal abbreviations, as the form lists them. */
export const CA_PROVINCES: Record<string, string> = {
  AB: "Alberta",
  BC: "British Columbia",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland and Labrador",
  NS: "Nova Scotia",
  NT: "Northwest Territories",
  NU: "Nunavut",
  ON: "Ontario",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
  YT: "Yukon",
};
export const isCaProvince = (code: string) => Object.hasOwn(CA_PROVINCES, code);

/**
 * The provinces a Canadian postal code can be in, from its first letter (Canada Post's forward sortation areas): X is
 * the Northwest Territories or Nunavut. Used to check the province chosen, as GST/HST follows it (lib/sales-tax.ts).
 */
const POSTAL_FIRST: Record<string, string[]> = {
  A: ["NL"], B: ["NS"], C: ["PE"], E: ["NB"], G: ["QC"], H: ["QC"], J: ["QC"], K: ["ON"], L: ["ON"], M: ["ON"], N: ["ON"],
  P: ["ON"], R: ["MB"], S: ["SK"], T: ["AB"], V: ["BC"], X: ["NT", "NU"], Y: ["YT"],
};
/** A Canadian postal code written the usual way ("K1A 0B1"), or null when it isn't one. */
export function caPostalCode(text: string) {
  const t = text.replace(/\s+/g, "").toUpperCase();
  return /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/.test(t) ? `${t.slice(0, 3)} ${t.slice(3)}` : null;
}
/** The provinces a Canadian postal code belongs to (lib/tax.ts checks the one chosen is among them). */
export const provincesForPostalCode = (code: string) => POSTAL_FIRST[code.charAt(0).toUpperCase()] ?? [];

/**
 * The US state a ZIP code is in, from its first three digits (USPS's sectional centres), for filling in the tax form's
 * State as the ZIP code is typed (the user, 2026-12-31: keep the address part to the bare minimum). Only a first guess:
 * the State stays a choice they can change. [first, last, state].
 */
const ZIP3: [number, number, string][] = [
  [10, 27, "MA"], [28, 29, "RI"], [30, 38, "NH"], [39, 49, "ME"], [50, 54, "VT"], [55, 55, "MA"], [56, 59, "VT"],
  [60, 69, "CT"], [70, 89, "NJ"], [100, 149, "NY"], [150, 196, "PA"], [197, 199, "DE"], [200, 200, "DC"], [201, 201, "VA"],
  [202, 205, "DC"], [206, 219, "MD"], [220, 246, "VA"], [247, 268, "WV"], [270, 289, "NC"], [290, 299, "SC"],
  [300, 319, "GA"], [320, 339, "FL"], [341, 349, "FL"], [350, 369, "AL"], [370, 385, "TN"], [386, 397, "MS"],
  [398, 399, "GA"], [400, 427, "KY"], [430, 459, "OH"], [460, 479, "IN"], [480, 499, "MI"], [500, 528, "IA"],
  [530, 549, "WI"], [550, 567, "MN"], [569, 569, "DC"], [570, 577, "SD"], [580, 588, "ND"], [590, 599, "MT"],
  [600, 629, "IL"], [630, 658, "MO"], [660, 679, "KS"], [680, 693, "NE"], [700, 714, "LA"], [716, 729, "AR"],
  [730, 732, "OK"], [733, 733, "TX"], [734, 749, "OK"], [750, 799, "TX"], [800, 816, "CO"], [820, 831, "WY"],
  [832, 838, "ID"], [840, 847, "UT"], [850, 865, "AZ"], [870, 884, "NM"], [885, 885, "TX"], [889, 898, "NV"],
  [900, 961, "CA"], [967, 968, "HI"], [970, 979, "OR"], [980, 994, "WA"], [995, 999, "AK"],
];

/**
 * The one province or state a postal or ZIP code points to, or null when it points to none or to more than one. Canada:
 * from the first letter, with X split by its first three characters (X0A–X0C Nunavut, the rest the Northwest Territories).
 */
export function regionForPostCode(country: string, text: string): string | null {
  const t = text.replace(/\s+/g, "").toUpperCase();
  if (country === "CA") {
    if (!/^[A-Z]\d[A-Z]/.test(t)) return null;
    if (t[0] === "X") return /^X0[ABC]/.test(t) ? "NU" : "NT";
    const all = POSTAL_FIRST[t[0]] ?? [];
    return all.length === 1 ? all[0] : null;
  }
  if (country === "US") {
    if (!/^\d{3}/.test(t)) return null;
    const n = Number(t.slice(0, 3));
    return ZIP3.find(([a, b]) => n >= a && n <= b)?.[2] ?? null;
  }
  return null;
}

/** What a country calls a person's tax number, for the form's label: SIN, SSN or ITIN, and the like. */
export function tinLabel(country: string) {
  switch (country) {
    case "CA":
      return "Social Insurance Number (SIN)";
    case "US":
      return "Social Security number (SSN) or ITIN";
    case "GB":
      return "National Insurance number";
    case "IE":
      return "PPS number";
    case "IN":
      return "PAN";
    case "AU":
      return "Tax file number (TFN)";
    case "NZ":
      return "IRD number";
    default:
      return "Personal tax number";
  }
}

/** Countries that always issue their residents a personal tax number, so "my country doesn't issue one" isn't offered. */
export const ALWAYS_ISSUES_TIN = new Set(["CA", "US"]);

/** Written like a GST/HST number: 9 digits, RT and 4 more, spaces and dashes aside. */
export const looksLikeGstNumber = (text: string) => /^\d{9}RT\d{4}$/.test(text.replace(/[\s-]+/g, "").toUpperCase());

/** A business number's last digit checks the 8 before it (the Luhn formula, as for a SIN), so a mistyped digit shows. */
function businessNumberOk(bn: string) {
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let d = Number(bn[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/**
 * A GST/HST registration number in its one standard form, with no spaces ("123456789RT0001"), or null when it isn't one:
 * the 9-digit business number, which must pass its check digit, "RT" for the GST/HST account, and its 4-digit reference.
 * Typed with spaces or dashes, it's accepted and stored without them (the user, 2026-12-17: "Standardize SIN and GST
 * number formatting for storage and retrieval"), so every page and report shows it the same way. Numbers saved before
 * with spaces read the same through this (db/16_artist_portal.sql took the spaces out of those kept).
 */
export function gstNumber(text: string) {
  const t = text.replace(/[\s-]+/g, "").toUpperCase();
  return looksLikeGstNumber(t) && businessNumberOk(t.slice(0, 9)) ? t : null;
}
