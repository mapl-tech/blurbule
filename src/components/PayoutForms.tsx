"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useActionForm } from "./useActionForm";
import { saveCardTestMode, savePayoutDetails, saveTaxDetails, startCardSetup, type FormState } from "@/app/actions/studio";
import { ADDRESS_COUNTRIES, US_STATES } from "@/lib/payout-countries";
import { MIN_AGE } from "@/lib/legal";
import { ALWAYS_ISSUES_TIN, CA_PROVINCES, SELLER_TAX_CERTIFICATION, regionForPostCode, tinLabel } from "@/lib/tax-text";
import {
  AU_STATES,
  LOCAL_CURRENCIES,
  LOCAL_ROUTES,
  NO_POSTCODE,
  PAYOUT_US_STATES,
  STATE_WORD,
  currencyFor,
  currencyPlural,
  type RouteField,
} from "@/lib/payout-routes";
import { CardSafety, StripeEmbedded } from "./CheckoutMethods";
import { CardAgreementWords } from "./CardAgreement";

// The forms on the Payouts page (the user, 2026-12-12): the account Wise pays the artist into (a bank account in their own
// currency, or a Wise account; 2026-12-17: "No separate mention of US dollars is needed"), their tax information
// (2026-12-15: the Seller Tax Information form, given before their first payout and before offering live sessions), and
// their card on file for anything they owe.

function Status({ state }: { state: FormState }) {
  if (state?.error) return <p className="notice notice-error" role="alert">{state.error}</p>;
  if (state?.ok) return <p className="notice notice-success" role="status">{state.ok}</p>;
  return null;
}

function Err({ msg, id }: { msg?: string; id: string }) {
  return msg ? (
    <p id={id} className="mt-1.5 text-label text-danger" role="alert">
      {msg}
    </p>
  ) : null;
}

/** A labelled text field with its hint and error. */
function Field({
  id,
  name,
  label,
  hint,
  error,
  className = "",
  ...input
}: { id: string; name: string; label: string; hint?: ReactNode; error?: string; className?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const described = [hint ? `${id}-hint` : "", error ? `${id}-err` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={className}>
      <label htmlFor={id} className="field-label">{label}</label>
      <input id={id} name={name} className="input" aria-describedby={described} aria-invalid={error ? true : undefined} {...input} />
      {hint && <p id={`${id}-hint`} className="field-hint">{hint}</p>}
      <Err id={`${id}-err`} msg={error} />
    </div>
  );
}

const COUNTRY_OPTIONS = ADDRESS_COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>);
const STATE_OPTIONS = Object.entries(US_STATES)
  .sort((a, b) => a[1].localeCompare(b[1]))
  .map(([code, name]) => <option key={code} value={code}>{name}</option>);

// ---------- The account they're paid into ----------

type Method = "bank" | "wise" | "local";

export type AccountDefaults = {
  method: Method;
  /** The currency of an account in another currency; "" for a US dollar account. */
  currency: string;
  holder: string;
  type: "checking" | "savings";
  country: string;
  state: string;
  city: string;
  street: string;
  postCode: string;
};

// Every currency in one list, US dollars among them like the rest (the user, 2026-12-17: "No separate mention of US
// dollars is needed").
const CURRENCY_OPTIONS = [...LOCAL_CURRENCIES, ["USD", "US dollar (USD)"] as [string, string]]
  .sort((a, b) => a[1].localeCompare(b[1]))
  .map(([code, label]) => <option key={code} value={code}>{label}</option>);
/** Wise's lists for the address: states for the US (no American Samoa), provinces and territories for Canada and Australia. */
const ADDRESS_STATES: Record<string, ReactNode> = {
  US: Object.entries(PAYOUT_US_STATES)
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([code, name]) => <option key={code} value={code}>{name}</option>),
  CA: Object.entries(CA_PROVINCES).map(([code, name]) => <option key={code} value={code}>{name}</option>),
  AU: Object.entries(AU_STATES).map(([code, name]) => <option key={code} value={code}>{name}</option>),
};

/**
 * What the artist chooses between (the user, 2026-12-15: "a bank account in their own currency should cover US artists
 * too, keep it simple"; 2026-12-17: "a bank account in their own currency or a Wise account"): a bank account, in any
 * currency Wise pays, or a Wise account. A bank account in US dollars is sent as a US account ("bank"), one in another
 * currency as "local".
 */
type Choice = "bank" | "wise";

/** The currency a bank account where they live is usually in: US dollars in the US, else what Wise pays there, if any. */
const homeCurrency = (country: string) => (country === "US" ? "USD" : currencyFor(country));

/** What to start with: what they have, else a bank account in their own currency, or a Wise account when Wise can't pay it. */
function firstChoice(current: AccountDefaults | null, country: string): Choice {
  if (current) return current.method === "wise" ? "wise" : "bank";
  return homeCurrency(country) ? "bank" : "wise";
}

/** Wise's banks for a currency, from /api/payout-banks (Wise's list, kept 12 hours, or the copy saved with the site). */
function BankSelect({ currency, field, error }: { currency: string; field: RouteField; error?: string }) {
  const [banks, setBanks] = useState<[string, string][] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(`/api/payout-banks?currency=${encodeURIComponent(currency)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { banks: [string, string][] }) => live && setBanks(d.banks))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [currency]);
  const id = `acct-${field.key}`;
  const described = [failed ? `${id}-load` : "", error ? `${id}-err` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className="max-w-[420px]">
      <label htmlFor={id} className="field-label">{field.label}</label>
      <select id={id} name={`d_${field.key}`} defaultValue="" required disabled={!banks} className="input" aria-describedby={described} aria-invalid={error ? true : undefined}>
        <option value="" disabled>{banks ? "Choose your bank…" : failed ? "Couldn’t load the banks" : "Loading the banks…"}</option>
        {banks?.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
      {failed && (
        <p id={`${id}-load`} className="mt-1.5 text-label text-danger" role="alert">
          We couldn’t load the list of banks. Refresh the page to try again.
        </p>
      )}
      <Err id={`${id}-err`} msg={error} />
    </div>
  );
}

/** One detail of an account in another currency, as Wise asks for it: a choice, a bank, or typed (twice for an account number). */
function RouteInput({ currency, field, fe }: { currency: string; field: RouteField; fe: Record<string, string> }) {
  const name = `d_${field.key}`;
  if (field.bank) return <BankSelect currency={currency} field={field} error={fe[name]} />;
  if (field.options) {
    return (
      <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={fe[name] ? `acct-${field.key}-err` : undefined}>
        <legend className="field-label">{field.label}</legend>
        <div className="flex flex-wrap gap-3">
          {field.options.map(([value, label], i) => (
            <label key={value} className="option-pill cursor-pointer has-[:checked]:border-rose-700 has-[:checked]:bg-blush-100">
              <input type="radio" name={name} value={value} defaultChecked={i === 0} className="mr-2 size-4 accent-[var(--berry)]" />
              {label}
            </label>
          ))}
        </div>
        <Err id={`acct-${field.key}-err`} msg={fe[name]} />
      </fieldset>
    );
  }
  const input = {
    inputMode: field.numeric ? ("numeric" as const) : undefined,
    autoComplete: "off",
    autoCapitalize: field.upper ? "characters" : "off",
    spellCheck: false,
    maxLength: field.maxLength,
    required: true,
  };
  // The account itself is typed twice, unless check digits catch a mistyped one (an IBAN, a CLABE, a CBU).
  const twice = field.account && !field.check;
  const hint = field.account ? `${field.hint} It goes to Wise; we keep only its last four characters.` : field.hint;
  const one = <Field id={`acct-${field.key}`} name={name} label={field.label} hint={hint || undefined} error={fe[name]} className={twice || field.account ? "" : "max-w-[320px]"} {...input} />;
  if (!twice) return one;
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      {one}
      <Field id={`acct-${field.key}-again`} name={`${name}_again`} label={`${field.label} again`} error={fe[`${name}_again`]} {...input} />
    </div>
  );
}

/**
 * Where an artist is paid (the user, 2026-12-12, 2026-12-15 and 2026-12-17): a bank account in their own currency, which
 * Wise changes their earnings into at the mid-market rate (none to change for one in US dollars, at a US bank); or a Wise
 * account, paid to its US dollar details, which everyone is told may cost less ("everyone should be aware that wise is
 * an option"). Anyone can choose either, wherever they live, and any currency Wise pays. Checked here and by Wise before
 * it's saved. Choosing says how what they owe is collected, as nothing is ever taken from the account ("they should know
 * when putting in their payment receipt method"): charged to the card saved under Card on file, where it's listed.
 * The account number is typed twice (unless check digits catch a mistyped one) and never shown again.
 */
export function PayoutAccountForm({ current, suggestedCountry }: { current: AccountDefaults | null; suggestedCountry?: string | null }) {
  const [state, action, pending] = useActionForm<FormState, FormData>(savePayoutDetails, undefined);
  const fe = state?.fieldErrors ?? {};
  const [country, setCountry] = useState(current?.country ?? suggestedCountry ?? "US");
  const [choice, setChoice] = useState<Choice>(() => firstChoice(current, current?.country ?? suggestedCountry ?? "US"));
  // The currency follows the address country until they choose one themselves.
  const [chosenCurrency, setChosenCurrency] = useState<string | null>(
    current?.method === "bank" ? "USD" : current?.method === "local" && current.currency ? current.currency : null,
  );
  const currency = chosenCurrency ?? homeCurrency(country);
  const wise = choice === "wise";
  const local = !wise && !!currency && currency !== "USD";
  // What the server is sent: a US dollar account at a US bank, one in another currency, or a Wise account.
  const method: Method = wise ? "wise" : currency === "USD" ? "bank" : "local";
  const route = local ? LOCAL_ROUTES[currency] : undefined;
  const choosing = !wise && !currency;
  const us = country === "US";
  const stateOptions = ADDRESS_STATES[country];
  const noPostcode = NO_POSTCODE.has(country);
  const postLabel = us ? "ZIP code" : country === "CA" ? "Postal code" : "Postcode";
  // The card is on its own tab, Card on file, with what they owe under it (the user, 2026-12-17).
  const owedNote =
    "We never take money from the account we pay you into. Anything you owe Blurbule is charged to the card you save under Card on file, where you’ll also see what you owe, or comes off your future earnings.";
  return (
    <form onSubmit={action} className="flex flex-col gap-10" noValidate>
      {/* What the server is sent: the choice below, with the currency, as a US, local or Wise account. */}
      <input type="hidden" name="method" value={method} />
      <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={`method-note${fe.method ? " method-err" : ""}`}>
        <legend className="mb-3 text-body font-semibold text-ink">Where should we send your earnings?</legend>
        <div className="grid gap-3 md:grid-cols-2">
          {(
            [
              ["bank", "A bank account", "In your own currency, wherever you live. If needed, Wise changes your earnings into it at the mid-market rate."],
              ["wise", "A Wise account", "Wherever you live. It may cost less than being paid in another currency."],
            ] as const
          ).map(([value, label, hint]) => (
            <label
              key={value}
              className="flex cursor-pointer gap-3 rounded-[16px] border-2 border-line-strong bg-white p-4 has-[:checked]:border-rose-700 has-[:checked]:bg-blush-100 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--rose-700)]"
            >
              <input type="radio" name="payTo" value={value} checked={choice === value} onChange={() => setChoice(value)} className="mt-1 size-5 shrink-0 accent-[var(--berry)]" />
              <span>
                <span className="block font-semibold text-ink">{label}</span>
                <span className="block text-small text-ink-2">{hint}</span>
              </span>
            </label>
          ))}
        </div>
        {/* Nothing is ever taken from the account they're paid into, and with Wise it can't be: they're told before saving.
            In their own currency, they're told how it's changed and that the fee comes off (rules name no amounts). */}
        <p id="method-note" className="notice notice-info mt-4">
          {wise
            ? "With Wise, use your Wise account’s US dollar details: its routing number and account number. We can’t take money from a Wise account, so anything you owe Blurbule is charged to the card you save under Card on file, where you’ll also see what you owe, or comes off your future earnings."
            : local
              ? `Wise changes your earnings into ${route ? currencyPlural(route.currency) : "your account’s currency"} at the mid-market rate and pays them in through local banks. Wise’s fee comes off each payout, and what arrives depends on the rate that day. A Wise account may cost less, as you change your earnings in Wise if and when you like. ${owedNote}`
              : choosing
                ? `Choose your account’s currency below. If Wise doesn’t pay yours, a Wise account works wherever you live. ${owedNote}`
                : owedNote}
        </p>
        <Err id="method-err" msg={fe.method} />
      </fieldset>

      <fieldset className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
        <legend className="mb-3 text-body font-semibold text-ink">{wise ? "Your Wise account’s US dollar details" : "The account"}</legend>
        {!wise && (
          <div className="max-w-[420px]">
            <label htmlFor="acct-currency" className="field-label">Currency of the account</label>
            <select
              id="acct-currency"
              name="currency"
              value={currency}
              onChange={(e) => setChosenCurrency(e.target.value)}
              required
              className="input"
              aria-describedby={`acct-currency-hint${fe.currency ? " acct-currency-err" : ""}`}
              aria-invalid={fe.currency ? true : undefined}
            >
              <option value="" disabled>Choose…</option>
              {CURRENCY_OPTIONS}
            </select>
            <p id="acct-currency-hint" className="field-hint">
              Wise pays these through local banks{currency === "USD" && !us ? ", so an account in US dollars has to be at a US bank" : ""}. If your currency
              isn’t listed, choose a Wise account.
            </p>
            <Err id="acct-currency-err" msg={fe.currency} />
          </div>
        )}
        <Field
          id="holder"
          name="holderName"
          label="Name on the account"
          autoComplete="name"
          defaultValue={current?.holder}
          required
          hint={
            wise
              ? "As it appears in your Wise account."
              : route && route.holderMax < 70
                ? `As your bank has it, in Latin letters: ${route.holderMax} characters at most.`
                : "As your bank has it, in Latin letters."
          }
          error={fe.holderName}
        />
        {choosing ? null : local ? (
          route ? (
            // A new currency starts with empty details.
            <div key={route.currency} className="flex flex-col gap-5">
              {route.note && <p className="field-hint -mt-1">{route.note}</p>}
              {route.fields.map((f) => (
                <RouteInput key={f.key} currency={route.currency} field={f} fe={fe} />
              ))}
            </div>
          ) : null
        ) : (
          <>
            {/* A native group, as for the method above (Sentinel, 2026-12-15). */}
            {!wise && (
              <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={fe.accountType ? "acct-type-err" : undefined}>
                <legend className="field-label">Account type</legend>
                <div className="flex flex-wrap gap-3">
                  {(["checking", "savings"] as const).map((t) => (
                    <label key={t} className="option-pill cursor-pointer has-[:checked]:border-rose-700 has-[:checked]:bg-blush-100">
                      <input type="radio" name="accountType" value={t} defaultChecked={(current?.type ?? "checking") === t} className="mr-2 size-4 accent-[var(--berry)]" />
                      {t === "checking" ? "Checking" : "Savings"}
                    </label>
                  ))}
                </div>
                <Err id="acct-type-err" msg={fe.accountType} />
              </fieldset>
            )}
            <Field
              // US bank accounts: "check", as Americans spell it (the user, 2026-12-19, #22); Canada’s hint says "cheque".
              id="routing"
              name="routingNumber"
              label={wise ? "Routing number (ACH)" : "Routing number"}
              inputMode="numeric"
              autoComplete="off"
              maxLength={11}
              required
              hint={wise ? "9 digits, in your Wise account’s US dollar details." : "9 digits, at the bottom left of a check or in your bank’s app."}
              error={fe.routingNumber}
              className="max-w-[320px]"
            />
            <div className="grid gap-5 sm:grid-cols-2">
              <Field
                id="account-number"
                name="accountNumber"
                label="Account number"
                inputMode="numeric"
                autoComplete="off"
                maxLength={21}
                required
                // Where to find it, and the reassurance where the worry is (Sentinel, 2026-12-15): we keep only its last four digits.
                hint={
                  wise
                    ? "In your Wise account’s US dollar details. It goes to Wise; we keep only its last four digits."
                    : "At the bottom of a check, after the routing number, or in your bank’s app. It goes to Wise; we keep only its last four digits."
                }
                error={fe.accountNumber}
              />
              <Field id="account-number-again" name="accountNumberAgain" label="Account number again" inputMode="numeric" autoComplete="off" maxLength={21} required error={fe.accountNumberAgain} />
            </div>
          </>
        )}
      </fieldset>

      <fieldset className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
        <legend className="mb-1 text-body font-semibold text-ink">Account holder’s home address</legend>
        <p className="field-hint -mt-1 mb-1">Wise asks for it with every account. You can live anywhere.</p>
        <div className="max-w-[360px]">
          <label htmlFor="acct-country" className="field-label">Country</label>
          <select
            id="acct-country"
            name="country"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            autoComplete="country"
            className="input"
            aria-describedby={fe.country ? "acct-country-err" : undefined}
          >
            {COUNTRY_OPTIONS}
          </select>
          <Err id="acct-country-err" msg={fe.country} />
        </div>
        <Field id="acct-street" name="street" label="Street address" autoComplete="address-line1" defaultValue={current?.street} required error={fe.street} />
        <div className={`grid gap-5 ${stateOptions ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
          <Field id="acct-city" name="city" label="City or town" autoComplete="address-level2" defaultValue={current?.city} required error={fe.city} />
          {stateOptions && (
            // Wise needs the state in the US and Australia, and the province or territory in Canada. A new country starts
            // without one chosen.
            <div key={country}>
              <label htmlFor="acct-state" className="field-label">{STATE_WORD[country]}</label>
              <select
                id="acct-state"
                name="state"
                defaultValue={current?.country === country ? current.state : ""}
                autoComplete="address-level1"
                required
                className="input"
                aria-describedby={fe.state ? "acct-state-err" : undefined}
                aria-invalid={fe.state ? true : undefined}
              >
                <option value="" disabled>Choose…</option>
                {stateOptions}
              </select>
              <Err id="acct-state-err" msg={fe.state} />
            </div>
          )}
          <Field
            id="acct-post"
            name="postCode"
            label={noPostcode ? `${postLabel} (optional)` : postLabel}
            autoComplete="postal-code"
            defaultValue={current?.postCode}
            required={!noPostcode}
            error={fe.postCode}
          />
        </div>
      </fieldset>
      {/* Groups sit gap-10 apart and their fields gap-5, so each group reads as one (Sentinel, 2026-12-15); the message
          stays with the button it answers. */}
      <div className="flex flex-col gap-5">
        <Status state={state} />
        <button className="btn btn-primary self-start" disabled={pending}>
          {pending ? "Checking with Wise…" : current ? "Save new account" : "Save account"}
        </button>
      </div>
    </form>
  );
}

// ---------- Tax information ----------

export type TaxDefaults = {
  firstName: string;
  lastName: string;
  country: string;
  street: string;
  city: string;
  region: string;
  postCode: string;
  gst: "none" | "registered";
  gstNumber: string;
};

const PROVINCE_OPTIONS = Object.entries(CA_PROVINCES).map(([code, name]) => <option key={code} value={code}>{name}</option>);

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * The date of birth as three boxes, the month by name between the day and the year (the user, 2026-12-17: "Redesign the
 * single-column calendar dropdown so dates can be picked without scrolling"). A browser's date picker made people scroll
 * back through decades to reach their birth year, and took a 2-digit year as the year 95; here the year is typed in full
 * and the month chosen from 12 names, so nothing scrolls and no order of day and month can be misread. The server puts
 * them together and checks them (lib/tax.ts checkBirth). Never filled in again: the date is sealed once saved.
 */
function BirthDate({ error }: { error?: string }) {
  const invalid = error ? true : undefined;
  const part = "mb-1.5 block text-small text-ink-2";
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={`tax-birth-hint${error ? " tax-birth-err" : ""}`}>
      <legend className="field-label">Date of birth</legend>
      <p id="tax-birth-hint" className="field-hint !mt-0 mb-3">For example, March 27, 1995. You need to be {MIN_AGE} or older.</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-[11.5rem]">
          <label htmlFor="tax-birth-month" className={part}>Month</label>
          <select id="tax-birth-month" name="birthMonth" defaultValue="" autoComplete="bday-month" required aria-invalid={invalid} className="input">
            <option value="" disabled>Choose…</option>
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>{m}</option>
            ))}
          </select>
        </div>
        <div className="w-[5.5rem]">
          <label htmlFor="tax-birth-day" className={part}>Day</label>
          <input id="tax-birth-day" name="birthDay" inputMode="numeric" pattern="[0-9]*" maxLength={2} autoComplete="bday-day" required aria-invalid={invalid} className="input" />
        </div>
        <div className="w-[7rem]">
          <label htmlFor="tax-birth-year" className={part}>Year</label>
          <input id="tax-birth-year" name="birthYear" inputMode="numeric" pattern="[0-9]*" maxLength={4} autoComplete="bday-year" required aria-invalid={invalid} className="input" />
        </div>
      </div>
      <Err id="tax-birth-err" msg={error} />
    </fieldset>
  );
}

/**
 * The Seller Tax Information an artist gives before their first payout and before offering live sessions (the user,
 * 2026-12-15; lib/tax.ts). The tax number and date of birth are never shown again once saved, so they're typed afresh
 * to change it.
 */
export function TaxForm({ current, firstName, lastName }: { current: TaxDefaults | null; firstName: string; lastName: string }) {
  const [state, action, pending] = useActionForm<FormState, FormData>(saveTaxDetails, undefined);
  const fe = state?.fieldErrors ?? {};
  const [country, setCountry] = useState(current?.country ?? "");
  const [region, setRegion] = useState(current?.region ?? "");
  const [noTin, setNoTin] = useState(false);
  const [gst, setGst] = useState<"none" | "registered">(current?.gst ?? "none");
  const canSayNoTin = !!country && !ALWAYS_ISSUES_TIN.has(country);
  return (
    <form onSubmit={action} className="flex flex-col gap-10" noValidate>
      <fieldset className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
        <legend className="mb-3 text-body font-semibold text-ink">Your legal name and date of birth</legend>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="tax-first" name="firstName" label="Legal first name" autoComplete="given-name" defaultValue={current?.firstName ?? firstName} required error={fe.firstName} />
          <Field id="tax-last" name="lastName" label="Legal last name" autoComplete="family-name" defaultValue={current?.lastName ?? lastName} required error={fe.lastName} />
        </div>
        <p className="-mt-2 text-small text-ink-2">As your tax records have it.</p>
        <BirthDate error={fe.birthDate} />
      </fieldset>

      <fieldset className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
        <legend className="mb-3 text-body font-semibold text-ink">Where you live</legend>
        <div className="max-w-[360px]">
          <label htmlFor="tax-country" className="field-label">Country</label>
          <select
            id="tax-country"
            name="country"
            value={country}
            onChange={(e) => {
              setCountry(e.target.value);
              setRegion("");
              setNoTin(false);
            }}
            autoComplete="country"
            required
            className="input"
            aria-describedby={fe.country ? "tax-country-err" : undefined}
          >
            <option value="" disabled>Choose…</option>
            {COUNTRY_OPTIONS}
          </select>
          <Err id="tax-country-err" msg={fe.country} />
        </div>
        <Field
          id="tax-street"
          name="street"
          label="Street address"
          hint="Your home, with unit number. No P.O. boxes."
          autoComplete="address-line1"
          required
          defaultValue={current?.street}
          error={fe.street}
        />
        {/* The postal or ZIP code first: it fills in the province or state, which they can still change (the user,
            2026-12-31: "is it sufficient to just have country and city or postal code" → "yes do it"). */}
        <div className="grid gap-5 sm:grid-cols-3">
          <Field
            id="tax-post"
            key={`post-${country}`}
            name="postCode"
            label={country === "US" ? "ZIP code" : "Postal code"}
            autoComplete="postal-code"
            inputMode={country === "US" ? "numeric" : undefined}
            defaultValue={current?.country === country ? current.postCode : undefined}
            required={country === "CA" || country === "US"}
            error={fe.postCode}
            onInput={(e) => {
              const found = regionForPostCode(country, e.currentTarget.value);
              if (found) setRegion(found);
            }}
          />
          <Field id="tax-city" name="city" label="City or town" autoComplete="address-level2" defaultValue={current?.city} required error={fe.city} />
          {country === "CA" || country === "US" ? (
            <div>
              <label htmlFor="tax-region" className="field-label">{country === "CA" ? "Province or territory" : "State"}</label>
              <select
                id="tax-region"
                name="region"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                autoComplete="address-level1"
                required
                className="input"
                aria-describedby={fe.region ? "tax-region-err" : undefined}
              >
                <option value="" disabled>Choose…</option>
                {country === "CA" ? PROVINCE_OPTIONS : STATE_OPTIONS}
              </select>
              <Err id="tax-region-err" msg={fe.region} />
            </div>
          ) : (
            <Field id="tax-region" key={`region-${country}`} name="region" label="State, province or region (optional)" autoComplete="address-level1" defaultValue={current?.country === country ? current.region : undefined} error={fe.region} />
          )}
        </div>
      </fieldset>

      <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
        <legend className="mb-2 text-body font-semibold text-ink">Your tax number</legend>
        <div>
          <Field
            id="tax-tin"
            key={`tin-${country}`}
            name="tin"
            label={country ? tinLabel(country) : "Personal tax number"}
            hint={
              country === "CA"
                ? "The 9 digits on your SIN letter or card. Spaces or dashes are fine. We seal it, and only ever show its last 4 digits."
                : country === "US"
                  ? "9 digits. Spaces or dashes are fine. We seal it, and only ever show its last 4 digits."
                  : country
                    ? "The number from the country you live in for tax, as your tax office writes it. We seal it, and only ever show its last 4 characters."
                    : "Choose your country first."
            }
            inputMode={country === "CA" || country === "US" ? "numeric" : undefined}
            autoComplete="off"
            maxLength={30}
            disabled={noTin}
            required={!noTin}
            error={fe.tin}
            className="max-w-[420px]"
          />
          {canSayNoTin && (
            <label className="mt-3 flex cursor-pointer items-center gap-3 text-small">
              <input type="checkbox" name="noTin" checked={noTin} onChange={(e) => setNoTin(e.target.checked)} className="size-5 shrink-0 accent-[var(--berry)]" />
              My country doesn’t issue personal tax numbers
            </label>
          )}
        </div>
      </fieldset>

      <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={fe.gst ? "tax-gst-err" : "tax-gst-hint"}>
        <legend className="field-label">Are you registered for Canadian GST/HST?</legend>
        <p id="tax-gst-hint" className="field-hint !mt-0 mb-3">Most people selling on their own aren’t.</p>
        <div className="flex flex-wrap gap-3">
          {(
            [
              ["none", "No, not registered"],
              ["registered", "Yes, I’m registered"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="option-pill cursor-pointer has-[:checked]:border-rose-700 has-[:checked]:bg-blush-100">
              <input type="radio" name="gst" value={value} checked={gst === value} onChange={() => setGst(value)} className="mr-2 size-4 accent-[var(--berry)]" />
              {label}
            </label>
          ))}
        </div>
        <Err id="tax-gst-err" msg={fe.gst} />
        {gst === "registered" && (
          <>
            <Field
              id="tax-gst-number"
              name="gstNumber"
              label="GST/HST registration number"
              hint="9 digits, then RT and 4 more digits, like 123456789RT0001. Spaces are fine: we save it without them."
              autoComplete="off"
              required
              defaultValue={current?.gstNumber}
              error={fe.gstNumber}
              className="mt-4 max-w-[320px]"
            />
            {/* Option B (the user, 2026-12-15): their GST/HST goes on top of their price and is passed to them. */}
            <p className="field-hint mt-3 max-w-[60ch]">
              Learners in Canada pay your GST/HST on top of your price. We pass it to you with what you earn, for you to send to the Canada Revenue Agency.
            </p>
          </>
        )}
      </fieldset>

      {/* The declaration, its message and the button they lead to, kept together. */}
      <div className="flex flex-col gap-5">
        <div>
          <label className="flex cursor-pointer gap-3 text-small text-ink">
            <input type="checkbox" name="certify" required aria-describedby={fe.certify ? "tax-certify-err" : undefined} className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
            <span>{SELLER_TAX_CERTIFICATION}</span>
          </label>
          <Err id="tax-certify-err" msg={fe.certify} />
        </div>
        <Status state={state} />
        <button className="btn btn-primary self-start" disabled={pending}>
          {pending ? "Saving…" : "Save tax information"}
        </button>
      </div>
    </form>
  );
}

// ---------- The card for anything they owe ----------

/**
 * The card an artist saves for their look spots and what they may owe Blurbule (the user: "artists must save a card").
 * They agree to how it's used first (lib/legal.ts DEBIT_CONSENT_TEXT, the only words about it on the tab since
 * 2026-12-17), then Stripe's form opens (or, in test mode, the test card fields). On a page the iPhone app opens
 * (`inApp`), the app's agreement (DEBIT_CONSENT_APP_TEXT), only what's owed: look spots and team checks are bought
 * there through Apple (the user approved the card agreement proposal, 2026-12-29).
 */
export function CardForm({ stripeKey, replacing, inApp = false }: { stripeKey: string | null; replacing: boolean; inApp?: boolean }) {
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchSecret = useCallback(async () => {
    const secret = await startCardSetup();
    if (!secret) throw new Error("The card form didn’t load. Refresh the page to try again.");
    return secret;
  }, []);
  return (
    <div className="flex flex-col gap-5">
      <label className="card flex cursor-pointer gap-3 p-4">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          aria-describedby="card-consent-hint"
          className="mt-1 size-5 shrink-0 accent-[var(--berry)]"
        />
        <span className="text-small text-ink">
          <CardAgreementWords inApp={inApp} />
        </span>
      </label>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {stripeKey ? (
        agreed ? (
          <StripeEmbedded stripeKey={stripeKey} fetchSecret={fetchSecret} onError={setError} />
        ) : (
          <p id="card-consent-hint" className="field-hint">Tick the box to open the card form.</p>
        )
      ) : (
        <TestCardForm agreed={agreed} replacing={replacing} />
      )}
      <CardSafety />
    </div>
  );
}

/** Test mode's stand-in for Stripe's form: Stripe's test numbers save as cards. */
function TestCardForm({ agreed, replacing }: { agreed: boolean; replacing: boolean }) {
  const [state, action, pending] = useActionForm<FormState, FormData>(saveCardTestMode, undefined);
  const fe = state?.fieldErrors ?? {};
  const hint = useMemo(() => "Test mode: 4242 4242 4242 4242 saves a card that works; 4000 0000 0000 0341 saves one that’s declined when charged.", []);
  return (
    <form onSubmit={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="agree" value={agreed ? "on" : ""} />
      <p id="card-consent-hint" className="field-hint">{agreed ? hint : "Tick the box above first."}</p>
      <Field id="card-number" name="number" label="Card number" inputMode="numeric" autoComplete="off" disabled={!agreed} className="max-w-[360px]" />
      <div className="grid max-w-[360px] grid-cols-2 gap-3">
        <Field id="card-exp" name="exp" label="Expiry (MM/YY)" autoComplete="off" disabled={!agreed} />
        <Field id="card-cvc" name="cvc" label="CVC" inputMode="numeric" autoComplete="off" disabled={!agreed} />
      </div>
      <Err id="card-agree-err" msg={fe.agree} />
      <Status state={state} />
      <button className="btn btn-primary self-start" disabled={pending || !agreed}>
        {pending ? "Saving…" : replacing ? "Save new card" : "Save card"}
      </button>
    </form>
  );
}
