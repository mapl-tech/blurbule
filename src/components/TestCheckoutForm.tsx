"use client";

import { useActionForm } from "./useActionForm";
import { useMemo, type ReactNode } from "react";
import { payWithTestCard, type CheckoutState } from "@/app/actions/commerce";

/**
 * `hold`: a live session, reserved on the card until the artist confirms, so the button says Reserve, not Pay. `extra`
 * goes under the card details, just above the button: the newsletter box (CheckoutNewsletter).
 */
export function TestCheckoutForm({ paymentId, totalLabel, hold = false, extra }: { paymentId: string; totalLabel: string; hold?: boolean; extra?: ReactNode }) {
  const action = useMemo(() => payWithTestCard.bind(null, paymentId), [paymentId]);
  const [state, formAction, pending] = useActionForm<CheckoutState, FormData>(action, undefined);
  return (
    <form onSubmit={formAction} className="flex flex-col gap-4">
      <div>
        <label htmlFor="card" className="field-label">Card number</label>
        <input id="card" name="card" className="input tabular-nums" inputMode="numeric" autoComplete="off" defaultValue="4242 4242 4242 4242" />
        <p className="field-hint">Test cards: 4242 4242 4242 4242 goes through, and 4000 0000 0000 0002 is declined.</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="exp" className="field-label">Expiry</label>
          <input id="exp" className="input" defaultValue="12 / 34" autoComplete="off" />
        </div>
        <div>
          <label htmlFor="cvc" className="field-label">CVC</label>
          <input id="cvc" className="input" defaultValue="123" inputMode="numeric" autoComplete="off" />
        </div>
      </div>
      {extra}
      {state?.error && <p className="notice notice-error" role="alert">{state.error}</p>}
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? (hold ? "Reserving…" : "Processing…") : hold ? `Reserve for ${totalLabel}` : `Pay ${totalLabel}`}
      </button>
    </form>
  );
}
