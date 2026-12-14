import "server-only";
import { one, run, nowIso } from "./db";
import { seal } from "./sealed";
import { isCountry, isUsState } from "./payout-countries";
import { W8BEN_VERSION, W9_VERSION } from "./tax-text";

// ---------------------------------------------------------------------------------------------
// An artist's tax details (the user, 2026-12-12: artists "provide accurate tax identification information"; they report
// and pay their own taxes). Given on the Payouts page before their first payout, as a substitute IRS form signed online:
// a W-9 for a US person, a W-8BEN for an individual who isn't one. Tax numbers and the date of birth are sealed
// (lib/sealed.ts); only the last four digits are kept readable, to show which number it is. Whether Blurbule must report
// what it pays (Form 1099-K), and sales tax, are for its accountant to settle.
// ---------------------------------------------------------------------------------------------

export type TaxProfile = {
  expert_id: string;
  form: "w9" | "w8ben";
  form_version: string;
  legal_name: string;
  business_name: string | null;
  classification: string | null;
  llc_code: string | null;
  other_text: string | null;
  citizenship: string | null;
  country: string;
  street: string;
  city: string;
  region: string | null;
  post_code: string;
  mailing: string | null;
  tin_type: "ssn" | "ein" | "ftin" | null;
  tin_sealed: string | null;
  tin_last4: string | null;
  us_tin_sealed: string | null;
  ftin_not_required: number;
  birth_sealed: string | null;
  /** They've been told by the IRS they're subject to backup withholding (item 2 crossed out): our team sorts it out first. */
  backup_withholding: number;
  signed_name: string;
  signed_at: string;
  signed_ip: string | null;
  created_at: string;
  updated_at: string;
};

export async function taxProfile(expertId: string) {
  return await one<TaxProfile>("SELECT * FROM tax_profiles WHERE expert_id = ?", expertId);
}

/** Their tax details are in, and nothing on them needs our team first: payouts can be sent. */
export async function taxReady(expertId: string) {
  return !!await one("SELECT 1 FROM tax_profiles WHERE expert_id = ? AND backup_withholding = 0", expertId);
}

/** "W-9, signed Dec 12, 2026: SSN ending 6789". */
export function taxWords(p: TaxProfile) {
  const signed = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(p.signed_at));
  const number = p.tin_last4 ? `${p.tin_type === "ein" ? "EIN" : p.tin_type === "ftin" ? "Foreign tax number" : "SSN"} ending ${p.tin_last4}` : "No foreign tax number";
  return `${p.form === "w9" ? "W-9" : "W-8BEN"}, signed ${signed}: ${number}`;
}

export type TaxInput = Record<string, string>;
export type TaxErrors = Record<string, string>;

const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const digits = (s: string | undefined) => (s ?? "").replace(/[\s-]/g, "");

/** A real-looking SSN or ITIN (the W-9 takes an ITIN in the SSN box): nine digits, none of the ranges never issued. */
function validSsn(n: string) {
  if (!/^\d{9}$/.test(n)) return false;
  const area = Number(n.slice(0, 3));
  const group = Number(n.slice(3, 5));
  const serial = Number(n.slice(5));
  if (n[0] === "9") return (group >= 50 && group <= 65) || (group >= 70 && group <= 88) || (group >= 90 && group <= 92) || group >= 94;
  return area !== 0 && area !== 666 && group !== 0 && serial !== 0;
}

/** An EIN: nine digits that don't start 00 (kept loose: turning away a real one would hold up someone's pay). */
const validEin = (n: string) => /^\d{9}$/.test(n) && !n.startsWith("00");

type Checked = { values: Omit<TaxProfile, "expert_id" | "created_at" | "updated_at" | "signed_at" | "signed_ip">; tin: string | null; usTin: string | null; birth: string | null };

/** The person's name as they sign: first and last, as their tax records have it. */
function checkName(name: string, errors: TaxErrors, field: string, person: boolean) {
  if (!name) errors[field] = "Enter the name, as your tax records have it.";
  else if (name.length > 100) errors[field] = "That’s too long for a name.";
  else if (person && (name.split(" ").length < 2 || /\d/.test(name))) errors[field] = "Enter your first and last name, as your tax records have it.";
}

/** A W-9's lines, checked, in words for the form. */
export function checkW9(input: TaxInput): { ok: Checked } | { errors: TaxErrors } {
  const errors: TaxErrors = {};
  const classification = input.classification ?? "";
  const person = classification === "individual";
  const legalName = clean(input.legalName);
  checkName(legalName, errors, "legalName", person);
  const businessName = clean(input.businessName) || null;
  if (businessName && businessName.length > 100) errors.businessName = "That’s too long for a business name.";
  if (!["individual", "c_corp", "s_corp", "partnership", "trust", "llc", "other"].includes(classification)) errors.classification = "Choose your federal tax classification.";
  const llcCode = classification === "llc" ? (input.llcCode ?? "") : null;
  if (classification === "llc" && !["C", "S", "P"].includes(llcCode ?? "")) errors.llcCode = "Choose the LLC’s tax classification: C, S or P.";
  const otherText = classification === "other" ? clean(input.otherText) : null;
  if (classification === "other" && !otherText) errors.otherText = "Say what your tax classification is.";
  const street = clean(input.street);
  if (!street) errors.street = "Enter your street address.";
  else if (street.length > 100) errors.street = "That’s too long. Keep it to the number, street and apartment or suite.";
  const city = clean(input.city);
  if (!city) errors.city = "Enter your city.";
  const state = (input.state ?? "").trim().toUpperCase();
  if (!isUsState(state)) errors.state = "Choose your state.";
  const zip = clean(input.zip);
  if (!/^\d{5}(-\d{4})?$/.test(zip)) errors.zip = "A ZIP code is 5 digits.";
  const tinType = input.tinType === "ein" ? "ein" : input.tinType === "ssn" ? "ssn" : null;
  const tin = digits(input.tin);
  if (!tinType) errors.tinType = "Choose a Social Security number or an Employer Identification Number.";
  else if (!tin) errors.tin = tinType === "ssn" ? "Enter your Social Security number (or ITIN)." : "Enter your EIN.";
  else if (!/^\d{9}$/.test(tin)) errors.tin = "It’s 9 digits.";
  else if (tinType === "ssn" ? !validSsn(tin) : !validEin(tin)) errors.tin = `That isn’t a valid ${tinType === "ssn" ? "Social Security number or ITIN" : "EIN"}. Check it and try again.`;
  const signedName = clean(input.signature);
  if (input.certify !== "on") errors.certify = "Tick the box to sign the certification.";
  if (!signedName) errors.signature = "Type your full name to sign.";
  else if (person && signedName.toLowerCase() !== legalName.toLowerCase()) errors.signature = "Type your name exactly as on line 1.";
  if (Object.keys(errors).length) return { errors };
  return {
    ok: {
      values: {
        form: "w9", form_version: W9_VERSION, legal_name: legalName, business_name: businessName, classification, llc_code: llcCode,
        other_text: otherText, citizenship: null, country: "US", street, city, region: state, post_code: zip, mailing: null,
        tin_type: tinType, tin_sealed: null, tin_last4: tin.slice(-4), us_tin_sealed: null, ftin_not_required: 0, birth_sealed: null,
        backup_withholding: input.backup === "on" ? 1 : 0, signed_name: signedName,
      },
      tin,
      usTin: null,
      birth: null,
    },
  };
}

/** A W-8BEN's lines, checked, in words for the form. */
export function checkW8ben(input: TaxInput, now = new Date()): { ok: Checked } | { errors: TaxErrors } {
  const errors: TaxErrors = {};
  const legalName = clean(input.legalName);
  checkName(legalName, errors, "legalName", true);
  const citizenship = (input.citizenship ?? "").trim().toUpperCase();
  if (citizenship === "US") errors.citizenship = "US citizens fill in a W-9 instead: choose “Yes” above.";
  else if (!isCountry(citizenship)) errors.citizenship = "Choose your country of citizenship.";
  const country = (input.country ?? "").trim().toUpperCase();
  if (country === "US") errors.country = "If you live in the United States, you may be a US person for tax: check with a tax adviser, and choose “Yes” above if you are.";
  else if (!isCountry(country)) errors.country = "Choose the country you live in.";
  const street = clean(input.street);
  if (!street) errors.street = "Enter your street address.";
  else if (/\b(p\.?\s?o\.?\s?box|post office box|in care of|c\/o)\b/i.test(street)) errors.street = "Use your home address, not a P.O. box or in-care-of address.";
  else if (street.length > 100) errors.street = "That’s too long. Keep it to the number, street and apartment.";
  const city = clean(input.city);
  if (!city) errors.city = "Enter your city or town.";
  const region = clean(input.region) || null;
  const postCode = clean(input.postCode);
  if (postCode.length > 12) errors.postCode = "That’s too long for a postcode.";
  const mailing = clean(input.mailing) || null;
  if (mailing && mailing.length > 200) errors.mailing = "That’s too long. Keep it to the address itself.";
  const usTin = digits(input.usTin) || null;
  if (usTin && !validSsn(usTin)) errors.usTin = "That isn’t a valid SSN or ITIN. Leave it empty if you don’t have one.";
  const notRequired = input.ftinNotRequired === "on";
  const ftin = clean(input.ftin);
  if (!notRequired && !ftin) errors.ftin = "Enter your tax number from the country you live in, or tick the box if your country doesn’t require one.";
  else if (ftin && !/^[A-Za-z0-9][A-Za-z0-9 ./-]{2,29}$/.test(ftin)) errors.ftin = "Enter the number as your tax office writes it: letters, numbers, spaces, dots or dashes.";
  const birth = (input.birthDate ?? "").trim();
  const born = /^\d{4}-\d{2}-\d{2}$/.test(birth) ? new Date(`${birth}T00:00:00Z`) : null;
  const age = born ? (now.getTime() - born.getTime()) / (365.25 * 86_400_000) : NaN;
  if (!born || Number.isNaN(born.getTime())) errors.birthDate = "Enter your date of birth.";
  else if (age < 18 || age > 120) errors.birthDate = "Check your date of birth: you need to be 18 or older to use Blurbule.";
  const signedName = clean(input.signature);
  if (input.certify !== "on") errors.certify = "Tick the box to sign the certification.";
  if (input.capacity !== "on") errors.capacity = "Tick the box to confirm you can sign for the person on line 1.";
  if (!signedName) errors.signature = "Type your full name to sign.";
  if (Object.keys(errors).length) return { errors };
  return {
    ok: {
      values: {
        form: "w8ben", form_version: W8BEN_VERSION, legal_name: legalName, business_name: null, classification: null, llc_code: null,
        other_text: null, citizenship, country, street, city, region, post_code: postCode, mailing, tin_type: ftin ? "ftin" : null,
        tin_sealed: null, tin_last4: ftin ? ftin.replace(/[^A-Za-z0-9]/g, "").slice(-4) : null, us_tin_sealed: null,
        ftin_not_required: notRequired && !ftin ? 1 : 0, birth_sealed: null, backup_withholding: 0, signed_name: signedName,
      },
      tin: ftin || null,
      usTin,
      birth,
    },
  };
}

/** Saves their signed form in place of any earlier one: the numbers sealed, the time and where it was signed from kept. */
export async function saveTaxProfile(expertId: string, c: Checked, ip: string | null) {
  const v = c.values;
  const now = nowIso();
  await run(
    `INSERT INTO tax_profiles (expert_id, form, form_version, legal_name, business_name, classification, llc_code, other_text,
       citizenship, country, street, city, region, post_code, mailing, tin_type, tin_sealed, tin_last4, us_tin_sealed,
       ftin_not_required, birth_sealed, backup_withholding, signed_name, signed_at, signed_ip, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(expert_id) DO UPDATE SET form = excluded.form, form_version = excluded.form_version, legal_name = excluded.legal_name,
       business_name = excluded.business_name, classification = excluded.classification, llc_code = excluded.llc_code,
       other_text = excluded.other_text, citizenship = excluded.citizenship, country = excluded.country, street = excluded.street,
       city = excluded.city, region = excluded.region, post_code = excluded.post_code, mailing = excluded.mailing,
       tin_type = excluded.tin_type, tin_sealed = excluded.tin_sealed, tin_last4 = excluded.tin_last4,
       us_tin_sealed = excluded.us_tin_sealed, ftin_not_required = excluded.ftin_not_required, birth_sealed = excluded.birth_sealed,
       backup_withholding = excluded.backup_withholding, signed_name = excluded.signed_name, signed_at = excluded.signed_at,
       signed_ip = excluded.signed_ip, updated_at = excluded.updated_at`,
    expertId, v.form, v.form_version, v.legal_name, v.business_name, v.classification, v.llc_code, v.other_text, v.citizenship,
    v.country, v.street, v.city, v.region, v.post_code, v.mailing, v.tin_type, c.tin ? seal(c.tin) : null, v.tin_last4,
    c.usTin ? seal(c.usTin) : null, v.ftin_not_required, c.birth ? seal(c.birth) : null, v.backup_withholding, v.signed_name,
    now, ip, now, now,
  );
}
