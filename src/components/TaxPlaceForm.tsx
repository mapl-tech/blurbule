"use client";

import { useMemo, useState } from "react";
import { useActionForm } from "./useActionForm";
import { setTaxPlace, type TaxPlaceState } from "@/app/actions/checkout";

/**
 * The learner's billing address, for GST/HST (actions/checkout.setTaxPlace; the owner's notes, 2026-12-16): a country
 * and, in Canada, the province or territory, chosen from a list (the user, 2026-12-30: "yes" to a dropdown instead of a
 * postal code; no state for the US, which isn't taxed). Only what the tax needs. Saved on their account, so they're only
 * asked again to change it. `countries` and `provinces` come from the server.
 */
export function TaxPlaceForm({
  paymentId,
  countries,
  provinces,
  initial,
  submitLabel = "Continue",
}: {
  paymentId: string;
  countries: [code: string, name: string][];
  provinces: [code: string, name: string][];
  initial: { country: string | null; province: string | null };
  submitLabel?: string;
}) {
  const action = useMemo(() => setTaxPlace.bind(null, paymentId), [paymentId]);
  const [state, onSubmit, pending] = useActionForm<TaxPlaceState, FormData>(action, undefined);
  const [country, setCountry] = useState(initial.country ?? "");
  const inCanada = country === "CA";
  const err = state?.fieldErrors ?? {};
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div>
        <label htmlFor="tax-country" className="field-label">Country</label>
        <select
          id="tax-country"
          name="country"
          className="input"
          required
          value={country}
          onChange={(e) => setCountry(e.target.value)}
          autoComplete="country"
          aria-invalid={err.country ? true : undefined}
          aria-describedby={err.country ? "tax-country-error" : undefined}
        >
          <option value="" disabled>
            Choose a country
          </option>
          {countries.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
        {err.country && <p id="tax-country-error" className="mt-1.5 text-label text-danger" role="alert">{err.country}</p>}
      </div>
      {inCanada && (
        <div>
          <label htmlFor="tax-province" className="field-label">Province or territory</label>
          <select
            id="tax-province"
            name="province"
            className="input"
            required
            defaultValue={initial.province && provinces.some(([c]) => c === initial.province) ? initial.province : ""}
            autoComplete="address-level1"
            aria-invalid={err.province ? true : undefined}
            aria-describedby={err.province ? "tax-province-hint tax-province-error" : "tax-province-hint"}
          >
            <option value="" disabled>
              Choose one
            </option>
            {provinces.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
          <p id="tax-province-hint" className="field-hint">It sets the tax rate.</p>
          {err.province && <p id="tax-province-error" className="mt-1.5 text-label text-danger" role="alert">{err.province}</p>}
        </div>
      )}
      {state?.error && (
        <p className="notice notice-error" role="alert">
          {state.error}
        </p>
      )}
      <button className="btn btn-primary w-full sm:w-auto sm:self-start" disabled={pending}>
        {pending ? "Saving…" : submitLabel}
      </button>
    </form>
  );
}
