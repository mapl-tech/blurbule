"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Heart, Sparkle } from "@/components/icons";
import { useActionForm } from "./useActionForm";
import { haveLooksChecked, type FormState } from "@/app/actions/studio";
import type { CheckQuoteView } from "./LookCheckForms";
import { CardAgreementBox } from "./CardAgreement";
import { formatUsd } from "@/lib/money";
import { photoSrcSet } from "@/lib/media";

/**
 * Our team's check as it's offered (lib/look-checks.ts checkOffer): the tutorials that could be checked now, what 1 to
 * all of them come to (quotes[0] for 1), and the card it's charged to (last4), or whether the one on file has expired.
 */
export type CheckOfferView = {
  looks: { id: string; title: string; photo: string | null }[];
  quotes: CheckQuoteView[];
  last4: string | null;
  expired: boolean;
  /** The card was saved in the iPhone app: the website's card agreement is asked once in the form (2026-12-29). */
  agree?: boolean;
};

/** The Verified badge's seal, as learners see it on a tutorial (ui.VerifiedBadge). */
function Seal({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={`shrink-0 ${className}`}>
      <path
        d="M8 1l1.9 1.4 2.3-.2.8 2.2 2 1.2-.6 2.3.6 2.3-2 1.2-.8 2.2-2.3-.2L8 15l-1.9-1.4-2.3.2-.8-2.2-2-1.2.6-2.3L1 5.8l2-1.2.8-2.2 2.3.2z"
        fill="currentColor"
      />
      <path d="M5.5 8.2l1.7 1.6 3.3-3.4" stroke="#fff" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * What our team's check gives, one at a time, each only what's so (lib/look-checks.ts, lib/badge.ts, queries.VERIFIED_FIRST;
 * the user, 2026-12-17: "Sleekly let artists know that the verification badge puts more confidence in learners to
 * purchase their look", and checking it again is "Free until it passes"). First, that learners are more likely to buy a
 * Verified tutorial (the user, 2026-12-19: "say that artist are more likely... this is factual"): it's listed before the
 * artist's others, with the badge on it. No figure: there are no sales yet to give one.
 */
const SLIDES: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <Heart filled className="size-5" />, title: "More likely to sell", text: "Learners are more likely to buy a tutorial that’s Verified." },
  { icon: <Seal className="size-5" />, title: "Get Verified sooner", text: "Have our team check it, instead of waiting for a learner’s checklist." },
  { icon: <ArrowRight className="size-5 -rotate-90" />, title: "Listed first", text: "On your page, Verified tutorials come before your others." },
  { icon: <Sparkle className="size-5" />, title: "Free until it passes", text: "If something needs changing, we’ll tell you what, and check it again for free." },
];

/**
 * Our team's check, offered on an artist's overview, and on their Looks page under their looks (the user, 2026-12-19:
 * "put the verification promo on the Looks page too"; then "below the white box holding all the looks"), while one of
 * their published tutorials could have it (the user, 2026-12-19: "slyly incorporate something like this to encourage
 * people to pay for verification check/badge", with a dating app's upgrade card: a line with an icon, a sentence, dots
 * and one button). Swipe or tap the dots for the next reason; nothing moves on its own. The button opens the choice of
 * which tutorials to have checked (the user, 2026-12-19: "clicking this should allow you select which look(s) you want
 * to verify"), paid for together, priced line by line before anything is paid; the price is said here first: never a
 * cost that shows up late.
 */
export function CheckNudge({ offer, className = "mt-5" }: { offer: CheckOfferView; className?: string }) {
  const track = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState(0);
  const [asked, setAsked] = useState(false);
  const alone = offer.looks.length === 1;
  const price = formatUsd(offer.quotes[0].cents);
  const show = (i: number) => {
    const t = track.current;
    if (!t) return;
    t.scrollTo({ left: i * t.clientWidth, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  return (
    <aside aria-labelledby="check-nudge-h" className={`rounded-[20px] bg-paper-2 px-3 pt-5 pb-4 text-center ${className}`}>
      <h3 id="check-nudge-h" className="sr-only">
        Have our team check your {alone ? "tutorial" : "tutorials"}
      </h3>
      {/* As wide as the box it's in, never as wide as its slides in a row (contain: inline-size): in a list with no set
          column widths, as on a phone, four slides side by side would otherwise widen the column past the screen, and
          the look beside it with it. */}
      <div
        ref={track}
        role="group"
        aria-roledescription="carousel"
        aria-label="Why have it checked"
        onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
        className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [contain:inline-size] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {SLIDES.map((s, i) => (
          <div key={s.title} role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${SLIDES.length}`} className="w-full shrink-0 snap-center px-2">
            <p className="flex items-center justify-center gap-2 text-sage">
              {s.icon}
              <span className="display text-[19px] leading-tight text-ink">{s.title}</span>
            </p>
            <p className="mx-auto mt-1.5 max-w-[24rem] text-small text-pretty text-ink-2">{s.text}</p>
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-center">
        {SLIDES.map((s, i) => (
          <button
            key={s.title}
            type="button"
            onClick={() => show(i)}
            aria-label={`Show ${i + 1} of ${SLIDES.length}`}
            aria-current={i === at ? "true" : undefined}
            className="grid size-6 place-items-center rounded-full"
          >
            <span aria-hidden className={`size-2 rounded-full transition-colors ${i === at ? "bg-rose-700" : "bg-line-strong"}`} />
          </button>
        ))}
      </div>
      {/* White, as each tutorial's own Get verified: the page's red button is the main thing it's for (the user,
          2026-12-20: "lots of red buttons here, can this be designed better"). */}
      <button
        type="button"
        className="btn btn-secondary mt-3 w-full"
        aria-haspopup="dialog"
        onClick={() => {
          setAsked(true);
          // Opened once it's drawn (the first time) or straight away.
          requestAnimationFrame(() => dialog.current?.showModal());
        }}
      >
        {alone ? "Get it checked" : "Choose tutorials to check"}
      </button>
      {/* The price, not the look's name (the user, 2026-12-20: "we talked about not specifying the title look"): the
          pop-up its button opens names it. */}
      <p className="mt-2.5 px-2 text-tag text-pretty text-ink-2">{price} a tutorial, plus the card processing fee and any applicable taxes.</p>
      {asked && <CheckChooser ref={dialog} offer={offer} />}
    </aside>
  );
}

/**
 * A tutorial's own way to our team's check, at the foot of its card on the Looks page (the user, 2026-12-19: "Each
 * unveirfied tutorial should have a 'verify' something that they can click to pay to verify that particular look"): the
 * offer's pop-up, for that look alone (offer holds just it), its price line by line before anything is paid.
 */
export function VerifyLook({ offer }: { offer: CheckOfferView }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [asked, setAsked] = useState(false);
  return (
    <>
      <button
        type="button"
        className="btn btn-secondary btn-sm mt-3 self-start"
        aria-haspopup="dialog"
        // Its name says which tutorial, as a whole (a hidden span inside read as "Get verified : …").
        aria-label={`Get verified: “${offer.looks[0].title}”`}
        onClick={() => {
          setAsked(true);
          // Opened once it's drawn (the first time) or straight away.
          requestAnimationFrame(() => dialog.current?.showModal());
        }}
      >
        <Seal className="size-4 text-sage" />
        Get verified
      </button>
      {asked && <CheckChooser ref={dialog} offer={offer} />}
    </>
  );
}

function Status({ state }: { state: FormState }) {
  if (state?.error) return <p className="notice notice-error mt-4 text-small" role="alert">{state.error}</p>;
  if (state?.ok) return <p className="notice notice-success mt-4 text-small" role="status">{state.ok}</p>;
  return null;
}

/** A look's finished photo, small, beside its name. */
function Thumb({ url }: { url: string | null }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} srcSet={photoSrcSet(url)} sizes="40px" alt="" className="h-12 w-9 shrink-0 rounded-[10px] bg-blush-100 object-cover object-[50%_35%]" />
  ) : (
    <span aria-hidden className="h-12 w-9 shrink-0 rounded-[10px] bg-blush-100" />
  );
}

/**
 * Which tutorials our team checks, in a pop-up (the user, 2026-12-19: "clicking this should allow you select which
 * look(s) you want to verify", then "one charge"): each one they could have checked, none ticked to begin with (a paid
 * choice is theirs to make), and what the ticked ones come to, line by line, with one card fee for them all. With only
 * one, it's that one, nothing to tick. Paid on their saved card; without one that works, where to save it. The page
 * refreshes once it's closed after paying, so what was paid for leaves the offer then, not while the answer is on screen.
 */
function CheckChooser({ offer, ref }: { offer: CheckOfferView; ref: React.Ref<HTMLDialogElement> }) {
  const router = useRouter();
  const titleId = useId();
  const alone = offer.looks.length === 1;
  const [picked, setPicked] = useState<Set<string>>(() => new Set(alone ? [offer.looks[0].id] : []));
  const [state, onSubmit, pending] = useActionForm<FormState, FormData>(haveLooksChecked, undefined);
  const paid = !!state?.ok;
  const n = picked.size;
  const q = n ? offer.quotes[n - 1] : null;
  const close = (e: React.MouseEvent<HTMLButtonElement>) => e.currentTarget.closest("dialog")?.close();
  const tick = (id: string, on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={() => {
        if (paid) router.refresh();
      }}
      className="m-auto max-h-[calc(100dvh-24px)] w-[min(calc(100%-24px),520px)] overflow-y-auto rounded-[28px] border-0 bg-paper p-5 text-left text-ink shadow-[0_28px_70px_-28px_rgb(58_29_25/0.55)] backdrop:bg-[rgb(58_29_25/0.5)] sm:p-7"
    >
      <form onSubmit={onSubmit}>
        {/* Two lines at most: a long title ends in an ellipsis (the user, 2026-12-20: "can do ellipses if title too long"),
            and its line below too. Screen readers still read it whole. */}
        <h2 id={titleId} className="display line-clamp-2 text-[22px] leading-tight text-ink">
          {alone ? `Have our team check “${offer.looks[0].title}”` : "Which tutorials should our team check?"}
        </h2>
        {/* What paying changes is said before it's paid, as the look's own page says it: while our check is open, learners'
            checklists don't give the badge (lib/badge.ts OPEN_CHECK_SQL). Shorter since the user approved the draft, 2026-12-28. */}
        <p className="mt-2 text-small text-ink-2">
          We watch {alone ? "it" : "each one"} and tick the same checklist learners do. All ticked? It gets the Verified badge. Anything to
          fix, we’ll say what and check again for free. Once you’ve paid, the badge comes from our check alone.
        </p>
        {alone ? (
          // The one tutorial as a line with its price, its name at the start (the user, 2026-12-20: "soft glam shoould be
          // left aligned"): the title above already names it, so no photo before it, nor a gap where one wasn't.
          <div className="mt-5 flex items-center gap-3 rounded-[18px] border border-line px-4 py-3">
            <input type="hidden" name="look" value={offer.looks[0].id} />
            <span className="min-w-0 flex-1 truncate text-ink" title={offer.looks[0].title}>
              {offer.looks[0].title}
            </span>
            <span className="shrink-0 text-small text-ink-2 tabular-nums">{formatUsd(offer.quotes[0].cents)}</span>
          </div>
        ) : (
          <fieldset
            // min-w-0: a fieldset is as wide as its longest line by default, and the titles' lines don't wrap.
            className="mt-5 min-w-0"
            disabled={paid}
          >
            <legend className="sr-only">Your tutorials</legend>
            <ul role="list" className="divide-y divide-line rounded-[18px] border border-line">
              {offer.looks.map((l) => (
                <li key={l.id}>
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-3">
                    <input
                      type="checkbox"
                      name="look"
                      value={l.id}
                      checked={picked.has(l.id)}
                      onChange={(e) => tick(l.id, e.target.checked)}
                      className="size-5 shrink-0 accent-[var(--berry)]"
                    />
                    <Thumb url={l.photo} />
                    <span className="min-w-0 flex-1 truncate text-ink" title={l.title}>
                      {l.title}
                    </span>
                    <span className="shrink-0 text-small text-ink-2 tabular-nums">{formatUsd(offer.quotes[0].cents)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <div aria-live="polite">
          {q ? (
            <dl className="receipt mt-5 text-small">
              <div>
                <dt>{n === 1 ? "Our team’s check" : `Our team’s check of ${n} tutorials`}</dt>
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
          ) : (
            <p className="field-hint mt-4">Tick the tutorials you’d like checked.</p>
          )}
        </div>
        <Status state={state} />
        {paid ? (
          <div className="mt-6 flex justify-end">
            <button type="button" className="btn btn-primary w-full sm:w-auto" onClick={close}>
              Done
            </button>
          </div>
        ) : offer.last4 ? (
          <>
            {offer.agree && <CardAgreementBox error={state?.fieldErrors?.agree_card} />}
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
              <button type="button" className="btn btn-secondary w-full sm:w-auto" onClick={close}>
                Cancel
              </button>
              <button className="btn btn-primary w-full sm:w-auto" disabled={pending || !q}>
                {pending ? "Paying…" : q ? `Pay ${formatUsd(q.total)}` : "Pay"}
              </button>
            </div>
            <p className="mt-2 text-tag text-ink-2 sm:text-right">Charged now to your card ending {offer.last4}.</p>
          </>
        ) : (
          <>
            <p className="mt-5 text-small text-ink-2">
              {offer.expired ? "Your card on file has expired. Save a new one on your Payouts page to have it checked." : "The check is charged to the card you save on your Payouts page."}
            </p>
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
              <button type="button" className="btn btn-secondary w-full sm:w-auto" onClick={close}>
                Cancel
              </button>
              <Link href="/studio/payouts?tab=card" className="btn btn-primary w-full sm:w-auto">
                {offer.expired ? "Save a new card" : "Save a card"}
              </Link>
            </div>
          </>
        )}
      </form>
    </dialog>
  );
}
