"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useActionForm } from "./useActionForm";
import { saveCardTestMode, savePayoutDetails, saveTaxDetails, startCardSetup, type FormState } from "@/app/actions/studio";
import { ADDRESS_COUNTRIES, US_STATES } from "@/lib/payout-countries";
import { DEBIT_CONSENT_TEXT } from "@/lib/legal";
import { ALWAYS_ISSUES_TIN, CA_PROVINCES, SELLER_TAX_CERTIFICATION, tinLabel } from "@/lib/tax-text";
import { CardSafety, StripeEmbedded } from "./CheckoutMethods";

// The forms on the Payouts page (the user, 2026-12-12): the account Wise pays the artist into, their tax information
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

export type AccountDefaults = {
  method: "bank" | "wise";
  holder: string;
  type: "checking" | "savings";
  country: string;
  state: string;
  city: string;
  street: string;
  postCode: string;
};

/**
 * A US bank account, or for artists without one, a Wise account's US dollar details (the user: "wise is an option for
 * people without any option"): checked here and by Wise before it's saved. Choosing says how what they owe is collected,
 * as nothing is ever taken from the account ("they should know when putting in their payment receipt method"). The
 * account number is typed twice and never shown again.
 */
export function PayoutAccountForm({ current }: { current: AccountDefaults | null }) {
  const [state, action, pending] = useActionForm<FormState, FormData>(savePayoutDetails, undefined);
  const fe = state?.fieldErrors ?? {};
  const [method, setMethod] = useState<"bank" | "wise">(current?.method ?? "bank");
  const [country, setCountry] = useState(current?.country ?? "US");
  const us = country === "US";
  const wise = method === "wise";
  return (
    <form onSubmit={action} className="flex flex-col gap-10" noValidate>
      <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={`method-note${fe.method ? " method-err" : ""}`}>
        <legend className="mb-3 text-body font-semibold text-ink">Where should we send your earnings?</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ["bank", "A US bank account", "Checking or savings, at any US bank."],
              ["wise", "A Wise account", "If you don’t have a US bank account."],
            ] as const
          ).map(([value, label, hint]) => (
            <label
              key={value}
              className="flex cursor-pointer gap-3 rounded-[16px] border-2 border-line-strong bg-white p-4 has-[:checked]:border-rose-700 has-[:checked]:bg-blush-100 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--rose-700)]"
            >
              <input type="radio" name="method" value={value} checked={method === value} onChange={() => setMethod(value)} className="mt-1 size-5 shrink-0 accent-[var(--berry)]" />
              <span>
                <span className="block font-semibold text-ink">{label}</span>
                <span className="block text-small text-ink-2">{hint}</span>
              </span>
            </label>
          ))}
        </div>
        {/* Nothing is ever taken from the account they're paid into, and with Wise it can't be: they're told before saving. */}
        <p id="method-note" className="notice notice-info mt-4">
          {wise
            ? "With Wise, use your Wise account’s US dollar details: its routing number and account number. We can’t take money from a Wise account, so anything you owe Blurbule, like a fee for cancelling a live session, is charged to the card you save on this page, or comes off your future earnings. You’ll always see what you owe here."
            : "We never take money from the account we pay you into. Anything you owe Blurbule, like a fee for cancelling a live session, is charged to the card you save on this page, or comes off your future earnings. You’ll always see what you owe here."}
        </p>
        <Err id="method-err" msg={fe.method} />
      </fieldset>

      <fieldset className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
        <legend className="mb-3 text-body font-semibold text-ink">{wise ? "Your Wise account’s US dollar details" : "The account"}</legend>
        <Field
          id="holder"
          name="holderName"
          label="Name on the account"
          autoComplete="name"
          defaultValue={current?.holder}
          required
          hint={wise ? "As it appears in your Wise account." : undefined}
          error={fe.holderName}
        />
        {/* A native group, as for the method above (Sentinel, 2026-12-15). */}
        <fieldset hidden={wise} className="m-0 min-w-0 border-0 p-0" aria-describedby={fe.accountType ? "acct-type-err" : undefined}>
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
        <Field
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
        <div className="grid gap-5 sm:grid-cols-3">
          <Field id="acct-city" name="city" label="City or town" autoComplete="address-level2" defaultValue={current?.city} required error={fe.city} />
          {us ? (
            <div>
              <label htmlFor="acct-state" className="field-label">State</label>
              <select id="acct-state" name="state" defaultValue={current?.state ?? ""} autoComplete="address-level1" required className="input" aria-describedby={fe.state ? "acct-state-err" : undefined}>
                <option value="" disabled>Choose…</option>
                {STATE_OPTIONS}
              </select>
              <Err id="acct-state-err" msg={fe.state} />
            </div>
          ) : (
            <Field id="acct-region" name="state" label="State or region (optional)" autoComplete="address-level1" defaultValue={current?.state} />
          )}
          <Field id="acct-post" name="postCode" label={us ? "ZIP code" : "Postcode"} autoComplete="postal-code" defaultValue={current?.postCode} required error={fe.postCode} />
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

/**
 * The Seller Tax Information an artist gives before their first payout and before offering live sessions (the user,
 * 2026-12-15; lib/tax.ts). The tax number and date of birth are never shown again once saved, so they're typed afresh
 * to change it.
 */
export function TaxForm({ current, firstName, lastName }: { current: TaxDefaults | null; firstName: string; lastName: string }) {
  const [state, action, pending] = useActionForm<FormState, FormData>(saveTaxDetails, undefined);
  const fe = state?.fieldErrors ?? {};
  const [country, setCountry] = useState(current?.country ?? "");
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
        <Field id="tax-birth" name="birthDate" label="Date of birth" type="date" autoComplete="bday" required error={fe.birthDate} className="max-w-[240px]" />
      </fieldset>

      <fieldset className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
        <legend className="mb-3 text-body font-semibold text-ink">Where you live</legend>
        <div className="max-w-[360px]">
          <label htmlFor="tax-country" className="field-label">Country you live in for tax</label>
          <select
            id="tax-country"
            name="country"
            value={country}
            onChange={(e) => {
              setCountry(e.target.value);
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
          label="Home street address"
          hint="Your home, not a P.O. box. Include the apartment or unit number."
          autoComplete="address-line1"
          required
          defaultValue={current?.street}
          error={fe.street}
        />
        <div className="grid gap-5 sm:grid-cols-3">
          <Field id="tax-city" name="city" label="City or town" autoComplete="address-level2" defaultValue={current?.city} required error={fe.city} />
          {country === "CA" || country === "US" ? (
            <div>
              <label htmlFor="tax-region" className="field-label">{country === "CA" ? "Province or territory" : "State"}</label>
              <select
                id="tax-region"
                key={country}
                name="region"
                defaultValue={current?.country === country ? current.region : ""}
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
            <Field id="tax-region" name="region" label="State, province or region (optional)" autoComplete="address-level1" defaultValue={current?.country === country ? current.region : undefined} error={fe.region} />
          )}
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
          />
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
              country
                ? "The number from the country you live in for tax. We seal it, and only ever show its last four characters."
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
          <Field
            id="tax-gst-number"
            name="gstNumber"
            label="GST/HST registration number"
            hint="9 digits, RT and 4 more, like 123456789 RT 0001."
            autoComplete="off"
            required
            defaultValue={current?.gstNumber}
            error={fe.gstNumber}
            className="mt-4 max-w-[320px]"
          />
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
 * The card an artist saves for what they may owe Blurbule (the user: "artists must save a card"). They agree to how it's
 * used first, then Stripe's form opens (or, in test mode, the test card fields).
 */
export function CardForm({ stripeKey, replacing }: { stripeKey: string | null; replacing: boolean }) {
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
        <span className="text-small text-ink">{DEBIT_CONSENT_TEXT}</span>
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
