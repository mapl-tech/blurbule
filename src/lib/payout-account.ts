import "server-only";
import { one, run, nowIso } from "./db";
import { createRecipient, WiseError, type UsAccount } from "./wise";
import { isCountry, isUsState } from "./payout-countries";

// Where an artist is paid (the Payouts page; the user, 2026-12-12): US account details, which Wise sends their share
// to. A US bank account, or, for artists without one, the US dollar account details of a Wise account ("wise is an
// option for people without any option"). Nothing is ever taken from either: what an artist owes goes to their saved
// card, or comes off their future earnings, and they're told so as they choose. The full account number goes to Wise
// once, which keeps it with the recipient it makes; Blurbule keeps only the last four digits, to show which account it is.

export type PayoutAccount = {
  expert_id: string;
  /** A US bank account, or a Wise account's US dollar details. */
  method: "bank" | "wise";
  holder_name: string;
  routing_number: string;
  account_last4: string;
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

/** "Checking account ending 6789", or "Wise account ending 6789", as payouts and emails name it. */
export const accountWords = (a: Pick<PayoutAccount, "account_type" | "account_last4"> & { method?: string | null }) =>
  `${a.method === "wise" ? "Wise" : a.account_type === "savings" ? "Savings" : "Checking"} account ending ${a.account_last4}`;

/** An account's name inside a sentence: "your checking account ending 6789", but always "Wise", and "US bank account" keeps its "US". */
export const inSentence = (words: string) =>
  words.startsWith("Wise") || /^[A-Z]{2}/.test(words) ? words : words.charAt(0).toLowerCase() + words.slice(1);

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

export type AccountInput = {
  method: string;
  holderName: string;
  routingNumber: string;
  accountNumber: string;
  accountNumberAgain: string;
  accountType: string;
  country: string;
  state: string;
  city: string;
  street: string;
  postCode: string;
};

export type FieldErrors = Partial<Record<keyof AccountInput, string>>;

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const letters = (w: string) => w.replace(/[^\p{L}]/gu, "").length;

/** Checks what was typed, field by field, in words for the form. The details to send to Wise when it's all right. */
export function checkAccount(input: AccountInput): { account: UsAccount; method: "bank" | "wise" } | { errors: FieldErrors } {
  const errors: FieldErrors = {};
  const method = input.method === "wise" ? "wise" : input.method === "bank" ? "bank" : null;
  if (!method) errors.method = "Choose a US bank account or a Wise account.";
  const holderName = clean(input.holderName);
  const words = holderName.split(" ");
  if (!holderName) errors.holderName = "Enter the name on the account.";
  else if (/\d/.test(holderName)) errors.holderName = "A name can’t have numbers in it.";
  // First and last names of 2 letters or more; a middle initial ("J" or "J.") is fine between them.
  else if (
    words.length < 2 ||
    words.some((w, i) => letters(w) < 2 && (i === 0 || i === words.length - 1 || !/^\p{L}\.?$/u.test(w))) ||
    holderName.length > 70
  ) {
    errors.holderName = "Enter the account holder’s first and last name, as the bank has them.";
  }
  const routingNumber = input.routingNumber.replace(/[\s-]/g, "");
  if (!routingNumber) errors.routingNumber = "Enter the 9-digit routing number.";
  else if (!/^\d{9}$/.test(routingNumber)) errors.routingNumber = "A routing number is 9 digits.";
  else if (!validRouting(routingNumber)) errors.routingNumber = `That isn’t a valid routing number. Check it against your ${method === "wise" ? "Wise account details" : "bank’s"}.`;
  const accountNumber = input.accountNumber.replace(/[\s-]/g, "");
  if (!accountNumber) errors.accountNumber = "Enter the account number.";
  else if (!/^\d{4,17}$/.test(accountNumber)) errors.accountNumber = "An account number is 4 to 17 digits.";
  else if (accountNumber !== input.accountNumberAgain.replace(/[\s-]/g, "")) errors.accountNumberAgain = "The two account numbers don’t match.";
  // Wise's US dollar details are a checking account.
  const accountType = method === "wise" ? "checking" : input.accountType === "savings" ? "savings" : input.accountType === "checking" ? "checking" : null;
  if (!accountType) errors.accountType = "Choose checking or savings.";
  const country = input.country.trim().toUpperCase();
  if (!isCountry(country)) errors.country = "Choose the country you live in.";
  const state = input.state.trim().toUpperCase();
  if (country === "US" && !isUsState(state)) errors.state = "Choose your state.";
  const city = clean(input.city);
  if (!city) errors.city = "Enter your city or town.";
  else if (city.length > 60) errors.city = "That’s too long for a city.";
  const street = clean(input.street);
  if (!street) errors.street = "Enter your street address.";
  else if (street.length > 100) errors.street = "That’s too long. Keep it to the first line of your address.";
  const postCode = clean(input.postCode).toUpperCase();
  if (!postCode) errors.postCode = country === "US" ? "Enter your ZIP code." : "Enter your postcode.";
  else if (country === "US" && !/^\d{5}(-\d{4})?$/.test(postCode)) errors.postCode = "A ZIP code is 5 digits.";
  else if (postCode.length > 12) errors.postCode = "That’s too long for a postcode.";
  if (Object.keys(errors).length) return { errors };
  return {
    method: method!,
    account: {
      holderName,
      routingNumber,
      accountNumber,
      accountType: accountType!,
      country,
      state: country === "US" ? state : null,
      city,
      street,
      postCode,
    },
  };
}

/** An account Wise has made a recipient for, as Blurbule keeps it: the last four digits, never the whole number. */
export type StoredAccount = Omit<UsAccount, "accountNumber"> & { method: "bank" | "wise"; last4: string; recipientId: string };

/**
 * Gives an artist's account details to Wise, which makes a recipient for them and keeps the full account number. A
 * refused account is never saved. What's kept of it comes back, ready for storePayoutAccount once the artist has
 * confirmed it from their email (lib/confirmations.ts).
 */
export async function makeRecipient(expertId: string, a: UsAccount, method: "bank" | "wise" = "bank"): Promise<{ account: StoredAccount } | { error: string }> {
  try {
    const recipientId = await createRecipient(a);
    const { accountNumber, ...rest } = a;
    return { account: { ...rest, method, last4: accountNumber.slice(-4), recipientId } };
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
  await run(
    `INSERT INTO payout_accounts (expert_id, method, holder_name, routing_number, account_last4, account_type, country, state, city, street,
       post_code, wise_recipient_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(expert_id) DO UPDATE SET method = excluded.method, holder_name = excluded.holder_name, routing_number = excluded.routing_number,
       account_last4 = excluded.account_last4, account_type = excluded.account_type, country = excluded.country,
       state = excluded.state, city = excluded.city, street = excluded.street, post_code = excluded.post_code,
       wise_recipient_id = excluded.wise_recipient_id, returned_at = NULL, refused_at = NULL, updated_at = excluded.updated_at`,
    expertId, a.method, a.holderName, a.routingNumber, a.last4, a.accountType, a.country, a.state ?? null, a.city,
    a.street, a.postCode, a.recipientId, now, now,
  );
}
