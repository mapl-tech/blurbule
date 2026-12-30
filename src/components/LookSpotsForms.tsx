"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useActionForm } from "./useActionForm";
import { agreeCardForSpots, buyLookSpots, payOwedNow, saveRenewalChoice, type FormState } from "@/app/actions/studio";
import { CardAgreementBox } from "./CardAgreement";
import { MIN_CARD_CHARGE_CENTS, formatUsd } from "@/lib/money";
import { FREE_LOOKS, SPOT_BUNDLES, SPOT_CENTS, looksWords, spotsMonthCents } from "@/lib/look-spot-rules";

function Status({ state }: { state: FormState }) {
  if (state?.error) return <p className="notice notice-error mt-4" role="alert">{state.error}</p>;
  if (state?.ok) return <p className="notice notice-success mt-4" role="status">{state.ok}</p>;
  return null;
}

/** What buying `n` look spots costs now, worked out on the server (lib/look-spots.ts spotQuotes). */
export type SpotQuoteView = {
  n: number;
  /** The spots' price: their share of what's left of the running month, or a new month (lib/look-spots.ts monthEnd). */
  cents: number;
  /** "HST (Ontario, 13%)", for an artist who lives in Canada, on the spots and the card fee; null otherwise. */
  taxLabel: string | null;
  taxCents: number;
  cardFee: number;
  total: number;
  prorated: boolean;
  /** What the same spots cost one at a time (SPOT_CENTS each, shared out the same way), to show what a bundle saves. */
  singleCents: number;
  /** Rounded up so the charge comes to 50¢, the least a card can be charged (lib/look-spots.ts atLeastMin). */
  raised: boolean;
  /** Days they last. */
  days: number;
  /** "January 12": when they end. */
  until: string;
};

const spotsWords = (n: number) => (n === 1 ? "1 look spot" : `${n} look spots`);

/** Closes the popup (SpotPopup) a form's button is in. */
const closePopup = (e: React.MouseEvent<HTMLButtonElement>) => e.currentTarget.closest("dialog")?.close();

/**
 * Buying look spots (the user, 2026-12-12: any number, the card fee itemised): how many, what it comes to line by line,
 * and the total on the button, charged at once to the artist's saved card. One spot is chosen to start with. Bundles
 * cost less (look-spot-rules.SPOT_BUNDLES; the user, 2026-12-19): one tap chooses one, and the saving shows. `agree`:
 * the card was saved in the iPhone app, so the website's card agreement is asked once here (2026-12-29).
 */
export function BuySpotsForm({ quotes, last4, agree = false }: { quotes: SpotQuoteView[]; last4: string; agree?: boolean }) {
  const max = quotes.length;
  const [raw, setRaw] = useState("1");
  const n = Math.min(max, Math.max(1, Math.floor(Number(raw)) || 1));
  const q = quotes[n - 1];
  const [state, onSubmit, pending] = useActionForm<FormState, FormData>(buyLookSpots, undefined);
  const step = (by: number) => setRaw(String(Math.min(max, Math.max(1, n + by))));
  return (
    <form onSubmit={onSubmit}>
      <label htmlFor="spots-n" className="field-label">
        How many look spots?
      </label>
      <div className="flex items-center gap-2">
        <button type="button" className="spot-step" onClick={() => step(-1)} disabled={n <= 1} aria-label="One fewer look spot">
          <span aria-hidden="true">−</span>
        </button>
        <input
          id="spots-n"
          name="spots"
          type="number"
          inputMode="numeric"
          min={1}
          max={max}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          onBlur={() => setRaw(String(n))}
          className="input spot-count w-20 text-center tabular-nums"
          aria-describedby="spots-n-hint"
        />
        <button type="button" className="spot-step" onClick={() => step(1)} disabled={n >= max} aria-label="One more look spot">
          <span aria-hidden="true">+</span>
        </button>
      </div>
      <p id="spots-n-hint" className="field-hint mt-1.5">
        One for each look you want to add, up to {max} at a time. Bundles cost less:
      </p>
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Bundles">
        {SPOT_BUNDLES.filter((b) => b.spots <= max).map((b) => (
          <button
            key={b.spots}
            type="button"
            className="spot-bundle"
            aria-pressed={n === b.spots}
            onClick={() => setRaw(String(b.spots))}
          >
            {b.spots} for {formatUsd(spotsMonthCents(b.spots))}
          </button>
        ))}
      </div>
      <dl className="receipt mt-6" aria-live="polite">
        <div>
          <dt>
            {spotsWords(n)}
            {q.prorated ? `, until ${q.until} (${q.days === 1 ? "1 day" : `${q.days} days`})` : `, for a month, until ${q.until}`}
          </dt>
          <dd>{formatUsd(q.cents)}</dd>
        </div>
        <div>
          <dt>Card processing fee</dt>
          <dd>{formatUsd(q.cardFee)}</dd>
        </div>
        {q.taxLabel && (
          <div>
            <dt>{q.taxLabel}</dt>
            <dd>{formatUsd(q.taxCents)}</dd>
          </div>
        )}
        <div className="receipt-total">
          <dt>Total</dt>
          <dd>{formatUsd(q.total)}</dd>
        </div>
      </dl>
      {q.raised ? (
        <p className="mt-2 text-small text-ink-2">Rounded up to {formatUsd(MIN_CARD_CHARGE_CENTS)} in all, the least a card can be charged.</p>
      ) : (
        q.singleCents > q.cents && (
          <p className="mt-2 text-small text-ink-2">
            Bundle price: {formatUsd(q.cents)} instead of {formatUsd(q.singleCents)} at {formatUsd(SPOT_CENTS)} a spot.
          </p>
        )
      )}
      {agree && !state?.ok && <CardAgreementBox error={state?.fieldErrors?.agree_card} />}
      <Status state={state} />
      {/* In its popup (SpotActions): Cancel beside Pay, as in the site's other popup (CheckNudge), and Done once it's paid. */}
      {state?.ok ? (
        <div className="mt-6 flex justify-end">
          <button type="button" className="btn btn-primary w-full sm:w-auto" onClick={closePopup}>
            Done
          </button>
        </div>
      ) : (
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          <button type="button" className="btn btn-secondary w-full sm:w-auto" onClick={closePopup}>
            Cancel
          </button>
          <button className="btn btn-primary w-full sm:w-auto" disabled={pending}>
            {pending ? "Paying…" : `Pay ${formatUsd(q.total)}`}
          </button>
        </div>
      )}
      <p className="mt-3 text-small text-ink-2">
        Charged now to your card ending {last4}. On {q.until}, and on the same date each month after, your look spots renew for
        every look above your free ones that you have then. To pay less, choose which looks renew with Cancel renewal. Look
        spots aren’t refunded, used or not.
      </p>
    </form>
  );
}

/**
 * The website's card agreement, ticked before a renewal of their look spots, for a card saved in the iPhone app under
 * its shorter agreement (the user approved the card agreement proposal, 2026-12-29): until then the renewal isn't
 * charged to it, and the looks it pays for are hidden until it's paid (lib/look-spots.ts renewalUnpaid). Always on the
 * page where it may be needed (`show`: it's needed now), so once they've agreed and the page refreshes without it, its
 * thanks stays on screen in its place.
 */
export function RenewAgreeForm({ show }: { show: boolean }) {
  const [state, onSubmit, pending] = useActionForm<FormState, FormData>(agreeCardForSpots, undefined);
  if (state?.ok) return <p className="notice notice-success mt-5" role="status">{state.ok}</p>;
  if (!show) return null;
  return (
    <form onSubmit={onSubmit} className="mt-5 max-w-[40rem]">
      <CardAgreementBox error={state?.fieldErrors?.agree_card} className="" />
      <Status state={state} />
      <button className="btn btn-primary mt-4 w-full sm:w-auto" disabled={pending}>
        {pending ? "Saving…" : "Agree"}
      </button>
    </form>
  );
}

/**
 * Paying what the artist owes now with their saved card (actions/studio.ts payOwedNow), after a renewal of their look
 * spots couldn't be charged: their hidden looks come back once it's paid. Everything they owe is paid at once. `agree`:
 * the card was saved in the iPhone app, so the website's card agreement is asked once here (2026-12-29).
 */
export function PayOwedForm({ owe, total, tax, raised, last4, more, agree = false }: {
  owe: number;
  total: number;
  /** GST/HST on the card fee, for an artist who lives in Canada (payments.settleCharge): "HST (Ontario, 13%)". */
  tax: { label: string; cents: number } | null;
  /** Rounded up to the least a card can be charged. */
  raised: boolean;
  last4: string;
  more: boolean;
  agree?: boolean;
}) {
  const [state, onSubmit, pending] = useActionForm<FormState, FormData>(payOwedNow, undefined);
  return (
    <form onSubmit={onSubmit} className="mt-5 max-w-[30rem]">
      <dl className="receipt">
        <div>
          <dt>{more ? "What you owe, your look spots included" : "What you owe"}</dt>
          <dd>{formatUsd(owe)}</dd>
        </div>
        <div>
          <dt>Card processing fee</dt>
          <dd>{formatUsd(total - owe - (tax?.cents ?? 0))}</dd>
        </div>
        {tax && (
          <div>
            <dt>{tax.label} on the card processing fee</dt>
            <dd>{formatUsd(tax.cents)}</dd>
          </div>
        )}
        <div className="receipt-total">
          <dt>Total</dt>
          <dd>{formatUsd(total)}</dd>
        </div>
      </dl>
      {raised && (
        <p className="mt-2 text-small text-ink-2">Rounded up to {formatUsd(MIN_CARD_CHARGE_CENTS)} in all, the least a card can be charged.</p>
      )}
      {agree && !state?.ok && <CardAgreementBox error={state?.fieldErrors?.agree_card} />}
      <button className="btn btn-primary mt-6 w-full sm:w-auto" disabled={pending}>
        {pending ? "Paying…" : `Pay ${formatUsd(total)} now`}
      </button>
      <p className="mt-3 text-small text-ink-2">Charged now to your card ending {last4}.</p>
      <Status state={state} />
    </form>
  );
}

/**
 * The look spots' buttons, side by side: Buy look spots (the user, 2026-12-18: "the 'buy look spot' is a button and that
 * should be obvious") and Cancel renewal (the user, 2026-12-18), each opening its form in a popup (the user, 2026-12-20:
 * "this should open a popup instead", then "cancel renewal popup too"). Both white, as Save a card: New look is the
 * page's one red button (the user, 2026-12-20: "lots of red buttons here, can this be designed better"). `open`: sent
 * here to buy one (?spot=1, with no room left), or to choose which looks renew, that popup opens with the page.
 */
export function SpotActions({ buy, renew, open: first }: { buy: ReactNode | null; renew: ReactNode | null; open: "buy" | "renew" | null }) {
  const buyPopup = useRef<HTMLDialogElement>(null);
  const renewPopup = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const popup = first === "buy" ? buyPopup : first === "renew" ? renewPopup : null;
    if (!popup) return;
    const frame = requestAnimationFrame(() => popup.current?.showModal());
    return () => cancelAnimationFrame(frame);
  }, [first]);
  return (
    <div>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        {buy && (
          <button type="button" aria-haspopup="dialog" onClick={() => buyPopup.current?.showModal()} className="btn btn-secondary w-full sm:w-auto">
            Buy look spots
          </button>
        )}
        {renew && (
          <button type="button" aria-haspopup="dialog" onClick={() => renewPopup.current?.showModal()} className="btn btn-secondary w-full sm:w-auto">
            Cancel renewal
          </button>
        )}
      </div>
      {buy && (
        <SpotPopup ref={buyPopup} title="Buy look spots">
          {buy}
        </SpotPopup>
      )}
      {renew && (
        <SpotPopup ref={renewPopup} id="spots-renew" title="Cancel renewal">
          {renew}
        </SpotPopup>
      )}
    </div>
  );
}

/**
 * One of the look spots' popups, as the site's other popup (CheckNudge): its title, a close button, then its form, which
 * Escape, the form's own Cancel or Close, or the close button shut. Each time it closes, its form starts afresh for the
 * next time (one spot; the looks ticked as they're saved; no message from the last time).
 */
function SpotPopup({ ref, id, title, children }: { ref: React.RefObject<HTMLDialogElement | null>; id?: string; title: string; children: ReactNode }) {
  const [round, setRound] = useState(0);
  const titleId = useId();
  return (
    <dialog
      ref={ref}
      id={id}
      aria-labelledby={titleId}
      onClose={() => setRound((r) => r + 1)}
      className="m-auto max-h-[calc(100dvh-24px)] w-[min(calc(100%-24px),520px)] overflow-y-auto rounded-[28px] border-0 bg-paper p-5 text-left text-ink shadow-[0_28px_70px_-28px_rgb(58_29_25/0.55)] backdrop:bg-[rgb(58_29_25/0.5)] sm:p-7"
    >
      <div className="flex items-start justify-between gap-4">
        <h2 id={titleId} className="display pt-2 text-[22px] leading-tight text-ink">
          {title}
        </h2>
        {/* First in the popup, so it's what has focus as it opens, rather than the number (a phone's keyboard). */}
        <button
          type="button"
          onClick={() => ref.current?.close()}
          aria-label="Close"
          className="-mt-1 -mr-2 grid size-11 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-blush-100 hover:text-ink"
        >
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" className="size-5">
            <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <div key={round} className="mt-4">
        {children}
      </div>
    </dialog>
  );
}

/** What renewing a number of looks above the free ones costs, worked out on the server (lib/look-spots.ts renewalQuotes). */
export type RenewQuoteView = {
  cents: number;
  /** "HST (Ontario, 13%)", for an artist who lives in Canada; null otherwise. */
  taxLabel: string | null;
  taxCents: number;
  cardFee: number;
  total: number;
};

/** One of the artist's looks, to choose whether it renews: what it counts as, and whether it renews now. */
export type RenewLookView = { id: string; title: string; weight: number; renews: boolean };

/**
 * Choosing which looks renew (the user, 2026-12-18: "the cancel renewal button would mean they can choose how many looks
 * they want to renew and the renewal payment will be adjusted accordingly with the extra (unpaid) look spot deleted",
 * and "a": the looks they don't renew are deleted). Every look that counts, ticked when it renews, and what the renewal
 * comes to as they tick. A look they untick stays until the renewal date, then is deleted (lib/look-spots.ts).
 */
export function RenewChoiceForm({ looks, quotes, day, last4 }: { looks: RenewLookView[]; quotes: RenewQuoteView[]; day: string; last4: string | null }) {
  const [keep, setKeep] = useState(() => new Set(looks.filter((l) => l.renews).map((l) => l.id)));
  const [state, onSubmit, pending] = useActionForm<FormState, FormData>(saveRenewalChoice, undefined);
  const kept = looks.filter((l) => keep.has(l.id));
  const counts = kept.reduce((n, l) => n + l.weight, 0);
  const extra = Math.max(0, counts - FREE_LOOKS);
  const q = quotes[Math.min(extra, quotes.length - 1)];
  const off = looks.length - kept.length;
  const tick = (id: string, on: boolean) =>
    setKeep((k) => {
      const next = new Set(k);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return (
    <form onSubmit={onSubmit}>
      <fieldset>
        <legend className="field-label">Which looks renew on {day}?</legend>
        <p className="field-hint mt-1">
          Untick a look to stop paying for it. It stays until {day}, then it’s deleted. Learners who bought or booked it keep it.
        </p>
        <ul role="list" className="mt-4 divide-y divide-line rounded-[18px] border border-line">
          {looks.map((l) => {
            const on = keep.has(l.id);
            return (
              <li key={l.id}>
                <input type="hidden" name="shown" value={l.id} />
                {/* The note goes under the name on a phone, so the name keeps the row's width. */}
                <label className="flex min-h-12 cursor-pointer items-start gap-3 px-4 py-3 sm:items-center">
                  <input type="checkbox" name="keep" value={l.id} checked={on} onChange={(e) => tick(l.id, e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--berry)] sm:mt-0" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className={`min-w-0 [overflow-wrap:anywhere] ${on ? "text-ink" : "text-ink-2"}`}>{l.title}</span>
                    {!on ? (
                      <span className="shrink-0 text-small font-semibold text-danger">Deleted on {day}</span>
                    ) : l.weight > 1 ? (
                      <span className="shrink-0 text-small text-ink-2">Counts as 2</span>
                    ) : null}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <div aria-live="polite">
        <p className="mt-5 text-ink">
          {off === 0 ? `You keep all ${looksWords(looks.length)}` : `You keep ${kept.length} of your ${looksWords(looks.length)}`}
          {counts !== kept.length ? `, which count as ${counts}` : ""}
          {extra
            ? `: your ${FREE_LOOKS} free ones, and ${extra} above them that ${extra === 1 ? "renews" : "renew"}.`
            : `${kept.length ? ", all free" : ""}, so nothing renews on ${day}.`}
        </p>
        {extra > 0 && (
          <dl className="receipt mt-4">
            <div>
              <dt>
                {extra === 1 ? "1 look spot" : `${extra} look spots`}, for a month from {day}
              </dt>
              <dd>{formatUsd(q.cents)}</dd>
            </div>
            <div>
              <dt>Card processing fee</dt>
              <dd>{formatUsd(q.cardFee)}</dd>
            </div>
            {q.taxLabel && (
              <div>
                <dt>{q.taxLabel}</dt>
                <dd>{formatUsd(q.taxCents)}</dd>
              </div>
            )}
            <div className="receipt-total">
              <dt>Total on {day}</dt>
              <dd>{formatUsd(q.total)}</dd>
            </div>
          </dl>
        )}
      </div>
      <Status state={state} />
      {/* In its popup (SpotActions): Close beside the button, as "Cancel" would read as cancelling the renewal, and Done
          once it's saved. */}
      {state?.ok ? (
        <div className="mt-6 flex justify-end">
          <button type="button" className="btn btn-primary w-full sm:w-auto" onClick={closePopup}>
            Done
          </button>
        </div>
      ) : (
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          <button type="button" className="btn btn-secondary w-full sm:w-auto" onClick={closePopup}>
            Close
          </button>
          <button className={`btn w-full sm:w-auto ${off ? "btn-danger" : "btn-primary"}`} disabled={pending}>
            {pending ? "Saving…" : off ? `Cancel renewal for ${looksWords(off)}` : "Renew all my looks"}
          </button>
        </div>
      )}
      <p className="mt-3 text-small text-ink-2">
        {extra && last4 ? `Charged on ${day} to your card ending ${last4}. ` : ""}You can change this until {day}. Look spots aren’t refunded once they
        renew.
      </p>
    </form>
  );
}
