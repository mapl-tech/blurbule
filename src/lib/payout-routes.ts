// Paying artists in their own currency (the user, 2026-12-15: "implement this and allow people the option if they prefer
// wise account to receive usd"; pasted: "Wise converts your USD at the mid-market rate (for a small upfront conversion
// fee) and pays out via that country's local banking network"). Each currency here is one Wise pays to a bank account
// through the local network, with the details Wise asks for (its account-requirements, read 2026-12-15) and its rules
// for each, which the form and the server both check. The artist pays Wise's fee, which comes off each payout.
//
// Left out: currencies Wise pays only by SWIFT (JMD, TTD, BBD, BSD, HTG, DOP, SAR, QAR, PEN), and those that need more
// than a bank account (JPY: a branch list; BRL: a CPF number; KRW: a date of birth; CLP: a RUT; COP: an ID document;
// ZAR: an email and date of birth). Artists there choose US dollars: a bank account at a US bank, or a Wise account.
//
// No imports, so the form and the server share it.

/** One detail of the account, as Wise names it in the recipient's details. */
export type RouteField = {
  key: string;
  label: string;
  hint: string;
  /** What it must look like, whole, once tidied (Wise's own rule). */
  pattern: string;
  /** Spaces and dashes come out before it's checked and sent. */
  compact?: boolean;
  /** Letters made capitals. */
  upper?: boolean;
  /** The account itself: only its last four characters are kept. Typed twice, unless check digits catch a mistyped one. */
  account?: boolean;
  /** Check digits that catch nearly every mistyped number. */
  check?: "iban" | "clabe" | "cbu" | "cuit";
  /** Sent to Wise once and never kept (a tax number). */
  secret?: boolean;
  /** Kept with the account, to show which bank it's at (a bank code, a branch number). Never the account number. */
  keep?: boolean;
  /** Chosen from Wise's list of banks (payout-banks: the route handler, with a saved copy). */
  bank?: boolean;
  /** A choice of a few, as radio buttons. */
  options?: [value: string, label: string][];
  numeric?: boolean;
  maxLength?: number;
};

export type LocalRoute = {
  currency: string;
  /** "Canadian dollar": "Canadian dollar account ending 6789". */
  name: string;
  /** "Canadian dollars": "Paid in Canadian dollars". */
  plural: string;
  /** Wise's recipient type for the local network. */
  type: string;
  fields: RouteField[];
  /** Where to find the details, when it helps. */
  note?: string;
  /** The longest name Wise takes for the account holder (ours is 70 at most). */
  holderMax: number;
  /** Wise's rule for the account holder's name: Latin letters. */
  holderPattern: string;
  /** For an IBAN: the countries an account in this currency can be in (its first two letters). */
  ibanCountries?: string[];
  /**
   * Wise's fee for a payout paid from a US dollar balance, in US cents: fixed + percent of the amount (its public
   * quotes, 2026-12-15, at $20, $50 and $100). What the stand-in charges, and how small a payout can be (payouts.ts).
   */
  fee: [fixedCents: number, percent: number];
  /** US$1 in this currency (Wise's mid-market rate, 2026-12-15), for the stand-in. */
  rate: number;
};

// Wise's rules for the account holder's name. LATIN is the one for US dollar accounts too.
export const LATIN = "^[0-9A-Za-zÀ-ÖØ-öø-ÿ-_()'’*,.%#^@&/{}~<>+$\"\\[\\]\\\\ ]+$";
const LATIN_EXTENDED = "^[0-9A-Za-zÀ-ÖØ-öø-ÿĀ-ž-_()'’*,.%#^@&/\\-?:{}~<>+$\"\\[\\]\\\\ ]+$";
const PRINTABLE_LATIN = "^[\\x20-\\x7EÀ-ÖØ-öø-ÿ’]+$";
const ASCII_NAME = "^[A-Za-z0-9 @'/&()\\-_,\\\\.*\\[\\]:#+!\";$%^{}~]+$";
const TURKISH = "^[A-Za-z0-9âçğıİîöşüûÂÇĞIİÎÖŞÜÛ0-9-_()'*,. ]+$";

const accountNumber = (pattern: string, hint: string, more: Partial<RouteField> = {}): RouteField => ({
  key: "accountNumber",
  label: "Account number",
  hint,
  pattern,
  compact: true,
  account: true,
  numeric: true,
  maxLength: 40,
  ...more,
});

const bankChoice = (key: "bankCode" | "swiftCode" = "bankCode"): RouteField => ({
  key,
  label: "Bank",
  hint: "",
  pattern: "^.{1,40}$",
  bank: true,
  keep: true,
});

const iban = (pattern = "^[A-Z]{2}[A-Z0-9]{12,40}$", example = "DE89 3704 0044 0532 0130 00"): RouteField => ({
  key: "IBAN",
  label: "IBAN",
  hint: `It starts with two letters for your bank’s country, like ${example}.`,
  pattern,
  compact: true,
  upper: true,
  account: true,
  check: "iban",
  maxLength: 50,
});

/** An IBAN currency: Wise's "iban" recipient. */
const ibanRoute = (
  currency: string,
  name: string,
  plural: string,
  countries: string[] | undefined,
  example: string,
  fee: [number, number],
  rate: number,
  holderMax = 140,
): LocalRoute => ({
  currency, name, plural, type: "iban", fields: [iban(undefined, example)], holderMax, holderPattern: currency === "EUR" ? LATIN_EXTENDED : LATIN,
  ibanCountries: countries, fee, rate,
});

const selectRoute = (
  currency: string,
  name: string,
  plural: string,
  type: string,
  number: RouteField,
  fee: [number, number],
  rate: number,
  opts: { key?: "bankCode" | "swiftCode"; holderMax?: number; holderPattern?: string } = {},
): LocalRoute => ({
  currency, name, plural, type, fields: [bankChoice(opts.key), number], holderMax: opts.holderMax ?? 140, holderPattern: opts.holderPattern ?? LATIN, fee, rate,
});

export const LOCAL_ROUTES: Record<string, LocalRoute> = {
  AUD: {
    currency: "AUD", name: "Australian dollar", plural: "Australian dollars", type: "australian",
    fields: [
      { key: "bsbCode", label: "BSB code", hint: "6 digits, like 062-000.", pattern: "^\\d{6}$", compact: true, numeric: true, keep: true, maxLength: 7 },
      accountNumber("^\\d{4,9}$", "4 to 9 digits."),
    ],
    holderMax: 140, holderPattern: LATIN, fee: [48.3, 0.287], rate: 1.55219,
  },
  CAD: {
    currency: "CAD", name: "Canadian dollar", plural: "Canadian dollars", type: "canadian",
    note: "They’re on a cheque, or in your bank’s app: the transit number, then the institution number, then the account number.",
    fields: [
      { key: "transitNumber", label: "Transit number", hint: "5 digits: your branch’s number.", pattern: "^\\d{5}$", compact: true, numeric: true, keep: true, maxLength: 6 },
      { key: "institutionNumber", label: "Institution number", hint: "3 digits: your bank’s number, like 004.", pattern: "^\\d{3}$", compact: true, numeric: true, keep: true, maxLength: 4 },
      accountNumber("^\\d{7,12}$", "7 to 12 digits."),
      { key: "accountType", label: "Account type", hint: "", pattern: "^(CHECKING|SAVING)$", options: [["CHECKING", "Chequing"], ["SAVING", "Savings"]], keep: true },
    ],
    holderMax: 80, holderPattern: LATIN, fee: [83.3, 0.288], rate: 1.44115,
  },
  EUR: ibanRoute("EUR", "euro", "euros", undefined, "FR76 3000 6000 0112 3456 7890 189", [52.2, 0.288], 0.928333),
  GBP: {
    currency: "GBP", name: "British pound", plural: "British pounds", type: "sort_code",
    fields: [
      { key: "sortCode", label: "Sort code", hint: "6 digits, like 12-34-56.", pattern: "^\\d{6}$", compact: true, numeric: true, keep: true, maxLength: 8 },
      accountNumber("^\\d{8}$", "8 digits."),
    ],
    holderMax: 140, holderPattern: LATIN, fee: [56.3, 0.338], rate: 0.777877,
  },
  NZD: {
    currency: "NZD", name: "New Zealand dollar", plural: "New Zealand dollars", type: "newzealand",
    fields: [accountNumber("^\\d{15,16}$", "15 or 16 digits: bank, branch, account and suffix, like 12-3456-0123456-00.", { maxLength: 22 })],
    holderMax: 35, holderPattern: LATIN, fee: [73.8, 0.313], rate: 1.86341,
  },
  INR: {
    currency: "INR", name: "Indian rupee", plural: "Indian rupees", type: "indian",
    fields: [
      { key: "ifscCode", label: "IFSC code", hint: "11 characters, like SBIN0001234.", pattern: "^[A-Z]{4}0[A-Z0-9]{6}$", compact: true, upper: true, keep: true, maxLength: 11 },
      accountNumber("^[A-Za-z0-9]{5,20}$", "5 to 20 digits.", { numeric: false, maxLength: 24 }),
    ],
    holderMax: 140, holderPattern: LATIN, fee: [58.5, 0.425], rate: 91.9605,
  },
  MXN: {
    currency: "MXN", name: "Mexican peso", plural: "Mexican pesos", type: "mexican",
    fields: [{ key: "clabe", label: "CLABE", hint: "18 digits.", pattern: "^\\d{18}$", compact: true, numeric: true, account: true, check: "clabe", maxLength: 22 }],
    holderMax: 40, holderPattern: LATIN, fee: [59.7, 0.513], rate: 19.8939,
  },
  CHF: ibanRoute("CHF", "Swiss franc", "Swiss francs", ["CH", "LI"], "CH93 0076 2011 6238 5295 7", [153.2, 0.287], 0.867, 70),
  NOK: ibanRoute("NOK", "Norwegian krone", "Norwegian kroner", ["NO"], "NO93 8601 1117 947", [106.3, 0.287], 10.0894),
  DKK: ibanRoute("DKK", "Danish krone", "Danish kroner", ["DK", "FO", "GL"], "DK50 0040 0440 1162 43", [98.3, 0.287], 6.93989),
  SEK: ibanRoute("SEK", "Swedish krona", "Swedish kronor", ["SE"], "SE45 5000 0000 0583 9825 7466", [106.7, 0.313], 10.523),
  PLN: ibanRoute("PLN", "Polish złoty", "Polish złoty", ["PL"], "PL61 1090 1014 0000 0712 1981 2874", [84, 0.35], 4.13735),
  CZK: ibanRoute("CZK", "Czech koruna", "Czech korunas", ["CZ"], "CZ65 0800 0000 1920 0014 5399", [95.8, 0.363], 22.7567),
  HUF: ibanRoute("HUF", "Hungarian forint", "Hungarian forints", ["HU"], "HU42 1177 3016 1111 1018 0000 0000", [43, 0.5], 341.622),
  RON: ibanRoute("RON", "Romanian leu", "Romanian lei", ["RO"], "RO49 AAAA 1B31 0075 9384 0000", [89.2, 0.338], 4.96333),
  AED: {
    currency: "AED", name: "UAE dirham", plural: "UAE dirhams", type: "emirates",
    fields: [iban("^AE\\d{21}$", "AE07 0331 2345 6789 0123 456")],
    holderMax: 140, holderPattern: LATIN, fee: [244, 0.3], rate: 3.673,
  },
  PKR: ibanRoute("PKR", "Pakistani rupee", "Pakistani rupees", ["PK"], "PK36 SCBL 0000 0011 2345 6702", [82.7, 0.563], 276.425),
  EGP: ibanRoute("EGP", "Egyptian pound", "Egyptian pounds", ["EG"], "EG38 0019 0005 0000 0000 2631 8000 2", [262, 0.8], 54.24),
  TRY: {
    currency: "TRY", name: "Turkish lira", plural: "Turkish lira", type: "turkish_earthport",
    fields: [iban("^TR\\d{24}$", "TR33 0006 1005 1978 6457 8413 26")],
    holderMax: 140, holderPattern: TURKISH, fee: [212.5, 0.275], rate: 51.2511,
  },
  ARS: {
    currency: "ARS", name: "Argentine peso", plural: "Argentine pesos", type: "argentina",
    fields: [
      { key: "accountNumber", label: "CBU", hint: "22 digits.", pattern: "^\\d{22}$", compact: true, numeric: true, account: true, check: "cbu", maxLength: 26 },
      { key: "taxId", label: "CUIL or CUIT", hint: "11 digits, like 20-12345678-9. Wise needs it; we don’t keep it.", pattern: "^\\d{11}$", compact: true, numeric: true, check: "cuit", secret: true, maxLength: 13 },
    ],
    holderMax: 140, holderPattern: LATIN, fee: [22.3, 2.087], rate: 1626,
  },
  NGN: selectRoute("NGN", "Nigerian naira", "Nigerian naira", "nigeria", accountNumber("^\\d{10}$", "10 digits."), [64.7, 0.512], 1504.27),
  GHS: selectRoute("GHS", "Ghanaian cedi", "Ghanaian cedis", "ghana_local", accountNumber("^\\d{8,20}$", "8 to 20 digits."), [171.7, 0.912], 11.95),
  KES: selectRoute("KES", "Kenyan shilling", "Kenyan shillings", "kenya_local", accountNumber("^\\d{8,20}$", "8 to 20 digits."), [213.7, 0.912], 130.1),
  PHP: selectRoute("PHP", "Philippine peso", "Philippine pesos", "philippines", accountNumber("^\\d{7,20}$", "7 to 20 digits."), [54.2, 0.487], 63.8975, { holderPattern: PRINTABLE_LATIN }),
  IDR: selectRoute("IDR", "Indonesian rupiah", "Indonesian rupiah", "indonesian", accountNumber("^\\d{7,18}$", "7 to 18 digits."), [34.7, 0.362], 18394),
  SGD: selectRoute("SGD", "Singapore dollar", "Singapore dollars", "singapore", accountNumber("^\\d{1,25}$", "Up to 25 digits."), [117, 0.3], 1.29985, { holderMax: 35, holderPattern: PRINTABLE_LATIN }),
  HKD: selectRoute("HKD", "Hong Kong dollar", "Hong Kong dollars", "hongkong", accountNumber("^\\d{6,15}$", "6 to 15 digits, without the bank’s code."), [75.7, 0.313], 7.83475),
  MYR: selectRoute("MYR", "Malaysian ringgit", "Malaysian ringgit", "malaysian", accountNumber("^\\d{6,20}$", "6 to 20 digits."), [56.3, 0.338], 4.17946, { key: "swiftCode", holderPattern: ASCII_NAME }),
  THB: selectRoute("THB", "Thai baht", "Thai baht", "thailand", accountNumber("^(?:H?\\d{2}|\\d{3})\\d{6}\\d{1,7}$", "10 digits, like 123-4-56789-0."), [180.2, 0.588], 33.9375),
  MAD: selectRoute("MAD", "Moroccan dirham", "Moroccan dirhams", "morocco", accountNumber("^\\d{24}$", "24 digits: your RIB."), [379.2, 1.887], 10.2663),
  VND: selectRoute("VND", "Vietnamese dong", "Vietnamese dong", "vietname_earthport", accountNumber("^[0-9A-Za-z]{1,35}$", "Up to 35 letters and digits.", { numeric: false }), [131, 0.55], 26005, { key: "swiftCode" }),
};

export const isLocalCurrency = (c: string | null | undefined): c is string => !!c && Object.hasOwn(LOCAL_ROUTES, c);

/** The currencies, A to Z by name, for the form's list. */
export const LOCAL_CURRENCIES: [code: string, label: string][] = Object.values(LOCAL_ROUTES)
  .map((r): [string, string] => [r.currency, `${r.name.charAt(0).toUpperCase()}${r.name.slice(1)} (${r.currency})`])
  .sort((a, b) => a[1].localeCompare(b[1]));

/** The currency a bank account in each country is usually in, for the form to start with. Bulgaria uses the euro since 2026. */
const COUNTRY_CURRENCY: Record<string, string> = {
  CA: "CAD", GB: "GBP", AU: "AUD", NZ: "NZD", IN: "INR", MX: "MXN", CH: "CHF", LI: "CHF", NO: "NOK", DK: "DKK", SE: "SEK",
  PL: "PLN", CZ: "CZK", HU: "HUF", RO: "RON", AE: "AED", PK: "PKR", EG: "EGP", TR: "TRY", AR: "ARS", NG: "NGN", GH: "GHS",
  KE: "KES", PH: "PHP", ID: "IDR", SG: "SGD", HK: "HKD", MY: "MYR", TH: "THB", MA: "MAD", VN: "VND",
  ...Object.fromEntries(
    ["IE", "AT", "BE", "BG", "HR", "CY", "EE", "FI", "FR", "DE", "GR", "IT", "LV", "LT", "LU", "MT", "NL", "PT", "SK", "SI", "ES"].map((c) => [c, "EUR"]),
  ),
};
export const currencyFor = (country: string | null | undefined) => (country ? COUNTRY_CURRENCY[country] ?? "" : "");

/** "Canadian dollar", or "US dollar". */
export const currencyName = (c: string | null | undefined) => (!c || c === "USD" ? "US dollar" : LOCAL_ROUTES[c]?.name ?? c);
/** "Canadian dollars", or "US dollars". */
export const currencyPlural = (c: string | null | undefined) => (!c || c === "USD" ? "US dollars" : LOCAL_ROUTES[c]?.plural ?? c);

/** Wise's fee for sending a dollar payout, to a US account or a Wise account's US dollar details: its published $1.13. */
export const USD_WISE_FEE_CENTS = 113;

/**
 * What Wise charges for a payout of `cents` (US cents) to an account in `currency`, in US cents: what the stand-in
 * charges, and how small a payout can be before it waits for the next (it has to be more than this). Wise's own quote
 * decides the real fee as it's sent.
 */
export function wiseFeeCents(currency: string | null | undefined, cents: number): number {
  const r = currency && currency !== "USD" ? LOCAL_ROUTES[currency] : undefined;
  if (!r) return USD_WISE_FEE_CENTS;
  return Math.round(r.fee[0] + (r.fee[1] / 100) * cents);
}

/** "CA$70.62", "€46.36", "NGN 66,500.00"; "$48.87" for US dollars, as everywhere on the site. */
export function formatMoney(currency: string | null | undefined, amount: number) {
  const c = currency || "USD";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: c }).format(amount);
  } catch {
    return `${c} ${amount.toFixed(2)}`;
  }
}

/** How many decimals a currency's amounts are shown with (and the stand-in rounds to): 2, or 0 for the dong and rupiah. */
export function minorDigits(currency: string | null | undefined) {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD" }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** The rate a payout was changed at: "$1 = CA$1.4412". */
export function rateWords(currency: string, rate: number) {
  const r = new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: rate >= 100 ? 2 : 4 }).format(rate);
  return `$1 = ${r}`;
}

// ---------- Checks ----------

/** Spaces and dashes out, capitals where asked: what's checked and sent. */
export function tidyField(f: Pick<RouteField, "compact" | "upper">, value: string) {
  let v = value.trim();
  if (f.compact) v = v.replace(/[\s-]/g, "");
  if (f.upper) v = v.toUpperCase();
  return v;
}

/** An IBAN's check digits (ISO 13616: mod 97). */
export function validIban(iban: string) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const n = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of n) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/** A CLABE's last digit (Mexico's 18-digit account number): weights 3, 7, 1. */
export function validClabe(clabe: string) {
  if (!/^\d{18}$/.test(clabe)) return false;
  const w = [3, 7, 1];
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += (Number(clabe[i]) * w[i % 3]) % 10;
  return (10 - (sum % 10)) % 10 === Number(clabe[17]);
}

/** A CBU's two check digits (Argentina's 22-digit account number). */
export function validCbu(cbu: string) {
  if (!/^\d{22}$/.test(cbu)) return false;
  const digit = (s: string, w: number[]) => (10 - (s.split("").reduce((t, d, i) => t + Number(d) * w[i], 0) % 10)) % 10;
  return (
    digit(cbu.slice(0, 7), [7, 1, 3, 9, 7, 1, 3]) === Number(cbu[7]) &&
    digit(cbu.slice(8, 21), [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3]) === Number(cbu[21])
  );
}

/** A CUIL or CUIT's last digit (Argentina's tax number): weights 5, 4, 3, 2, 7, 6, 5, 4, 3, 2, mod 11. */
export function validCuit(cuit: string) {
  if (!/^\d{11}$/.test(cuit)) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = w.reduce((t, x, i) => t + x * Number(cuit[i]), 0);
  const d = 11 - (sum % 11);
  return (d === 11 ? 0 : d) === Number(cuit[10]);
}

export const CHECKS: Record<NonNullable<RouteField["check"]>, (v: string) => boolean> = {
  iban: validIban,
  clabe: validClabe,
  cbu: validCbu,
  cuit: validCuit,
};

/** What a mistyped number with check digits gets told. */
export const CHECK_WORDS: Record<NonNullable<RouteField["check"]>, string> = {
  iban: "That isn’t a valid IBAN: one of its characters is probably mistyped. Check it against your bank’s app.",
  clabe: "That isn’t a valid CLABE: one of its digits is probably mistyped. Check it against your bank’s app.",
  cbu: "That isn’t a valid CBU: one of its digits is probably mistyped. Check it against your bank’s app.",
  cuit: "That isn’t a valid CUIL or CUIT: one of its digits is probably mistyped.",
};

// ---------- Where the account holder lives ----------

/** Wise's US states and territories, for a payout address (its list: no American Samoa, the armed forces' codes). */
export const PAYOUT_US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", AA: "Armed Forces Americas", AE: "Armed Forces Europe",
  AP: "Armed Forces Pacific", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
  FL: "Florida", GA: "Georgia", GU: "Guam", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas",
  KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", MP: "Northern Mariana Islands", OH: "Ohio",
  OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", PR: "Puerto Rico", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VI: "U.S. Virgin Islands", VA: "Virginia",
  WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

/** Australia's states and territories (Wise's codes). */
export const AU_STATES: Record<string, string> = {
  ACT: "Australian Capital Territory", NSW: "New South Wales", NT: "Northern Territory", QLD: "Queensland",
  SA: "South Australia", TAS: "Tasmania", VIC: "Victoria", WA: "Western Australia",
};

/** Where Wise needs a state or province with the address, and what it's called there. */
export const STATE_WORD: Record<string, string> = { US: "State", CA: "Province or territory", AU: "State or territory" };

/** Countries with no postcodes, or where Wise doesn't ask for one (its rules, 2026-12-15). */
export const NO_POSTCODE = new Set(["AE", "BS", "GH", "HK", "IE", "JM", "QA"]);
