import "server-only";
import { one, run, nowIso, parseJson } from "./db";
import { logEvent } from "./events";
import { seal, unseal } from "./sealed";
import { countryName, isCountry, isUsState } from "./payout-countries";
import type { SellerTax } from "./sales-tax";
import { MIN_AGE } from "./legal";
import {
  ALWAYS_ISSUES_TIN,
  CA_PROVINCES,
  SELLER_TAX_VERSION,
  caPostalCode,
  gstNumber,
  isCaProvince,
  looksLikeGstNumber,
  provincesForPostalCode,
  tinLabel,
} from "./tax-text";

// ---------------------------------------------------------------------------------------------
// An artist's tax information (the user, 2026-12-15: "Instead of a W-9 or W-8BEN, include a 'Seller Tax Information'
// form"). Blurbule is run by MAPL TECH Inc., a Canadian corporation, so US IRS forms don't apply. Canada's rules for
// digital platforms (Income Tax Act Part XX) ask, of each artist who sells live sessions: their legal first and last
// name, date of birth, home address, and personal tax number with the country that issued it (unless it issues none).
// A Canadian resident's SIN goes on a T4A slip where one is due. Whether they're registered for GST/HST, and where they
// live, decide the tax on Blurbule's fees to them (lib/sales-tax.ts). Given on the Payouts page, before their first
// payout and before they turn on live sessions (the user's choice, 2026-12-15). The tax number and date of birth are
// sealed (lib/sealed.ts); the last four characters of the tax number stay readable, to show which one it is. Kept as
// long as tax law requires, even after their profile is deleted.
//
// Artists who signed a W-9 or W-8BEN before (form 'w9' or 'w8ben') fill in the new form: their old one no longer counts.
// ---------------------------------------------------------------------------------------------

export type TaxProfile = {
  expert_id: string;
  form: "w9" | "w8ben" | "seller";
  form_version: string;
  legal_name: string;
  first_name: string | null;
  last_name: string | null;
  business_name: string | null;
  classification: string | null;
  llc_code: string | null;
  other_text: string | null;
  citizenship: string | null;
  /** Where they live for tax: the country of their home address, and of their tax number. */
  country: string;
  street: string;
  city: string;
  /** A Canadian province or US state by its abbreviation; elsewhere as they wrote it. */
  region: string | null;
  post_code: string;
  mailing: string | null;
  /** sin (Canada), ssn (a US SSN or ITIN), ftin (another country's), or null when their country issues none. */
  tin_type: "ssn" | "ein" | "ftin" | "sin" | null;
  tin_sealed: string | null;
  tin_last4: string | null;
  /** The country that issued the tax number: where they live. */
  tin_country: string | null;
  us_tin_sealed: string | null;
  /** Their country doesn't issue personal tax numbers (Part XX allows it to be recorded). */
  ftin_not_required: number;
  birth_sealed: string | null;
  /** Their GST/HST registration number ("123456789 RT 0001"), or null when they aren't registered. */
  gst_number: string | null;
  backup_withholding: number;
  backup_cleared_at: string | null;
  backup_cleared_by: string | null;
  signed_name: string;
  signed_at: string;
  signed_ip: string | null;
  created_at: string;
  updated_at: string;
};

export async function taxProfile(expertId: string) {
  return await one<TaxProfile>("SELECT * FROM tax_profiles WHERE expert_id = ?", expertId);
}

/** Tax information on the current form, which payouts and live sessions wait for. */
export const isCurrentTaxForm = (p: Pick<TaxProfile, "form"> | null | undefined) => p?.form === "seller";

/**
 * What keeps an artist's payouts, and new live bookings, waiting on their tax information: none given ("missing"), or
 * only the W-9 or W-8BEN they signed before the form changed ("old"). Null when nothing waits.
 */
export async function taxWait(expertId: string): Promise<"missing" | "old" | null> {
  const p = await taxProfile(expertId);
  if (!p) return "missing";
  return isCurrentTaxForm(p) ? null : "old";
}

/** Their tax information is in: payouts can be sent and live sessions offered (taxWait). */
export async function taxReady(expertId: string) {
  return !await taxWait(expertId);
}

/**
 * An artist for GST/HST (lib/sales-tax.ts): where they live, as their tax information gives it, and whether they're
 * registered. Null until they've filled in the current form.
 */
export async function sellerTax(expertId: string): Promise<SellerTax> {
  const p = await taxProfile(expertId);
  if (!isCurrentTaxForm(p)) return null;
  return { place: { country: p!.country, province: p!.country === "CA" ? p!.region : null }, registered: !!p!.gst_number };
}

/**
 * Keeps a registered artist's GST/HST number with a sale that carries their own GST/HST (payments.tax_artist_cents), as
 * it is when the sale is paid: an artist can change or remove theirs later, and the learner's receipt and any credit
 * note must still show the one they were charged under (logic audit, 2026-12-18). Kept in the sale's record of events,
 * so no new column is needed. Never throws.
 */
export async function keepArtistTaxNumber(p: { id: string; expert_id: string }) {
  try {
    const n = (await one<{ gst_number: string | null }>("SELECT gst_number FROM tax_profiles WHERE expert_id = ?", p.expert_id))?.gst_number;
    if (n) await logEvent("payment", p.id, "artist_tax_number", null, { number: n });
  } catch (err) {
    console.error(`[tax] Couldn't keep the artist's GST/HST number with payment ${p.id}.`, err);
  }
}

/** The artist's GST/HST number for a sale's receipt or credit note: the one kept when it was paid, else (a sale from before they were kept) theirs now. */
export async function artistTaxNumberFor(p: { id: string; expert_id: string }): Promise<string | null> {
  const kept = await one<{ detail: string | null }>(
    "SELECT detail FROM events WHERE subject = 'payment' AND subject_id = ? AND kind = 'artist_tax_number' ORDER BY created_at DESC LIMIT 1",
    p.id,
  );
  const n = kept?.detail ? parseJson<{ number?: unknown }>(kept.detail, {}).number : undefined;
  if (typeof n === "string" && n) return n;
  return (await one<{ gst_number: string | null }>("SELECT gst_number FROM tax_profiles WHERE expert_id = ?", p.expert_id))?.gst_number ?? null;
}

/** Which tax number it is, in words: "SIN ending 6789", or that their country issues none. */
export function tinWords(p: Pick<TaxProfile, "tin_last4" | "country" | "tin_type">) {
  if (!p.tin_last4) return "no personal tax number (none is issued there)";
  const label = p.tin_type === "sin" ? "SIN" : p.tin_type === "ssn" ? "SSN or ITIN" : p.tin_type === "ein" ? "EIN" : tinLabel(p.country).replace(/ \(.*\)$/, "");
  return `${label} ending ${p.tin_last4}`;
}

/**
 * "Canada, SIN ending 6789. Not registered for GST/HST. Given Dec 15, 2026", the day in the reader's time zone. For an
 * old W-9 or W-8BEN: what it was, and that it no longer counts.
 */
export function taxWords(p: TaxProfile, timezone = "UTC") {
  const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: timezone }).format(new Date(p.signed_at));
  if (!isCurrentTaxForm(p)) return `A ${p.form === "w9" ? "W-9" : "W-8BEN"} signed ${day}, which no longer counts`;
  const where = p.country === "CA" && p.region && CA_PROVINCES[p.region] ? `${CA_PROVINCES[p.region]}, Canada` : countryName(p.country);
  return `${where}, ${tinWords(p)}. ${p.gst_number ? `GST/HST ${gstNumber(p.gst_number) ?? p.gst_number}` : "Not registered for GST/HST"}. Given ${day}`;
}

export type TaxInput = Record<string, string>;
export type TaxErrors = Record<string, string>;

const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const digits = (s: string | undefined) => (s ?? "").replace(/[\s-]/g, "");

/** A real-looking SSN or ITIN: nine digits, none of the ranges never issued. */
function validSsn(n: string) {
  if (!/^\d{9}$/.test(n)) return false;
  const area = Number(n.slice(0, 3));
  const group = Number(n.slice(3, 5));
  const serial = Number(n.slice(5));
  if (n[0] === "9") return (group >= 50 && group <= 65) || (group >= 70 && group <= 88) || (group >= 90 && group <= 92) || group >= 94;
  return area !== 0 && area !== 666 && group !== 0 && serial !== 0;
}

/**
 * What's wrong with a SIN, in words that say how to fix it, or null when it's a real one. Spaces and dashes are taken
 * out first, so "123 456 782" and "123-456-782" both work. A SIN is 9 digits; the last is a check digit worked out from
 * the other 8 (the Luhn formula), so one mistyped digit shows. Canada never gives a person a SIN starting with 0, and
 * 8 starts business numbers. A SIN starting with 9 (a temporary resident's) is valid.
 */
function sinProblem(n: string): string | null {
  if (/\D/.test(n)) return "A SIN has only numbers. Spaces and dashes are fine, but check for letters or other marks.";
  if (n.length !== 9) return `A SIN has 9 digits, and this has ${n.length}. Check it against your SIN letter or card.`;
  if (n[0] === "0" || n[0] === "8") return "A personal SIN doesn’t start with 0 or 8. Check the first digit against your SIN letter or card.";
  return validSin(n) ? null : "That isn’t a valid SIN: a digit may be mistyped. Check it against your SIN letter or card.";
}

/** A SIN: nine digits that pass its check digit (the Luhn formula), not starting 0 or 8 (never given to people). */
function validSin(n: string) {
  if (!/^\d{9}$/.test(n) || n[0] === "0" || n[0] === "8") return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let d = Number(n[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** A name as their tax records have it: letters, with spaces, hyphens, apostrophes and dots. */
function checkNamePart(name: string, errors: TaxErrors, field: string, which: "first" | "last") {
  if (!name) errors[field] = `Enter your legal ${which} name, as your tax records have it.`;
  else if (name.length > 60) errors[field] = `That’s too long for a ${which} name.`;
  else if (/[\d@_/\\<>]/.test(name)) errors[field] = `Enter your ${which} name in letters, as your tax records have it.`;
}

/**
 * The date of birth from the form's month, day and year boxes (or one YYYY-MM-DD, as the form sent it before them),
 * checked, as YYYY-MM-DD; or what's wrong, in words that say how to fix it. The year must have all 4 digits: a native
 * date picker took "95" as the year 95, which was then called too young (the user, 2026-12-17: a 1995 birth year "still
 * showed an age warning"). Old enough means MIN_AGE whole years by the calendar, so they're 18 on their 18th birthday.
 */
function checkBirth(input: TaxInput, now: Date): { birth: string } | { error: string } {
  let [day, month, year] = [input.birthDay, input.birthMonth, input.birthYear].map((v) => (v ?? "").trim());
  const whole = (input.birthDate ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!day && !month && !year && whole) [, year, month, day] = whole;
  if (!day && !month && !year) return { error: "Enter your date of birth." };
  if (!month) return { error: "Choose the month you were born." };
  if (!day) return { error: "Enter the day you were born." };
  if (!year) return { error: "Enter the year you were born, like 1995." };
  if (!/^\d{1,2}$/.test(day) || Number(day) < 1 || Number(day) > 31) return { error: "Enter the day as a number from 1 to 31." };
  if (!/^\d{1,2}$/.test(month) || Number(month) < 1 || Number(month) > 12) return { error: "Choose the month you were born." };
  if (!/^\d{4}$/.test(year)) return { error: "Enter the year with all 4 digits, like 1995." };
  const [y, m, d] = [Number(year), Number(month), Number(day)];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return { error: "That date doesn’t exist. Check the day and the month." };
  if (date.getTime() > now.getTime()) return { error: "Your date of birth can’t be in the future. Check the year." };
  const [ty, tm, td] = [now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate()];
  const age = ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
  if (age < MIN_AGE) return { error: `You need to be ${MIN_AGE} or older to use Blurbule.` };
  if (age > 120) return { error: "Check the year you were born: that’s more than 120 years ago." };
  return { birth: `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` };
}

type Checked = {
  values: Pick<
    TaxProfile,
    "legal_name" | "first_name" | "last_name" | "country" | "street" | "city" | "region" | "post_code" | "tin_type" | "tin_last4" | "tin_country" | "ftin_not_required" | "gst_number" | "signed_name"
  >;
  tin: string | null;
  birth: string;
};

/** The Seller Tax Information form, checked, in words for the form. */
export function checkSellerTax(input: TaxInput, now = new Date()): { ok: Checked } | { errors: TaxErrors } {
  const errors: TaxErrors = {};
  const first = clean(input.firstName);
  const last = clean(input.lastName);
  checkNamePart(first, errors, "firstName", "first");
  checkNamePart(last, errors, "lastName", "last");

  const born = checkBirth(input, now);
  if ("error" in born) errors.birthDate = born.error;
  const birth = "birth" in born ? born.birth : "";

  const country = (input.country ?? "").trim().toUpperCase();
  if (!isCountry(country)) errors.country = "Choose the country you live in for tax.";
  const street = clean(input.street);
  if (!street) errors.street = "Enter your home street address.";
  else if (/\b(p\.?\s?o\.?\s?box|post office box|in care of|c\/o)\b/i.test(street)) errors.street = "Use your home address, not a P.O. box or in-care-of address.";
  else if (street.length > 100) errors.street = "That’s too long. Keep it to the number, street and apartment.";
  const city = clean(input.city);
  if (!city) errors.city = "Enter your city or town.";
  else if (city.length > 60) errors.city = "That’s too long for a city or town.";

  // A province or state where the country has them on the form; the postal code in the country's own format.
  let region: string | null = clean(input.region) || null;
  let post = clean(input.postCode);
  if (country === "CA") {
    region = (input.region ?? "").trim().toUpperCase();
    const code = caPostalCode(post);
    if (!isCaProvince(region)) errors.region = "Choose your province or territory.";
    if (!code) errors.postCode = "Enter your postal code, like K1A 0B1.";
    else {
      post = code;
      if (isCaProvince(region) && !provincesForPostalCode(code).includes(region)) {
        errors.postCode = `That postal code isn’t in ${CA_PROVINCES[region]}. Check the postal code and the province.`;
      }
    }
  } else if (country === "US") {
    region = (input.region ?? "").trim().toUpperCase();
    if (!isUsState(region)) errors.region = "Choose your state.";
    if (!/^\d{5}(-\d{4})?$/.test(post)) errors.postCode = "A ZIP code is 5 digits.";
  } else {
    if (region && region.length > 60) errors.region = "That’s too long for a state, province or region.";
    if (post.length > 12) errors.postCode = "That’s too long for a postal code.";
  }

  // The tax number from where they live: a SIN in Canada, an SSN or ITIN in the US, the local one elsewhere, unless that
  // country issues none (Part XX lets that be recorded).
  const noTin = !ALWAYS_ISSUES_TIN.has(country) && input.noTin === "on";
  let tin: string | null = null;
  let tinType: TaxProfile["tin_type"] = null;
  // Kept in one form, whatever way it was typed (the user, 2026-12-17: "Standardize SIN and GST number formatting for
  // storage and retrieval, for example by disallowing spaces between digits"): a SIN, SSN or ITIN as its 9 digits alone,
  // another country's number without spaces, in capitals.
  if (country === "CA") {
    tin = digits(input.tin);
    tinType = "sin";
    if (!tin) errors.tin = "Enter your Social Insurance Number.";
    else {
      const problem = sinProblem(tin);
      if (problem) errors.tin = problem;
    }
  } else if (country === "US") {
    tin = digits(input.tin);
    tinType = "ssn";
    if (!tin) errors.tin = "Enter your Social Security number or ITIN.";
    else if (!/^\d{9}$/.test(tin)) errors.tin = "An SSN or ITIN has 9 digits. Dashes and spaces are fine, but check for letters or a missing digit.";
    else if (!validSsn(tin)) errors.tin = "That isn’t a valid SSN or ITIN. Check the 9 digits and try again.";
  } else if (!noTin) {
    tin = (input.tin ?? "").replace(/\s+/g, "").toUpperCase();
    tinType = "ftin";
    if (!tin) errors.tin = "Enter your personal tax number, or tick the box if your country doesn’t issue one.";
    else if (!/^[A-Z0-9][A-Z0-9./-]{2,29}$/.test(tin)) errors.tin = "Enter the number as your tax office writes it: letters and numbers, with any dots or dashes it has.";
  }

  // GST/HST: most individuals aren't registered.
  const registered = input.gst === "registered";
  const gst = registered ? gstNumber(input.gstNumber ?? "") : null;
  if (input.gst !== "registered" && input.gst !== "none") errors.gst = "Choose whether you’re registered for GST/HST.";
  else if (registered && !gst)
    errors.gstNumber = looksLikeGstNumber(input.gstNumber ?? "")
      ? "That isn’t a GST/HST number: check the first 9 digits against your letter from the Canada Revenue Agency."
      : "Enter your GST/HST number: 9 digits, then RT and 4 more digits, like 123456789RT0001.";

  if (input.certify !== "on") errors.certify = "Tick the box to confirm your information.";
  if (Object.keys(errors).length) return { errors };
  return {
    ok: {
      values: {
        legal_name: `${first} ${last}`,
        first_name: first,
        last_name: last,
        country,
        street,
        city,
        region,
        post_code: post,
        tin_type: tin ? tinType : null,
        tin_last4: tin ? tin.replace(/[^A-Za-z0-9]/g, "").slice(-4).toUpperCase() : null,
        tin_country: country,
        ftin_not_required: tin ? 0 : 1,
        gst_number: gst,
        signed_name: `${first} ${last}`,
      },
      tin,
      birth,
    },
  };
}

/** Saves their tax information in place of any earlier form: the number and birth date sealed, when and where from kept. */
export async function saveSellerTax(expertId: string, c: Checked, ip: string | null) {
  const v = c.values;
  const now = nowIso();
  await run(
    `INSERT INTO tax_profiles (expert_id, form, form_version, legal_name, first_name, last_name, business_name, classification,
       llc_code, other_text, citizenship, country, street, city, region, post_code, mailing, tin_type, tin_sealed, tin_last4,
       tin_country, us_tin_sealed, ftin_not_required, birth_sealed, gst_number, backup_withholding, signed_name, signed_at,
       signed_ip, created_at, updated_at)
     VALUES (?, 'seller', ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, 0, ?, ?, ?, ?, ?)
     ON CONFLICT(expert_id) DO UPDATE SET form = excluded.form, form_version = excluded.form_version, legal_name = excluded.legal_name,
       first_name = excluded.first_name, last_name = excluded.last_name, business_name = NULL, classification = NULL,
       llc_code = NULL, other_text = NULL, citizenship = NULL, country = excluded.country, street = excluded.street,
       city = excluded.city, region = excluded.region, post_code = excluded.post_code, mailing = NULL,
       tin_type = excluded.tin_type, tin_sealed = excluded.tin_sealed, tin_last4 = excluded.tin_last4,
       tin_country = excluded.tin_country, us_tin_sealed = NULL, ftin_not_required = excluded.ftin_not_required,
       birth_sealed = excluded.birth_sealed, gst_number = excluded.gst_number, backup_withholding = 0,
       backup_cleared_at = NULL, backup_cleared_by = NULL, signed_name = excluded.signed_name,
       signed_at = excluded.signed_at, signed_ip = excluded.signed_ip, updated_at = excluded.updated_at`,
    expertId, SELLER_TAX_VERSION, v.legal_name, v.first_name, v.last_name, v.country, v.street, v.city, v.region, v.post_code,
    v.tin_type, c.tin ? seal(c.tin) : null, v.tin_last4, v.tin_country, v.ftin_not_required, seal(c.birth), v.gst_number,
    v.signed_name, now, ip, now, now,
  );
}

/**
 * An artist's tax information with the sealed parts opened, for the yearly returns our team files (admin: Cash flow ›
 * Tax returns). Never shown anywhere else.
 */
export async function openTaxProfile(expertId: string) {
  const p = await taxProfile(expertId);
  if (!p) return null;
  return { ...p, tin: p.tin_sealed ? unseal(p.tin_sealed) : null, birth: p.birth_sealed ? unseal(p.birth_sealed) : null };
}
