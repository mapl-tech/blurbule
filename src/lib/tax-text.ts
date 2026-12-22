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
