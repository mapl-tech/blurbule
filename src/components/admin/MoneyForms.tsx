"use client";

import { useActionState, useId, useState, type ReactNode } from "react";
import type { MoneyState } from "@/app/actions/admin";

type Action = (prev: MoneyState, formData: FormData) => Promise<MoneyState>;

/**
 * One money decision on the admin page: its fields (passed in, rendered on the server), the button, and what came of it
 * underneath, read out to screen readers. The button says what it does, and is busy while it's being done.
 */
export function ActionForm({
  action,
  submit,
  children,
  tone = "secondary",
  className = "",
  describedBy,
}: {
  action: Action;
  submit: string;
  children?: ReactNode;
  tone?: "primary" | "secondary" | "ghost";
  className?: string;
  describedBy?: string;
}) {
  const [state, formAction, pending] = useActionState<MoneyState, FormData>(action, undefined);
  const id = useId();
  return (
    <form action={formAction} className={`flex flex-col gap-2 ${className}`} aria-describedby={describedBy}>
      {children}
      <button className={`btn btn-${tone} btn-sm self-start`} disabled={pending} aria-describedby={state ? id : undefined}>
        {pending ? "One moment…" : submit}
      </button>
      {state?.error && (
        <p id={id} className="text-label font-medium text-danger" role="alert">
          {state.error}
        </p>
      )}
      {state?.done && (
        <p id={id} className="text-label font-medium text-sage" role="status">
          {state.done}
        </p>
      )}
    </form>
  );
}

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
/** "56.19" or "$56.19" in cents, or null. */
const centsOf = (raw: string) => {
  const m = raw.trim().replace(/^\$/, "").match(/^(\d+)(?:\.(\d{1,2}))?$/);
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
};

/**
 * Refunding a learner, with what it costs whom worked out as our team types (the user, 2026-12-12: "charge to artist
 * calculated based on our refund doc"). The numbers follow payments.staffRefund: when it's the artist's fault the refund
 * comes out of their share (or, once they've been paid, they owe what they were sent), up to `most`, and a full refund
 * costs them Stripe's `fee` too; Blurbule covers the rest. When it isn't, Blurbule covers it all and the artist is paid.
 */
export function RefundForm({
  action,
  idPrefix,
  left,
  total,
  most,
  fee,
  feeGst = 0,
  sent,
  video,
  noteLabel = "Your words to the learner (optional)",
  hidden = {},
}: {
  action: Action;
  idPrefix: string;
  left: number;
  total: number;
  most: number;
  fee: number;
  /** The GST/HST on `fee` for an artist who lives in Canada. */
  feeGst?: number;
  sent: boolean;
  video: boolean;
  noteLabel?: string;
  /** Fields the action needs that aren't asked, such as a problem report's outcome. */
  hidden?: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState<MoneyState, FormData>(action, undefined);
  const [amount, setAmount] = useState((left / 100).toFixed(2));
  const [fault, setFault] = useState<"" | "artist" | "blurbule" | "nobody">("");
  const outId = useId();
  const cents = centsOf(amount);
  const valid = cents !== null && cents > 0 && cents <= left;
  const full = valid && cents >= left;
  const share = valid && fault === "artist" ? Math.min(cents, most) : 0;
  const cardFee = valid && fault === "artist" && full ? fee : 0;
  const cardFeeGst = cardFee > 0 ? feeGst : 0;
  const blurbule = valid ? cents - share : 0;
  const radio = "mt-0.5 size-5 shrink-0 accent-[var(--rose-700)]";
  return (
    <form action={formAction} className="flex flex-col gap-3">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${idPrefix}-amount`} className="text-label font-semibold text-ink">
          Amount to refund
        </label>
        <p id={`${idPrefix}-amount-hint`} className="-mt-1 text-tag text-ink-2">
          In dollars, up to {usd(left)}
          {left < total ? `, what’s left of the ${usd(total)} paid` : ", everything they paid"}.
        </p>
        <input
          id={`${idPrefix}-amount`}
          name="amount"
          required
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          pattern="\$?[0-9]+(\.[0-9]{1,2})?"
          className="input text-small tabular-nums"
          aria-describedby={`${idPrefix}-amount-hint`}
        />
      </div>
      <fieldset>
        <legend className="text-label font-semibold text-ink">Who pays for it</legend>
        <div className="mt-2 flex flex-col gap-2">
          {(
            [
              ["artist", "The artist: it was their fault"],
              ["blurbule", "Blurbule: our mistake"],
              ["nobody", "Blurbule: nobody’s fault"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex cursor-pointer items-start gap-3 text-small text-ink">
              <input type="radio" name="fault" value={value} required checked={fault === value} onChange={() => setFault(value)} className={radio} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div id={outId} aria-live="polite" className="rounded-[12px] bg-paper-2 px-4 py-3 text-small text-ink">
        {!valid ? (
          <p className="text-ink-2">Enter an amount from $0.01 to {usd(left)} to see who pays what.</p>
        ) : !fault ? (
          <p className="text-ink-2">Choose who pays to see what it costs the artist.</p>
        ) : fault === "artist" ? (
          <>
            <p className="font-semibold">
              The artist pays {usd(share + cardFee + cardFeeGst)}
              {sent ? ", charged to their card (or taken off their next payouts)" : ""}
            </p>
            <ul role="list" className="mt-1 flex flex-col gap-0.5 text-ink-2">
              <li>
                {sent ? `${usd(share)} of the share they were sent, back from them` : `${usd(share)} of their share isn’t sent to them`}
              </li>
              {cardFee > 0 ? (
                <li>
                  {usd(cardFee)}, the card processing fee, which isn’t given back on a refund
                  {cardFeeGst > 0 ? `, and ${usd(cardFeeGst)} GST/HST on it, as they live in Canada` : ""}
                </li>
              ) : (
                <li>No card processing fee: that’s only on a full refund</li>
              )}
              {blurbule > 0 && <li>Blurbule covers the other {usd(blurbule)} (its platform fees and the card processing)</li>}
            </ul>
          </>
        ) : (
          <p>
            <span className="font-semibold">Blurbule pays all {usd(cents!)}.</span> <span className="text-ink-2">The artist is paid for the sale as usual.</span>
          </p>
        )}
      </div>
      {video && (
        <label className="flex cursor-pointer items-start gap-3 text-small text-ink">
          <input type="checkbox" name="removeAccess" defaultChecked className={radio} />
          <span>Take the tutorial out of their library (usual for a full refund)</span>
        </label>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${idPrefix}-note`} className="text-label font-semibold text-ink">
          {noteLabel}
        </label>
        <textarea id={`${idPrefix}-note`} name="note" rows={2} maxLength={600} className="input text-small" />
      </div>
      <button className="btn btn-primary btn-sm self-start" disabled={pending} aria-describedby={outId}>
        {pending ? "One moment…" : valid ? `Refund ${usd(cents!)}` : "Refund the learner"}
      </button>
      {state?.error && (
        <p className="text-label font-medium text-danger" role="alert">
          {state.error}
        </p>
      )}
      {state?.done && (
        <p className="text-label font-medium text-sage" role="status">
          {state.done}
        </p>
      )}
    </form>
  );
}
