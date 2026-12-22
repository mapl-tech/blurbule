"use client";

import { useMemo, useState } from "react";
import { useActionForm } from "./useActionForm";
import { setTaxPlace, type TaxPlaceState } from "@/app/actions/checkout";

/**
 * The learner's billing address, for GST/HST (actions/checkout.setTaxPlace; the owner's notes, 2026-12-16): a country
 * and, in Canada, a postal code (and the territory, for a postal code starting with X, which is the Northwest
 * Territories or Nunavut). Only what the tax needs. Saved on their account, so they're only asked again to change it.
 * `countries` and `territories` come from the server.
 */
export function TaxPlaceForm({
  paymentId,
  countries,
  territories,
  initial,
  submitLabel = "Continue",
}: {
  paymentId: string;
  countries: [code: string, name: string][];
  territories: [code: string, name: string][];
  initial: { country: string | null; postalCode: string | null; province: string | null };
  submitLabel?: string;
}) {
  const action = useMemo(() => setTaxPlace.bind(null, paymentId), [paymentId]);
  const [state, onSubmit, pending] = useActionForm<TaxPlaceState, FormData>(action, undefined);
  const [country, setCountry] = useState(initial.country ?? "");
  const [postal, setPostal] = useState(initial.postalCode ?? "");
  const inCanada = country === "CA";
  // X is the Northwest Territories or Nunavut: the postal code alone doesn't say which.
  const askTerritory = inCanada && postal.trim().toUpperCase().startsWith("X");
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
          <label htmlFor="tax-postal" className="field-label">Postal code</label>
          <input
            id="tax-postal"
            name="postal_code"
            className="input max-w-[12rem] uppercase"
            required
            value={postal}
            onChange={(e) => setPostal(e.target.value)}
            autoComplete="postal-code"
            placeholder="K1A 0B1"
            aria-invalid={err.postal_code ? true : undefined}
            aria-describedby={err.postal_code ? "tax-postal-hint tax-postal-error" : "tax-postal-hint"}
          />
          <p id="tax-postal-hint" className="field-hint">It tells us your province, which sets the tax rate.</p>
          {err.postal_code && <p id="tax-postal-error" className="mt-1.5 text-label text-danger" role="alert">{err.postal_code}</p>}
        </div>
      )}
      {askTerritory && (
        <div>
          <label htmlFor="tax-province" className="field-label">Territory</label>
          <select
            id="tax-province"
            name="province"
            className="input"
            required
            defaultValue={initial.province && territories.some(([c]) => c === initial.province) ? initial.province : ""}
            aria-invalid={err.province ? true : undefined}
            aria-describedby={err.province ? "tax-province-error" : undefined}
          >
            <option value="" disabled>
              Choose one
            </option>
            {territories.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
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
