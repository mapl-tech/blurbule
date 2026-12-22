import "server-only";
import { one, run, nowIso } from "./db";
import { createRecipient, WiseError, type Recipient } from "./wise";
import { isCountry } from "./payout-countries";
import { CA_PROVINCES, caPostalCode } from "./tax-text";
import {
  AU_STATES,
  CHECK_WORDS,
  CHECKS,
  LATIN,
  LOCAL_ROUTES,
  NO_POSTCODE,
  PAYOUT_US_STATES,
  currencyName,
  tidyField,
  type RouteField,
} from "./payout-routes";
import { bankNamed } from "./payout-banks";

// Where an artist is paid (the Payouts page; the user, 2026-12-12): account details Wise sends their share to. A US bank
// account; for artists without one, the US dollar account details of a Wise account ("wise is an option for people
// without any option"); or (2026-12-15) a bank account in their own currency, which Wise changes their earnings into at
// the mid-market rate (lib/payout-routes.ts). Anyone can choose any of the three, wherever they live. Nothing is ever
// taken from the account: what an artist owes goes to their saved card, or comes off their future earnings, and they're
// told so as they choose. The full account number goes to Wise once, which keeps it with the recipient it makes;
// Blurbule keeps only its last four characters, to show which account it is, and for an account in another currency
// the bank's own codes (as it keeps a US account's routing number).

export type PayoutMethod = "bank" | "wise" | "local";

export type PayoutAccount = {
  expert_id: string;
  /** A US bank account, a Wise account's US dollar details, or a bank account in another currency. */
  method: PayoutMethod;
  holder_name: string;
  /** A US account's routing number; '' for an account in another currency. */
  routing_number: string;
  account_last4: string;
  /** A US account's type ('checking' for a Wise account), or a Canadian one's; 'checking' for other currencies. */
  account_type: "checking" | "savings";
  country: string;
  state: string | null;
  city: string;
  street: string;
  post_code: string;
  wise_recipient_id: string;
  /** Their bank sent a payout back: nothing more is sent until they save their details again. */
  returned_at: string | null;
  /** Wise refused to send a payout to it (its details, most likely): the same until they save them again. */
  refused_at: string | null;
  created_at: string;
  updated_at: string;
  /** 'USD', or the currency of a bank account Wise pays in its own currency. */
  currency: string;
  /** For an account in another currency: what's shown back of its details (KeptBank, as JSON). */
  bank_details: string | null;
};

/** What's kept of an account in another currency, besides the last four of its number: Wise's type, and the bank. */
export type KeptBank = {
  type: string;
  /** The details that say which bank it's at (a BSB, a sort code, the bank chosen…), by Wise's names for them. */
  fields: Record<string, string>;
  /** The bank's name, when they chose it from Wise's list. */
  bankName?: string;
};

export async function payoutAccount(expertId: string) {
  return await one<PayoutAccount>("SELECT * FROM payout_accounts WHERE expert_id = ?", expertId);
}

/**
 * Why nothing is sent to an account until the artist saves it again: their bank sent a payout back, or Wise refused one.
 * Only what happened since they last saved it counts.
 */
export function accountProblem(a: Pick<PayoutAccount, "returned_at" | "refused_at" | "updated_at">): "returned" | "refused" | null {
  if (a.returned_at && a.returned_at >= a.updated_at) return "returned";
  if (a.refused_at && a.refused_at >= a.updated_at) return "refused";
  return null;
}

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * "Checking account ending 6789", "Wise account ending 6789", "Canadian dollar account ending 6789" or "Euro account
 * ending 1234", as payouts and emails name it.
 */
export const accountWords = (a: { method?: string | null; account_type?: string | null; account_last4: string; currency?: string | null }) =>
  `${
    a.method === "local" && a.currency && a.currency !== "USD"
      ? upperFirst(currencyName(a.currency))
      : a.method === "wise"
        ? "Wise"
        : a.account_type === "savings"
          ? "Savings"
          : "Checking"
  } account ending ${a.account_last4}`;

/**
 * An account's name inside a sentence: "your checking account ending 6789" and "your euro account ending 1234", but
 * names keep their capitals: "Wise", "Canadian dollar", "UAE dirham", and "US bank account" keeps its "US".
 */
export const inSentence = (words: string) => (/^(Checking|Savings|Euro)\b/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words);

/** Which bank an account in another currency is at, from what's kept of it: "Access Bank", "BSB code 062000". */
export function bankWords(a: Pick<PayoutAccount, "method" | "currency" | "bank_details">): string | null {
  if (a.method !== "local" || !a.bank_details) return null;
  let kept: KeptBank;
  try {
    kept = JSON.parse(a.bank_details) as KeptBank;
  } catch {
    return null;
  }
  if (kept.bankName) return kept.bankName;
  const parts = (LOCAL_ROUTES[a.currency]?.fields ?? [])
    .filter((f) => f.keep && !f.options && !f.bank && kept.fields?.[f.key])
    .map((f, i) => `${i ? labelInSentence(f.label) : f.label} ${kept.fields[f.key]}`);
  return parts.join(", ") || null;
}

/**
 * Whether a US routing number (ABA) is real-looking: nine digits whose weighted sum is a multiple of ten
 * (3, 7, 1, repeated), which catches nearly every mistyped one.
 */
export function validRouting(routing: string) {
  if (!/^\d{9}$/.test(routing)) return false;
  const d = routing.split("").map(Number);
  const sum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
  return sum % 10 === 0;
}

/**
 * What the form sends, by field name: method, currency, holderName; for a US account routingNumber, accountNumber,
 * accountNumberAgain and accountType; for one in another currency its details as "d_" + Wise's name for each
 * ("d_IBAN", "d_accountNumber", and "d_accountNumber_again" where it's typed twice); then country, state, city, street
 * and postCode.
 */
export type AccountForm = Record<string, string>;

/** An account checked and ready for Wise: what's kept of it, and the recipient Wise is given (the whole number). */
export type NewAccount = {
  method: PayoutMethod;
  /** 'USD', or the currency of a bank account in another currency. */
  currency: string;
  holderName: string;
  /** '' for an account in another currency. */
  routingNumber: string;
  accountType: "checking" | "savings";
  country: string;
  state: string | null;
  city: string;
  street: string;
  postCode: string;
  last4: string;
  /** For an account in another currency: its bank, shown back to the artist. */
  bank: KeptBank | null;
  recipient: Recipient;
};

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const letters = (w: string) => w.replace(/[^\p{L}]/gu, "").length;
/** "account number", but "BSB code" and "IBAN" keep their capitals. */
const labelInSentence = (label: string) => (/^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1));
const lowerFirst = (s: string) => (/^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/** What a detail that isn't the right shape gets told: "A BSB code is 6 digits, like 062-000." */
function shapeWords(f: RouteField) {
  const hint = f.hint.split(/(?<=\.)\s/)[0];
  if (f.check === "iban") return `Check the IBAN: ${lowerFirst(hint)}`;
  const label = labelInSentence(f.label);
  return `${/^[AEIOU]/i.test(label) ? "An" : "A"} ${label} is ${lowerFirst(hint)}`;
}

/** The state, province or territory list Wise needs with an address in the US, Canada and Australia. */
const STATES: Record<string, { list: Record<string, string>; ask: string }> = {
  US: { list: PAYOUT_US_STATES, ask: "Choose your state." },
  CA: { list: CA_PROVINCES, ask: "Choose your province or territory." },
  AU: { list: AU_STATES, ask: "Choose your state or territory." },
};

/** Checks what was typed, field by field, in words for the form. The account, ready for Wise, when it's all right. */
export async function checkAccount(form: AccountForm): Promise<{ account: NewAccount } | { errors: Record<string, string> }> {
  const f = (k: string) => (typeof form[k] === "string" ? form[k] : "");
  const errors: Record<string, string> = {};
  // A bank account in US dollars is a US account, whichever way the form put it (2026-12-15: one "bank account" choice).
  const usd = f("currency").trim().toUpperCase() === "USD";
  const asked = f("method");
  const method: PayoutMethod | null =
    asked === "bank" || (asked === "local" && usd) ? "bank" : asked === "wise" ? "wise" : asked === "local" ? "local" : null;
  if (!method) errors.method = "Choose where we send your earnings.";
  const local = method === "local";
  const currency = local ? f("currency").trim().toUpperCase() : "USD";
  const route = local ? LOCAL_ROUTES[currency] : undefined;
  if (local && !route) errors.currency = "Choose your account’s currency.";

  // The account holder: their first and last names of 2 letters or more; a middle initial ("J" or "J.") is fine between
  // them. In Latin letters, as Wise needs (accents are fine), and no longer than Wise takes for the currency.
  const holderName = clean(f("holderName"));
  const words = holderName.split(" ");
  const longest = Math.min(70, route?.holderMax ?? 70);
  if (!holderName) errors.holderName = "Enter the name on the account.";
  else if (/\d/.test(holderName)) errors.holderName = "A name can’t have numbers in it.";
  else if (words.length < 2 || words.some((w, i) => letters(w) < 2 && (i === 0 || i === words.length - 1 || !/^\p{L}\.?$/u.test(w)))) {
    errors.holderName = "Enter the account holder’s first and last name, as the bank has them.";
  } else if (!new RegExp(route?.holderPattern ?? LATIN).test(holderName)) {
    errors.holderName = "Wise needs the name in Latin letters (A to Z; accents like é are fine). Write it the way your bank does in Latin letters.";
  } else if (holderName.length > longest) {
    errors.holderName = route
      ? `Wise takes ${longest} characters at most for the name on a ${currencyName(currency)} account. Leave out a middle name, or use its first letter.`
      : `That’s too long: ${longest} characters at most. Leave out a middle name, or use its first letter.`;
  }

  // The account itself.
  let routingNumber = "";
  let accountType: "checking" | "savings" = "checking";
  let last4 = "";
  let bank: KeptBank | null = null;
  const details: Record<string, string> = {};
  if (method === "bank" || method === "wise") {
    routingNumber = f("routingNumber").replace(/[\s-]/g, "");
    if (!routingNumber) errors.routingNumber = "Enter the 9-digit routing number.";
    else if (!/^\d{9}$/.test(routingNumber)) errors.routingNumber = "A routing number is 9 digits.";
    else if (!validRouting(routingNumber)) errors.routingNumber = `That isn’t a valid routing number. Check it against your ${method === "wise" ? "Wise account details" : "bank’s"}.`;
    const accountNumber = f("accountNumber").replace(/[\s-]/g, "");
    if (!accountNumber) errors.accountNumber = "Enter the account number.";
    else if (!/^\d{4,17}$/.test(accountNumber)) errors.accountNumber = "An account number is 4 to 17 digits.";
    else if (accountNumber !== f("accountNumberAgain").replace(/[\s-]/g, "")) errors.accountNumberAgain = "The two account numbers don’t match.";
    // Wise's US dollar details are a checking account.
    const type = method === "wise" ? "checking" : f("accountType") === "savings" ? "savings" : f("accountType") === "checking" ? "checking" : null;
    if (!type) errors.accountType = "Choose checking or savings.";
    accountType = type ?? "checking";
    Object.assign(details, { abartn: routingNumber, accountNumber, accountType: accountType === "savings" ? "SAVINGS" : "CHECKING" });
    last4 = accountNumber.slice(-4);
  } else if (route) {
    const kept: Record<string, string> = {};
    let bankName: string | undefined;
    for (const field of route.fields) {
      const name = `d_${field.key}`;
      const value = tidyField(field, f(name));
      if (field.options) {
        if (!field.options.some(([v]) => v === value)) {
          errors[name] = `Choose ${field.options.map(([, l]) => l.toLowerCase()).join(" or ")}.`;
          continue;
        }
      } else if (field.bank) {
        bankName = value ? ((await bankNamed(currency, value)) ?? undefined) : undefined;
        if (!bankName) {
          errors[name] = value ? "Choose your bank from the list." : "Choose your bank.";
          continue;
        }
      } else if (!value) {
        errors[name] = `Enter the ${labelInSentence(field.label)}.`;
        continue;
      } else if (!new RegExp(field.pattern).test(value)) {
        errors[name] = shapeWords(field);
        continue;
      } else if (field.check && !CHECKS[field.check](value)) {
        errors[name] = CHECK_WORDS[field.check];
        continue;
      } else if (field.check === "iban" && route.ibanCountries && !route.ibanCountries.includes(value.slice(0, 2))) {
        const starts = route.ibanCountries.join(" or ");
        errors[name] = `A ${currencyName(currency)} account’s IBAN starts with ${starts}. For an account in another country, choose its own currency, or euros for one in the euro area.`;
        continue;
      }
      // The account number is typed twice, unless check digits already catch a mistyped one (an IBAN, a CLABE, a CBU).
      if (field.account && !field.check && value !== tidyField(field, f(`${name}_again`))) {
        errors[`${name}_again`] = "The two account numbers don’t match.";
      }
      details[field.key] = value;
      if (field.account) last4 = value.slice(-4);
      if (field.keep && !field.secret) kept[field.key] = value;
      if (field.key === "accountType" && value === "SAVING") accountType = "savings";
    }
    bank = { type: route.type, fields: kept, ...(bankName ? { bankName } : {}) };
  }

  // Where the account holder lives: Wise asks for it with every account. A state or province where Wise needs one (the
  // US, Canada and Australia), and a postcode except where there are none.
  const country = f("country").trim().toUpperCase();
  if (!isCountry(country)) errors.country = "Choose the country you live in.";
  const states = STATES[country];
  const stateCode = f("state").trim().toUpperCase();
  if (states && !Object.hasOwn(states.list, stateCode)) errors.state = states.ask;
  const state = states ? stateCode : null;
  const city = clean(f("city"));
  if (!city) errors.city = "Enter your city or town.";
  else if (city.length > 60) errors.city = "That’s too long for a city.";
  const street = clean(f("street"));
  if (!street) errors.street = "Enter your street address.";
  else if (street.length > 100) errors.street = "That’s too long. Keep it to the first line of your address.";
  let postCode = clean(f("postCode")).toUpperCase();
  if (!postCode) {
    if (!NO_POSTCODE.has(country)) errors.postCode = country === "US" ? "Enter your ZIP code." : country === "CA" ? "Enter your postal code." : "Enter your postcode.";
  } else if (country === "US" && !/^\d{5}(-\d{4})?$/.test(postCode)) errors.postCode = "A ZIP code is 5 digits.";
  else if (country === "CA") {
    const code = caPostalCode(postCode);
    if (code) postCode = code;
    else errors.postCode = "A Canadian postal code looks like K1A 0B1.";
  } else if (postCode.length > 12) errors.postCode = "That’s too long for a postcode.";

  if (Object.keys(errors).length || !method) return { errors };
  return {
    account: {
      method,
      currency,
      holderName,
      routingNumber,
      accountType,
      country,
      state,
      city,
      street,
      postCode,
      last4,
      bank,
      recipient: {
        currency,
        type: route?.type ?? "aba",
        holderName,
        details,
        address: { country, state, city, firstLine: street, postCode: postCode || null },
      },
    },
  };
}

/**
 * An account Wise has made a recipient for, as Blurbule keeps it until it's confirmed and saved: the last four of the
 * number, never the whole of it. Links sent before 2026-12-15 have no currency or bank: a US account.
 */
export type StoredAccount = {
  method: PayoutMethod;
  currency?: string;
  holderName: string;
  routingNumber: string;
  accountType: "checking" | "savings";
  country: string;
  state: string | null;
  city: string;
  street: string;
  postCode: string;
  last4: string;
  bank?: KeptBank | null;
  recipientId: string;
};

/**
 * Gives an artist's account details to Wise, which makes a recipient for them and keeps the full account number. A
 * refused account is never saved. What's kept of it comes back, ready for storePayoutAccount once the artist has
 * confirmed it from their email (lib/confirmations.ts).
 */
export async function makeRecipient(expertId: string, a: NewAccount): Promise<{ account: StoredAccount } | { error: string }> {
  const { recipient, ...kept } = a;
  try {
    const recipientId = await createRecipient(recipient);
    return { account: { ...kept, recipientId } };
  } catch (err) {
    console.error(`[payout account] Wise didn't take the account details of artist ${expertId}.`, err);
    if (err instanceof WiseError && !err.retry) {
      return { error: `Wise didn’t accept these details: ${err.message.replace(/\.$/, "")}. Check them and try again.` };
    }
    return { error: "Wise couldn’t be reached just now, so nothing was saved. Try again in a minute." };
  }
}

/**
 * Saves an artist's account. Replaces the account they had; payouts already on their way still go to the old one.
 * Shares Blurbule was holding because they had no account are sent on the next run (lib/payouts.ts).
 */
export async function storePayoutAccount(expertId: string, a: StoredAccount) {
  const now = nowIso();
  const local = a.method === "local" && !!a.currency && a.currency !== "USD";
  await run(
    `INSERT INTO payout_accounts (expert_id, method, holder_name, routing_number, account_last4, account_type, country, state, city, street,
       post_code, wise_recipient_id, currency, bank_details, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(expert_id) DO UPDATE SET method = excluded.method, holder_name = excluded.holder_name, routing_number = excluded.routing_number,
       account_last4 = excluded.account_last4, account_type = excluded.account_type, country = excluded.country,
       state = excluded.state, city = excluded.city, street = excluded.street, post_code = excluded.post_code,
       wise_recipient_id = excluded.wise_recipient_id, currency = excluded.currency, bank_details = excluded.bank_details,
       returned_at = NULL, refused_at = NULL, updated_at = excluded.updated_at`,
    expertId, local ? "local" : a.method === "wise" ? "wise" : "bank", a.holderName, a.routingNumber, a.last4, a.accountType, a.country,
    a.state ?? null, a.city, a.street, a.postCode, a.recipientId, local ? a.currency : "USD", local && a.bank ? JSON.stringify(a.bank) : null, now, now,
  );
}
