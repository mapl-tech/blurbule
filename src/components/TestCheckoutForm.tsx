"use client";

import { useActionForm } from "./useActionForm";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { payWithTestCard, type CheckoutState } from "@/app/actions/commerce";
import { CardTile } from "./SavedCards";

/** A card the learner saved (lib/learner-cards.ts) that hasn't expired, as checkout offers it. */
export type CheckoutCard = { id: string; name: string; exp: string };

/** One choice under "Pay with", like the payout form's (PayoutForms.tsx). */
const CHOICE =
  "flex cursor-pointer items-center gap-3 rounded-[16px] border-2 border-line-strong bg-white p-4 has-[:checked]:border-rose-700 has-[:checked]:bg-blush-100 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--rose-700)]";

/**
 * Test mode's stand-in for Stripe's form. `hold`: a live session, reserved on the card until the artist confirms, so the
 * button says Reserve, not Pay. `extra` goes under the card details, just above the button: the newsletter box
 * (CheckoutNewsletter). `cards`: the cards they saved, offered first, newest first, as Stripe's form offers them, and
 * `canSave`: a new card can be saved for next time (never ticked for them), when buying or booking.
 */
export function TestCheckoutForm({
  paymentId,
  totalLabel,
  hold = false,
  extra,
  cards = [],
  canSave = false,
}: {
  paymentId: string;
  totalLabel: string;
  hold?: boolean;
  extra?: ReactNode;
  cards?: CheckoutCard[];
  canSave?: boolean;
}) {
  const action = useMemo(() => payWithTestCard.bind(null, paymentId), [paymentId]);
  const [state, formAction, pending] = useActionForm<CheckoutState, FormData>(action, undefined);
  const [use, setUse] = useState(() => cards[0]?.id ?? "new");
  const id = useId();
  const fresh = use === "new";
  // A card mistake marks its field (read out with the message) and takes the person to it: the field, or the card
  // they chose.
  const form = useRef<HTMLFormElement>(null);
  const bad = state?.field;
  useEffect(() => {
    const where = state?.field === "use" ? "input[name=use]:checked" : state?.field ? `#${state.field}` : null;
    if (where) form.current?.querySelector<HTMLInputElement>(where)?.focus();
  }, [state]);
  const errorId = `${id}-error`;
  // Shown where the mistake is: under the card fields, or under the card choice; anything else above the button.
  const errorNote = state?.error ? <p id={errorId} className="notice notice-error" role="alert">{state.error}</p> : null;
  const inFields = bad === "card" || bad === "exp" || bad === "cvc";
  const marked = (field: string, hint?: string) => ({
    "aria-invalid": bad === field || undefined,
    "aria-describedby": [hint, bad === field ? errorId : null].filter(Boolean).join(" ") || undefined,
  });
  return (
    <form ref={form} onSubmit={formAction} className="flex flex-col gap-4">
      {cards.length > 0 && (
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className="field-label">Pay with</legend>
          <div className="flex flex-col gap-2.5">
            {cards.map((c) => (
              <label key={c.id} className={CHOICE}>
                <input type="radio" name="use" value={c.id} checked={use === c.id} onChange={() => setUse(c.id)} className="size-5 shrink-0 accent-[var(--berry)]" aria-describedby={bad === "use" && use === c.id ? errorId : undefined} />
                <CardTile />
                <span className="min-w-0">
                  <span className="block font-semibold text-ink [overflow-wrap:anywhere]">{c.name}</span>
                  <span className="block text-small tabular-nums text-ink-2">Expires {c.exp}</span>
                </span>
              </label>
            ))}
            <label className={CHOICE}>
              <input type="radio" name="use" value="new" checked={fresh} onChange={() => setUse("new")} className="size-5 shrink-0 accent-[var(--berry)]" />
              <span className="font-semibold text-ink">A new card</span>
            </label>
          </div>
        </fieldset>
      )}
      {bad === "use" && errorNote}
      {fresh && (
        <>
          <div>
            <label htmlFor="card" className="field-label">Card number</label>
            <input id="card" name="card" className="input tabular-nums" inputMode="numeric" autoComplete="off" defaultValue="4242 4242 4242 4242" {...marked("card", "card-hint")} />
            <p id="card-hint" className="field-hint">Test cards: 4242 4242 4242 4242 goes through, and 4000 0000 0000 0002 is declined.</p>
          </div>
          <div className="grid grid-cols-2 items-end gap-3">
            <div>
              <label htmlFor="exp" className="field-label">Expiry (MM/YY)</label>
              <input id="exp" name="exp" className="input tabular-nums" defaultValue="12 / 34" autoComplete="off" {...marked("exp")} />
            </div>
            <div>
              <label htmlFor="cvc" className="field-label">CVC</label>
              <input id="cvc" name="cvc" className="input tabular-nums" defaultValue="123" inputMode="numeric" autoComplete="off" {...marked("cvc")} />
            </div>
          </div>
          {inFields && errorNote}
          {canSave && (
            <div className="flex items-start gap-3">
              <input id={`${id}-save`} type="checkbox" name="save" value="yes" aria-describedby={`${id}-save-note`} className="mt-0.5 size-5 shrink-0 cursor-pointer accent-[var(--berry)]" />
              <div>
                <label htmlFor={`${id}-save`} className="cursor-pointer text-small font-semibold text-ink">
                  Save this card for next time
                </label>
                <p id={`${id}-save-note`} className="text-label text-ink-2">
                  It’s only used when you choose it at checkout. You can remove it on your Payments page.
                </p>
              </div>
            </div>
          )}
        </>
      )}
      {extra}
      {!inFields && bad !== "use" && errorNote}
      <button className="btn btn-primary btn-lg w-full" disabled={pending}>
        <svg viewBox="0 0 20 20" aria-hidden className="size-5 shrink-0">
          <rect x="4" y="9" width="12" height="8.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M7 9V6.5a3 3 0 0 1 6 0V9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        {pending ? (hold ? "Reserving…" : "Processing…") : hold ? `Reserve for ${totalLabel}` : `Pay ${totalLabel}`}
      </button>
    </form>
  );
}
