"use client";

import { useActionForm } from "./useActionForm";
import { haveLookChecked, type FormState } from "@/app/actions/studio";
import { formatUsd } from "@/lib/money";
import { CardAgreementBox } from "./CardAgreement";

function Status({ state }: { state: FormState }) {
  if (state?.error) return <p className="notice notice-error mt-3 text-small" role="alert">{state.error}</p>;
  if (state?.ok) return <p className="notice notice-success mt-3 text-small" role="status">{state.ok}</p>;
  return null;
}

/** What our team's check costs the artist now, worked out on the server (lib/look-checks.ts checkQuote). */
export type CheckQuoteView = {
  cents: number;
  /** "HST (Ontario, 13%)", for an artist who lives in Canada; null otherwise. */
  taxLabel: string | null;
  taxCents: number;
  cardFee: number;
  total: number;
};

/**
 * Paying for our team to check a tutorial (the user, 2026-12-17: the look verification, now $1.99): what it comes to line by
 * line, as checkout itemises it, and the total on the button, charged at once to the artist's saved card. `agree`: the
 * card was saved in the iPhone app, so the website's card agreement is asked once here (2026-12-29).
 */
export function CheckOfferForm({ lookId, quote, last4, agree = false }: { lookId: string; quote: CheckQuoteView; last4: string; agree?: boolean }) {
  const [state, onSubmit, pending] = useActionForm<FormState, FormData>(haveLookChecked.bind(null, lookId), undefined);
  return (
    <form onSubmit={onSubmit}>
      <dl className="receipt text-small">
        <div>
          <dt>Our team’s check</dt>
          <dd>{formatUsd(quote.cents)}</dd>
        </div>
        <div>
          <dt>Card processing fee</dt>
          <dd>{formatUsd(quote.cardFee)}</dd>
        </div>
        {quote.taxLabel && (
          <div>
            <dt>{quote.taxLabel}</dt>
            <dd>{formatUsd(quote.taxCents)}</dd>
          </div>
        )}
        <div className="receipt-total">
          <dt>Total</dt>
          <dd>{formatUsd(quote.total)}</dd>
        </div>
      </dl>
      {agree && !state?.ok && <CardAgreementBox error={state?.fieldErrors?.agree_card} className="mt-4" />}
      <button className="btn btn-primary mt-4 w-full" disabled={pending}>
        {pending ? "Paying…" : `Pay ${formatUsd(quote.total)}`}
      </button>
      <p className="mt-2 text-tag text-ink-2">Charged now to your card ending {last4}.</p>
      <Status state={state} />
    </form>
  );
}

/** After our team asked for changes: the artist made them, and asks for the check again, free. */
export function CheckAgainForm({ lookId }: { lookId: string }) {
  const [state, onSubmit, pending] = useActionForm<FormState, FormData>(haveLookChecked.bind(null, lookId), undefined);
  return (
    <form onSubmit={onSubmit}>
      <input type="hidden" name="again" value="1" />
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? "Sending…" : "Check it again, free"}
      </button>
      <Status state={state} />
    </form>
  );
}
