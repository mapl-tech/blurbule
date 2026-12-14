"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useActionForm } from "./useActionForm";
import { saveCardTestMode, savePayoutDetails, saveTaxDetails, startCardSetup, type FormState } from "@/app/actions/studio";
import { ADDRESS_COUNTRIES, US_STATES } from "@/lib/payout-countries";
import { DEBIT_CONSENT_TEXT } from "@/lib/legal";
import {
  IRS_CONSENT_LINE,
  W8BEN_CERTIFICATION,
  W9_CERTIFICATION,
  W9_CLASSIFICATIONS,
  W9_LLC_CODES,
  W9_LLC_NOTE,
  W9_US_PERSON,
} from "@/lib/tax-text";
import { CardSafety, StripeEmbedded } from "./CheckoutMethods";

// The forms on the Payouts page (the user, 2026-12-12): the account Wise pays the artist into, the tax form they sign
// before their first payout, and the card for anything they owe.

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
    <form onSubmit={action} className="flex flex-col gap-6" noValidate>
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
        <div hidden={wise}>
          <span id="acct-type-label" className="field-label">Account type</span>
          <div role="radiogroup" aria-labelledby="acct-type-label" aria-describedby={fe.accountType ? "acct-type-err" : undefined} className="flex flex-wrap gap-3">
            {(["checking", "savings"] as const).map((t) => (
              <label key={t} className="option-pill cursor-pointer has-[:checked]:border-rose-700 has-[:checked]:bg-blush-100">
                <input type="radio" name="accountType" value={t} defaultChecked={(current?.type ?? "checking") === t} className="mr-2 size-4 accent-[var(--berry)]" />
                {t === "checking" ? "Checking" : "Savings"}
              </label>
            ))}
          </div>
          <Err id="acct-type-err" msg={fe.accountType} />
        </div>
        <Field
          id="routing"
          name="routingNumber"
          label={wise ? "Routing number (ACH)" : "Routing number"}
          inputMode="numeric"
          autoComplete="off"
          maxLength={11}
          hint={wise ? "9 digits, in your Wise account’s US dollar details." : "9 digits, at the bottom left of a check or in your bank’s app."}
          error={fe.routingNumber}
          className="max-w-[320px]"
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="account-number" name="accountNumber" label="Account number" inputMode="numeric" autoComplete="off" maxLength={21} error={fe.accountNumber} />
          <Field id="account-number-again" name="accountNumberAgain" label="Account number again" inputMode="numeric" autoComplete="off" maxLength={21} error={fe.accountNumberAgain} />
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
        <Field id="acct-street" name="street" label="Street address" autoComplete="address-line1" defaultValue={current?.street} error={fe.street} />
        <div className="grid gap-5 sm:grid-cols-3">
          <Field id="acct-city" name="city" label="City or town" autoComplete="address-level2" defaultValue={current?.city} error={fe.city} />
          {us ? (
            <div>
              <label htmlFor="acct-state" className="field-label">State</label>
              <select id="acct-state" name="state" defaultValue={current?.state ?? ""} autoComplete="address-level1" className="input" aria-describedby={fe.state ? "acct-state-err" : undefined}>
                <option value="" disabled>Choose…</option>
                {STATE_OPTIONS}
              </select>
              <Err id="acct-state-err" msg={fe.state} />
            </div>
          ) : (
            <Field id="acct-region" name="state" label="State or region (optional)" autoComplete="address-level1" defaultValue={current?.state} />
          )}
          <Field id="acct-post" name="postCode" label={us ? "ZIP code" : "Postcode"} autoComplete="postal-code" defaultValue={current?.postCode} error={fe.postCode} />
        </div>
      </fieldset>
      <Status state={state} />
      <button className="btn btn-primary self-start" disabled={pending}>
        {pending ? "Checking with Wise…" : current ? "Save new account" : "Save account"}
      </button>
    </form>
  );
}

// ---------- Tax details ----------

export type TaxDefaults = {
  usPerson: "yes" | "no";
  legalName: string;
  businessName: string;
  classification: string;
  llcCode: string;
  otherText: string;
  citizenship: string;
  country: string;
  street: string;
  city: string;
  region: string;
  postCode: string;
  mailing: string;
  tinType: string;
};

/** The certification, set apart in a box as the IRS asks of a substitute form, with what the signer ticks. */
function Certification({ children }: { children: ReactNode }) {
  return <div className="rounded-[16px] border-2 border-line-strong bg-white p-4 text-small text-ink md:p-5">{children}</div>;
}

/**
 * The tax form an artist signs before their first payout: a substitute W-9 if they're a US person, a W-8BEN if they're
 * an individual who isn't. The certifications are the IRS's own words (lib/tax-text.ts). Tax numbers are never shown
 * again once saved, so they're typed afresh to change the form.
 */
export function TaxForm({ current, today }: { current: TaxDefaults | null; today: string }) {
  const [state, action, pending] = useActionForm<FormState, FormData>(saveTaxDetails, undefined);
  const fe = state?.fieldErrors ?? {};
  const [usPerson, setUsPerson] = useState<"yes" | "no" | "">(current?.usPerson ?? "");
  const [classification, setClassification] = useState(current?.classification ?? "individual");
  const [tinType, setTinType] = useState(current?.tinType === "ein" ? "ein" : "ssn");
  const [noFtin, setNoFtin] = useState(false);
  const w9 = usPerson === "yes";
  return (
    <form onSubmit={action} className="flex flex-col gap-6" noValidate>
      <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={fe.usPerson ? "us-person-err" : "us-person-hint"}>
        <legend className="field-label">Are you a US person for tax?</legend>
        <div className="flex flex-wrap gap-3">
          {[
            ["yes", "Yes: I fill in a W-9"],
            ["no", "No: I fill in a W-8BEN"],
          ].map(([value, label]) => (
            <label key={value} className="option-pill cursor-pointer has-[:checked]:border-rose-700 has-[:checked]:bg-blush-100">
              <input
                type="radio"
                name="usPerson"
                value={value}
                checked={usPerson === value}
                onChange={() => setUsPerson(value as "yes" | "no")}
                className="mr-2 size-4 accent-[var(--berry)]"
              />
              {label}
            </label>
          ))}
        </div>
        <details id="us-person-hint" className="mt-3 text-small text-ink-2">
          <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-ink">Who counts as a US person?</summary>
          <p className="mt-1">{W9_US_PERSON.intro}</p>
          <ul className="mt-2 list-disc pl-5">
            {W9_US_PERSON.items.map((i) => <li key={i}>{i}</li>)}
          </ul>
          <p className="mt-2">If you’re not sure, a tax adviser can tell you. Companies outside the United States: contact us instead.</p>
        </details>
        <Err id="us-person-err" msg={fe.usPerson} />
      </fieldset>

      {w9 && (
        <>
          <fieldset className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
            <legend className="mb-3 text-body font-semibold text-ink">Form W-9</legend>
            <Field id="tax-name" name="legalName" label="1. Name (for a sole proprietor, the owner’s name)" autoComplete="name" defaultValue={current?.legalName} error={fe.legalName} />
            <Field id="tax-business" name="businessName" label="2. Business name, if different (optional)" autoComplete="organization" defaultValue={current?.businessName} error={fe.businessName} />
            <div>
              <label htmlFor="tax-class" className="field-label">3a. Federal tax classification</label>
              <select id="tax-class" name="classification" value={classification} onChange={(e) => setClassification(e.target.value)} className="input max-w-[360px]" aria-describedby={fe.classification ? "tax-class-err" : undefined}>
                {W9_CLASSIFICATIONS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select>
              <Err id="tax-class-err" msg={fe.classification} />
            </div>
            {classification === "llc" && (
              <div>
                <label htmlFor="tax-llc" className="field-label">The LLC’s tax classification</label>
                <select id="tax-llc" name="llcCode" defaultValue={current?.llcCode ?? ""} className="input max-w-[360px]" aria-describedby={`tax-llc-hint${fe.llcCode ? " tax-llc-err" : ""}`}>
                  <option value="" disabled>Choose…</option>
                  {W9_LLC_CODES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
                <p id="tax-llc-hint" className="field-hint">{W9_LLC_NOTE}</p>
                <Err id="tax-llc-err" msg={fe.llcCode} />
              </div>
            )}
            {classification === "other" && <Field id="tax-other" name="otherText" label="Your tax classification" defaultValue={current?.otherText} error={fe.otherText} />}
            <Field id="tax-street" name="street" label="5. Address (number, street, and apt. or suite no.)" autoComplete="address-line1" defaultValue={current?.street} error={fe.street} />
            <div className="grid gap-5 sm:grid-cols-3">
              <Field id="tax-city" name="city" label="6. City" autoComplete="address-level2" defaultValue={current?.city} error={fe.city} />
              <div>
                <label htmlFor="tax-state" className="field-label">State</label>
                <select id="tax-state" name="state" defaultValue={current?.region ?? ""} autoComplete="address-level1" className="input" aria-describedby={fe.state ? "tax-state-err" : undefined}>
                  <option value="" disabled>Choose…</option>
                  {STATE_OPTIONS}
                </select>
                <Err id="tax-state-err" msg={fe.state} />
              </div>
              <Field id="tax-zip" name="zip" label="ZIP code" autoComplete="postal-code" inputMode="numeric" defaultValue={current?.postCode} error={fe.zip} />
            </div>
          </fieldset>
          <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
            <legend className="mb-2 text-body font-semibold text-ink">Part I. Taxpayer Identification Number (TIN)</legend>
            <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Kind of number">
              {[
                ["ssn", "Social Security number (or ITIN)"],
                ["ein", "Employer Identification Number"],
              ].map(([value, label]) => (
                <label key={value} className="option-pill cursor-pointer has-[:checked]:border-rose-700 has-[:checked]:bg-blush-100">
                  <input type="radio" name="tinType" value={value} checked={tinType === value} onChange={() => setTinType(value)} className="mr-2 size-4 accent-[var(--berry)]" />
                  {label}
                </label>
              ))}
            </div>
            <Err id="tax-tintype-err" msg={fe.tinType} />
            <Field
              id="tax-tin"
              name="tin"
              label={tinType === "ein" ? "EIN" : "SSN or ITIN"}
              inputMode="numeric"
              autoComplete="off"
              maxLength={11}
              hint="The number must match the name on line 1. We seal it and only ever show its last four digits."
              error={fe.tin}
              className="max-w-[320px]"
            />
          </fieldset>
          <Certification>
            <p className="font-bold">Part II. Certification</p>
            <p className="mt-2 font-bold">{W9_CERTIFICATION.intro}</p>
            <ol className="mt-2 flex flex-col gap-1.5 font-bold">
              {W9_CERTIFICATION.items.map((i) => <li key={i}>{i}</li>)}
            </ol>
            <p className="mt-3">{W9_CERTIFICATION.instructions}</p>
            <p className="mt-3">This form has no FATCA exemption code, so item 4 doesn’t apply.</p>
            <label className="mt-4 flex cursor-pointer gap-3">
              <input type="checkbox" name="backup" className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
              <span>Cross out item 2: the IRS has told me I’m currently subject to backup withholding.</span>
            </label>
          </Certification>
        </>
      )}

      {usPerson === "no" && (
        <>
          <fieldset className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
            <legend className="mb-3 text-body font-semibold text-ink">Form W-8BEN, Part I</legend>
            <Field id="tax-name" name="legalName" label="1. Name of individual who is the beneficial owner" autoComplete="name" defaultValue={current?.legalName} error={fe.legalName} />
            <div className="max-w-[360px]">
              <label htmlFor="tax-citizen" className="field-label">2. Country of citizenship</label>
              <select id="tax-citizen" name="citizenship" defaultValue={current?.citizenship ?? ""} className="input" aria-describedby={fe.citizenship ? "tax-citizen-err" : undefined}>
                <option value="" disabled>Choose…</option>
                {COUNTRY_OPTIONS}
              </select>
              <Err id="tax-citizen-err" msg={fe.citizenship} />
            </div>
            <Field
              id="tax-street"
              name="street"
              label="3. Permanent residence address (street, apt. or suite no., or rural route)"
              hint="Do not use a P.O. box or in-care-of address."
              autoComplete="address-line1"
              defaultValue={current?.street}
              error={fe.street}
            />
            <div className="grid gap-5 sm:grid-cols-3">
              <Field id="tax-city" name="city" label="City or town" autoComplete="address-level2" defaultValue={current?.city} error={fe.city} />
              <Field id="tax-region" name="region" label="State or province" autoComplete="address-level1" defaultValue={current?.region} error={fe.region} />
              <Field id="tax-post" name="postCode" label="Postal code" autoComplete="postal-code" defaultValue={current?.postCode} error={fe.postCode} />
            </div>
            <div className="max-w-[360px]">
              <label htmlFor="tax-country" className="field-label">Country</label>
              <select id="tax-country" name="country" defaultValue={current?.country ?? ""} autoComplete="country" className="input" aria-describedby={fe.country ? "tax-country-err" : undefined}>
                <option value="" disabled>Choose…</option>
                {COUNTRY_OPTIONS}
              </select>
              <Err id="tax-country-err" msg={fe.country} />
            </div>
            <Field id="tax-mailing" name="mailing" label="4. Mailing address, if different from above (optional)" autoComplete="off" defaultValue={current?.mailing} error={fe.mailing} />
            <Field
              id="tax-ustin"
              name="usTin"
              label="5. U.S. taxpayer identification number (SSN or ITIN), if you have one (optional)"
              inputMode="numeric"
              autoComplete="off"
              maxLength={11}
              error={fe.usTin}
              className="max-w-[420px]"
            />
            <div>
              <Field
                id="tax-ftin"
                name="ftin"
                label="6a. Foreign tax identifying number"
                hint="Your tax number from the country you live in. We seal it and only ever show its last four characters."
                autoComplete="off"
                disabled={noFtin}
                error={fe.ftin}
                className="max-w-[420px]"
              />
              <label className="mt-3 flex cursor-pointer items-center gap-3 text-small">
                <input type="checkbox" name="ftinNotRequired" checked={noFtin} onChange={(e) => setNoFtin(e.target.checked)} className="size-5 shrink-0 accent-[var(--berry)]" />
                6b. Check if FTIN not legally required
              </label>
            </div>
            <Field id="tax-birth" name="birthDate" label="8. Date of birth" type="date" autoComplete="bday" error={fe.birthDate} className="max-w-[240px]" />
            <p className="text-small text-ink-2">
              Part II (claim of tax treaty benefits) isn’t included here. If you need to claim treaty benefits, contact us.
            </p>
          </fieldset>
          <Certification>
            <p className="font-bold">Part III. Certification</p>
            <p className="mt-2 font-bold">{W8BEN_CERTIFICATION.intro}</p>
            <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 font-bold">
              {W8BEN_CERTIFICATION.items.map((i) => <li key={i}>{i}</li>)}
            </ul>
            {W8BEN_CERTIFICATION.after.map((p) => <p key={p} className="mt-3 font-bold">{p}</p>)}
            <label className="mt-4 flex cursor-pointer gap-3 font-bold">
              <input type="checkbox" name="capacity" aria-describedby={fe.capacity ? "tax-capacity-err" : undefined} className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
              <span>{W8BEN_CERTIFICATION.capacity}</span>
            </label>
            <Err id="tax-capacity-err" msg={fe.capacity} />
          </Certification>
        </>
      )}

      {usPerson && (
        <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
          <legend className="mb-2 text-body font-semibold text-ink">Sign</legend>
          {w9 && <p className="text-small font-bold text-ink">{IRS_CONSENT_LINE}</p>}
          <label className="flex cursor-pointer gap-3 text-small text-ink">
            <input type="checkbox" name="certify" aria-describedby={fe.certify ? "tax-certify-err" : undefined} className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
            <span>
              I’ve read the certification above, and I sign this form electronically, under penalties of perjury, by typing my
              full name below.
            </span>
          </label>
          <Err id="tax-certify-err" msg={fe.certify} />
          <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
            <Field
              id="tax-sign"
              name="signature"
              label={w9 ? "Signature of U.S. person: your full name" : "Signature of beneficial owner: your full name"}
              autoComplete="name"
              error={fe.signature}
            />
            <div>
              <span className="field-label">Date</span>
              <p className="flex min-h-12 items-center text-body text-ink tabular-nums">{today}</p>
            </div>
          </div>
        </fieldset>
      )}

      <Status state={state} />
      {usPerson && (
        <button className="btn btn-primary self-start" disabled={pending}>
          {pending ? "Saving…" : `Sign and save ${w9 ? "W-9" : "W-8BEN"}`}
        </button>
      )}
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
