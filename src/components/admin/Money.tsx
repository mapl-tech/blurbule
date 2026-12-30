import Link from "next/link";
import type { ReactNode } from "react";
import { all, one, nowIso } from "@/lib/db";
import { formatUsd } from "@/lib/money";
import { ORDER_SEARCH_SQL } from "@/lib/order-number";
import { artistCard, artistDebt, artistDebtItems, feeTax, getPayment, shareLeft, unsentShares, type Payment } from "@/lib/payments";
import { artistGone, ownCharge, rulingCost, type Dispute } from "@/lib/disputes";
import { fixForDispute, fixStage } from "@/lib/fixes";
import { HELD_WORDS, ON_HOLD_SQL, STOPPED_WORDS, tooSmallToSend, type Payout } from "@/lib/payouts";
import { currencyName, formatMoney, rateWords, wiseFeeCents } from "@/lib/payout-routes";
import { accountProblem, payoutAccount } from "@/lib/payout-account";
import { isCurrentTaxForm, taxProfile } from "@/lib/tax";
import { FIX_HOURS } from "@/lib/booking-rules";
import { askDisputeFix, checkFix, refundByHand, ruleArtistInvolved, ruleOnDispute } from "@/app/actions/admin";
import { chargeCardAgain, clearArtistDebt, markApplePaid, remindArtistToPay, remindLearnerToPay, writeOffLearnerCharge } from "@/app/actions/admin-money";
import { ActionForm } from "./MoneyForms";
import { DateTile, Pills, TABLE_ROW, TableCard } from "./Dash";
import { Countdown } from "@/components/Countdown";
import { ChevronDown } from "@/components/icons";

// ---------------------------------------------------------------------------------------------
// The Payments tab (the user, 2026-12-12): problems learners reported and the artists' fixes, bank disputes, payouts to
// artists, what people owe Blurbule, and the latest payments, each refundable by hand. Every decision here is logged
// (lib/admin-log.ts), and whoever it touches is told.
// ---------------------------------------------------------------------------------------------


/** "Dec 9", in the admin's time zone. */
const day = (iso: string, timeZone: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone });
/** "Dec 9, 3:05 PM", in the admin's time zone. */
const when = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone });

/** Stripe's dashboard, in test mode until the live key is set. */
const STRIPE_DASHBOARD = process.env.STRIPE_SECRET_KEY?.trim().startsWith("sk_live_") ? "https://dashboard.stripe.com/" : "https://dashboard.stripe.com/test/";
/** A payment's page in Stripe's dashboard, once Stripe has one for it. */
const stripePaymentUrl = (p: Pick<Payment, "provider" | "provider_ref">) =>
  p.provider === "stripe" && p.provider_ref?.startsWith("pi:") ? `${STRIPE_DASHBOARD}payments/${p.provider_ref.slice(3)}` : null;



const radioClass = "mt-0.5 size-5 shrink-0 accent-[var(--rose-700)]";


/** A text box in a money form: its label, what it's for, and its name in the form. */
function TextBox({ id, label, hint, name = "note", required = false, min = 10, rows = 3 }: { id: string; label: string; hint?: string; name?: string; required?: boolean; min?: number; rows?: number }) {
  return (
    <>
      <label htmlFor={id} className="text-label font-semibold text-ink">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="-mt-1 text-tag text-ink-2">
          {hint}
        </p>
      )}
      <textarea
        id={id}
        name={name}
        required={required}
        minLength={required ? min : undefined}
        maxLength={600}
        rows={rows}
        className="input text-small"
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
    </>
  );
}

/** How much to refund: everything that's left, unless our team changes it. */
function AmountBox({ id, left, total }: { id: string; left: number; total: number }) {
  return (
    <>
      <label htmlFor={id} className="text-label font-semibold text-ink">
        Amount to refund
      </label>
      <p id={`${id}-hint`} className="-mt-1 text-tag text-ink-2">
        In dollars, up to {formatUsd(left)}
        {left < total ? `, what’s left of the ${formatUsd(total)} paid` : ", everything they paid"}.
      </p>
      <input
        id={id}
        name="amount"
        required
        inputMode="decimal"
        autoComplete="off"
        defaultValue={(left / 100).toFixed(2)}
        pattern="\$?[0-9]+(\.[0-9]{1,2})?"
        className="input text-small tabular-nums"
        aria-describedby={`${id}-hint`}
      />
    </>
  );
}

/** A choice of one, as radio buttons that wrap (a select would cut the longer answers short). */
function Choice({ legend, name, options }: { legend: string; name: string; options: { value: string; label: ReactNode }[] }) {
  return (
    <fieldset>
      <legend className="text-label font-semibold text-ink">{legend}</legend>
      <div className="mt-1 flex flex-col">
        {options.map((o) => (
          <label key={o.value} className="flex min-h-11 cursor-pointer items-start gap-3 py-2.5 text-small text-ink">
            <input type="radio" name={name} value={o.value} required className={radioClass} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Whether a tutorial goes out of the learner's library with the refund: usually, when it's all refunded. */
function RemoveAccess() {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2.5 text-small text-ink">
      <input type="checkbox" name="removeAccess" defaultChecked className={radioClass} />
      <span>Take the tutorial out of their library (usual for a full refund)</span>
    </label>
  );
}

/** A refund by hand: how much, who pays (the artist or Blurbule), and why. Used on the payments list and the case file. */
export function HandRefund({ p, className }: { p: Pick<Payment, "id" | "kind" | "total_cents" | "refunded_cents">; className?: string }) {
  return (
    <ActionForm action={refundByHand.bind(null, p.id)} submit="Refund the learner" className={className}>
      <AmountBox id={`hand-${p.id}`} left={p.total_cents - p.refunded_cents} total={p.total_cents} />
      <Choice
        legend="Who pays for it"
        name="who"
        options={[
          { value: "artist", label: "The artist: it was their fault" },
          { value: "blurbule", label: "Blurbule: our mistake" },
          { value: "nobody", label: "Blurbule: nobody’s fault" },
        ]}
      />
      {p.kind === "video" && <RemoveAccess />}
      <TextBox id={`why-${p.id}`} name="reason" label="Why, for the records" hint="Only our team sees this." required min={3} rows={2} />
    </ActionForm>
  );
}

/** To everything about a sale or session in one place: who, money, what was agreed, the timeline, the evidence. */
// --- Bank disputes ---------------------------------------------------------------------------

/** One thing to do on a dispute, folded away until it's opened (as on the Reports tab), so the row stays short. */
function Step({ title, urgent = false, children }: { title: string; urgent?: boolean; children: ReactNode }) {
  return (
    <details className="group w-full rounded-[14px] border border-line bg-card open:pb-4">
      <summary
        className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3.5 text-small font-semibold [&::-webkit-details-marker]:hidden ${urgent ? "text-danger" : "text-ink"}`}
      >
        {title}
        <ChevronDown className="size-4 shrink-0 text-ink-2 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="flex flex-col gap-4 px-3.5 pt-1">{children}</div>
    </details>
  );
}

/**
 * A bank dispute's status and next step, for its row in the Cases tab's disputes table (the user, 2026-12-13, folding
 * in the list that was above it): where it stands and by when, Stripe, the artist's fix, and whose fault it was. A
 * learner's bank took the payment back, with a $15 fee; answering with evidence costs another $15, back if Blurbule
 * wins. The artist's payment waits meanwhile.
 */
export async function DisputeNextStep({ disputeId, timezone: tz, where = "d" }: { disputeId: string; timezone: string; where?: "d" | "p" }) {
  const d = await one<Dispute>("SELECT * FROM disputes WHERE id = ?", disputeId);
  if (!d) return null;
  const p = d.payment_id ? await getPayment(d.payment_id) : undefined;
  const fix = await fixForDispute(d.id);
  const stage = fixStage(fix);
  // Sent: it went to something they owed, or Wise has it. A payout Wise hasn't paid for is stopped instead (stopPayoutFor).
  const po = p?.payout_id ? await one<{ status: string }>("SELECT status FROM payouts WHERE id = ?", p.payout_id) : undefined;
  const sent = !!p?.transfer_ref && p.transfer_ref !== "none" && (!p.payout_id || po?.status === "sent" || po?.status === "paid");
  const share = p ? Math.max(0, await shareLeft(p.id)) : 0;
  const closedInquiry = !d.outcome && d.status === "warning_closed";
  const open = !d.outcome && !closedInquiry;
  // Past its date with nothing sent, the bank decides without our evidence.
  const timeUp = open && !d.answered && !!d.evidence_due_at && d.evidence_due_at <= new Date().toISOString();
  // While the artist is fixing it, we wait for them: the fix is the evidence to send.
  const evidence = open && !d.answered && d.provider === "stripe" && !timeUp && stage !== "fixing";
  const canFix = !!p && p.kind === "video" && !d.ruling && !fix && !closedInquiry && d.outcome !== "won";
  const toRule = !!d.outcome && !d.ruling;
  // A learner paying what they owed: theirs or ours, never an artist's, as there's no sale in it (disputes.ruleDispute).
  const learnerDebt = !!p && p.kind === "settle" && p.settle_side === "learner";
  const artistMayPay = !learnerDebt && d.outcome === "lost" && !!p && (p.kind !== "video" || fix?.outcome === "missed" || fix?.outcome === "not_fixed");
  // The artist's own card payment (look spots, our check, what they owed): theirs or ours, never a learner's (disputes.ownChargeDisputed).
  const own = !!p && ownCharge(p);
  const ownFees = 1500 + (d.outcome === "lost" && d.answered ? 1500 : 0);
  const ownCost = (d.outcome === "lost" ? d.amount_cents : 0) + ownFees + (own ? await feeTax(p!.expert_id, ownFees) : 0);
  const learnerCost = p ? rulingCost(d, p, "learner") : 0;
  // With GST/HST on the fees for an artist who lives in Canada (disputes.recoverHeld), never on their pay taken back.
  const artistFees = p ? rulingCost(d, p, "artist") : 0;
  const artistFeesGst = p ? await feeTax(p.expert_id, artistFees) : 0;
  const artistCost = artistFees + artistFeesGst + (sent ? share : 0);
  const withGst = artistFeesGst ? `, with ${formatUsd(artistFeesGst)} GST/HST on the fees as they live in Canada,` : "";
  // They deleted their artist profile and there's no card to charge: Blurbule covers what they'd owe (lib/disputes.ts).
  const gone = toRule && !!p && d.outcome === "lost" && (await artistGone(p.expert_id));
  const status = closedInquiry
    ? "Closed: the bank didn’t take it further, so nothing was lost."
    : open
      ? d.answered
        ? "With the bank: you’ve sent evidence."
        : timeUp
          ? "The time to send evidence has passed: the bank decides without it."
          : stage === "fixing"
            ? `Waiting for the artist’s fix, then your evidence${d.evidence_due_at ? `, by ${when(d.evidence_due_at, tz)}` : ""}.`
            : d.evidence_due_at
          ? `Waiting for your evidence, by ${when(d.evidence_due_at, tz)}.`
          : "Waiting for your evidence."
      : d.outcome === "won"
        ? "Won: the bank gave the money back. The $15 fee isn’t refunded."
        : `Lost: the bank kept ${formatUsd(d.amount_cents)}${d.answered ? ", and both $15 fees" : " and the $15 fee"}.`;
  const nothingToDo = !evidence && !canFix && stage !== "fixing" && stage !== "checking" && !toRule;
  return (
    <div className="flex flex-col items-start gap-2.5">
      <p className={`font-semibold ${evidence ? "text-danger" : "text-ink"}`}>{status}</p>
      {open && !d.answered && !timeUp && d.evidence_due_at && (
        <Countdown until={d.evidence_due_at} label="Time left to send the bank evidence" className="-mt-1.5 text-tag" />
      )}
      {d.provider === "stripe" ? (
        <a href={`${STRIPE_DASHBOARD}disputes/${d.id}`} target="_blank" rel="noreferrer" className="link text-tag font-semibold">
          {open && !d.answered && !timeUp ? "Answer it in Stripe" : "Open it in Stripe"}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : (
        <p className="text-tag text-ink-2">Paid with PayPal, before Blurbule stopped taking it: answer it in PayPal.</p>
      )}
      {stage === "fixing" && (
        <p className="notice notice-info text-tag">
          The artist has until {when(fix!.due_at, tz)} to fix it. You told them: {fix!.note}
        </p>
      )}
      {stage === "closed" && (
        <p className="text-tag text-ink-2">
          {fix!.outcome === "fixed"
            ? "The artist fixed the tutorial: send the bank the new video as evidence."
            : fix!.outcome === "not_fixed"
              ? "The artist’s fix wasn’t right."
              : `The artist didn’t fix it within ${FIX_HOURS} hours.`}
        </p>
      )}
      {canFix && (
        <Step title="Ask the artist to fix it">
          <ActionForm action={askDisputeFix.bind(null, d.id)} submit={`Give them ${FIX_HOURS} hours to fix it`}>
            <TextBox
              id={`dfix-${d.id}-${where}`}
              label="What’s wrong, in words for them"
              hint="If it’s fixed, send the bank the new video; if not, and the bank takes the money, it’s theirs to pay."
              required
            />
          </ActionForm>
        </Step>
      )}
      {stage === "checking" && (
        <Step title="Check the artist’s fix" urgent>
          <div className="text-small text-ink">
            <p>
              They say it’s fixed{fix!.new_video ? ", with a new video" : ""} ({when(fix!.ready_at!, tz)}). Watch it, then say whether it’s right.
            </p>
            {fix!.ready_note && <p className="mt-1 whitespace-pre-line text-ink-2">They said: {fix!.ready_note}</p>}
            {p && (
              <Link href={`/looks/${p.ref_id}#tutorial`} className="link mt-2 inline-block font-semibold">
                Watch the tutorial
              </Link>
            )}
          </div>
          <ActionForm action={checkFix.bind(null, d.id, true)} submit="It’s fixed" tone="primary">
            <TextBox id={`fixed-${d.id}-${where}`} label="Your words to them both (optional)" rows={2} />
          </ActionForm>
          <ActionForm action={checkFix.bind(null, d.id, false)} submit="It isn’t right" className="border-t border-line pt-4">
            <TextBox id={`notfixed-${d.id}-${where}`} label="What’s still wrong, for the artist" required rows={2} />
          </ActionForm>
        </Step>
      )}
      {toRule && own && (
        <Step title="Rule whose it was" urgent>
          <ActionForm action={ruleOnDispute.bind(null, d.id, "artist")} submit={`The artist’s: they owe ${formatUsd(ownCost)}`}>
            <p className="text-tag text-ink-2">
              It was their own card payment, for {p!.kind === "spots" ? "look spots" : p!.kind === "check" ? "our check of a tutorial" : "what they owed"}.{" "}
              {d.outcome === "lost"
                ? `What their bank took back and the bank’s fees go back on what they owe, charged to their card or off their next payouts.${p!.kind === "spots" ? " Look spots for the month running are owed like a renewal their card didn’t pay: their newest looks above the free ones are hidden until it’s paid." : ""}`
                : "The bank’s $15 fee goes on what they owe."}
            </p>
          </ActionForm>
          <ActionForm action={ruleOnDispute.bind(null, d.id, "nobody")} submit="Our mistake: Blurbule pays" className="border-t border-line pt-4">
            <p className="text-tag text-ink-2">Something we did wrong, such as charging them twice.</p>
          </ActionForm>
        </Step>
      )}
      {toRule && !own && (
        <Step title="Rule whose fault it was" urgent>
          {p && (
            <ActionForm action={ruleOnDispute.bind(null, d.id, "learner")} submit={`The learner’s: they owe ${formatUsd(learnerCost)}`}>
              <p className="text-tag text-ink-2">
                It wasn’t valid, or someone else used their card: their account owes it, and they can’t buy or book until it’s paid. Their bank can help them get it back.
              </p>
            </ActionForm>
          )}
          {p && d.outcome === "lost" && !learnerDebt && (
            artistMayPay ? (
              <ActionForm action={ruleOnDispute.bind(null, d.id, "artist")} submit={`The artist’s: they owe ${formatUsd(artistCost)}`} className="border-t border-line pt-4">
                <p className="text-tag text-ink-2">
                  {gone
                    ? `${sent ? "Their pay for it had been sent." : `Their pay for it (${formatUsd(share)}) is stopped before it’s sent.`} They’ve deleted their artist profile and there’s no card of theirs to charge, so Blurbule covers ${sent ? "what they owe" : "the card processing fee and the bank’s fees"}. It stays on their record and comes off their pay if they teach again.`
                    : sent
                    ? `Their pay for it had been sent: what they were sent, the card processing fee and the bank’s fees${withGst} go on their card, or come off their next payouts if it’s declined.`
                    : `Their pay for it (${formatUsd(share)}) is stopped before it’s sent, and the card processing fee and the bank’s fees${withGst} go on their card, or come off their next payouts if it’s declined.`}
                </p>
              </ActionForm>
            ) : (
              <div className="flex flex-col gap-3 border-t border-line pt-4">
                <p className="text-tag text-ink-2">
                  The artist pays for this one once they’ve had {FIX_HOURS} hours to fix the tutorial and didn’t, or the fix wasn’t right.
                </p>
                {/* Unless our team believes they took part in the payment (the user, 2026-12-19: "yes"). */}
                <ActionForm action={ruleArtistInvolved.bind(null, d.id)} submit={`The artist took part: they owe ${formatUsd(artistCost)}`}>
                  <p className="text-tag text-ink-2">
                    Only when you believe the artist was in on it, such as someone they work with buying their tutorial with a stolen card. No fix first: it’s charged as their fault.
                  </p>
                </ActionForm>
              </div>
            )
          )}
          <ActionForm action={ruleOnDispute.bind(null, d.id, "nobody")} submit="Our mistake: Blurbule pays" className="border-t border-line pt-4">
            <p className="text-tag text-ink-2">Something we did wrong, such as charging them twice.{learnerDebt ? "" : " The artist is paid as usual."}</p>
          </ActionForm>
        </Step>
      )}
      {d.ruling === "artist" && !d.recovered_at && d.recovery && <p className="text-tag text-amber">{d.recovery}</p>}
      {nothingToDo && <p className="text-tag text-ink-2">Nothing for you to do.</p>}
    </div>
  );
}

// --- Payouts ---------------------------------------------------------------------------------

/** A payout's colour: red only when someone at Blurbule has to act on it, grey when nothing will happen to it. */
export type PayoutTone = "bad" | "held" | "wait" | "done" | "off";
const PAYOUT_TONE: Record<PayoutTone, string> = {
  bad: "bg-danger-soft text-danger",
  held: "bg-amber-soft text-amber",
  wait: "bg-blush-100 text-ink",
  done: "bg-sage-soft text-sage",
  off: "bg-paper-2 text-ink-2",
};

export type PayoutRow = Payout & { name: string; resolved: number; status_text: string; status_note: string | null; tone: PayoutTone };

/**
 * Where a payout stands, and whether someone needs to act on it. One Wise refused or a bank sent back needs us only
 * until that artist has been sent something since (as the tab's count has it, lib/admin-counts.ts).
 */
function payoutStatus(p: Payout & { resolved: number }, tz: string): { text: string; note: string | null; tone: PayoutTone } {
  // `text` is the pill, a word or two; `note` says the rest, under the payout.
  if (p.status === "paid") return { text: `Arrived ${day(p.settled_at ?? p.sent_at ?? p.created_at, tz)}`, note: null, tone: "done" };
  if (p.status === "sent") return { text: "On the way", note: `Sent ${day(p.sent_at ?? p.created_at, tz)}. Wise says when it arrives.`, tone: "wait" };
  if (p.status === "sending") return { text: "Being sent", note: null, tone: "wait" };
  if (p.status === "returned") {
    return p.resolved
      ? { text: "Sent back", note: "Their bank sent it back, and they’ve been paid since.", tone: "off" }
      : { text: "Sent back", note: "Their bank sent it back. It goes again once they’ve saved new details.", tone: "bad" };
  }
  // Stopped (a dispute that was the artist's), or waiting on a dispute, before it was sent (payouts.stopPayoutFor).
  if (p.error === STOPPED_WORDS) return { text: "Stopped", note: "Stopped before it was sent: a learner’s bank took back a sale in it.", tone: "off" };
  if (!p.settled_at && p.error === HELD_WORDS) return { text: "Waiting", note: "Waiting for a bank dispute about a sale in it.", tone: "held" };
  // Undone (settled_at set): Wise refused their details. Otherwise it's tried again every hour.
  if (p.settled_at) {
    return p.resolved
      ? { text: "Not sent", note: "Wise turned down their details, and they’ve been paid since.", tone: "off" }
      : { text: "Not sent", note: "Wise turned down their details. It goes again once they’ve fixed them.", tone: "bad" };
  }
  return { text: "Trying again", note: `Not sent yet, after ${p.attempts} tr${p.attempts === 1 ? "y" : "ies"}. It’s tried again every hour.`, tone: "bad" };
}

/** The latest payouts, the ones that need us first. */
export async function payoutRows(tz: string, limit = 60): Promise<PayoutRow[]> {
  return (await all<Payout & { name: string; resolved: number }>(
    `SELECT po.*, u.name,
            (po.status IN ('failed','returned') AND po.settled_at IS NOT NULL
             AND EXISTS (SELECT 1 FROM payouts later WHERE later.expert_id = po.expert_id AND later.created_at > po.created_at
                           AND later.status IN ('sending','sent','paid'))) AS resolved
       FROM payouts po JOIN users u ON u.id = po.expert_id
      -- Any that failed or came back first, however old, so none that needs us is left out by the limit.
      ORDER BY CASE WHEN po.status IN ('failed','returned') THEN 0 ELSE 1 END, po.created_at DESC LIMIT ?`,
    limit,
  ))
    .map((p) => {
      const s = payoutStatus(p, tz);
      return { ...p, status_text: s.text, status_note: s.note, tone: s.tone };
    })
    .sort((a, b) => Number(b.tone === "bad") - Number(a.tone === "bad") || b.created_at.localeCompare(a.created_at));
}

/** What a share that's due waits for: the artist, us, more sales to add up to more than Wise's fee, or the next run. */
export type DueStage = "them" | "us" | "small" | "next";
export type DueRow = { expert_id: string; name: string; email: string; sales: number; cents: number; owes: number; why: string; theirMove: boolean; stage: DueStage };

/**
 * Artists' shares whose 72 hours are up with nothing open on them, not sent yet, by artist: they wait for the artist
 * (account details, their tax information), to add up to the smallest payout, or for the next payout run. In the same order the payout run checks them (lib/payouts.ts, payArtist).
 */
export async function duePayouts(): Promise<DueRow[]> {
  return Promise.all((await all<{ expert_id: string; name: string; email: string; sales: number; cents: number }>(
    `SELECT p.expert_id, u.name, u.email, COUNT(*) AS sales,
            SUM(GREATEST(0, (SELECT COALESCE(SUM(l.amount_cents), 0) FROM ledger l WHERE l.payment_id = p.id AND l.type IN ('earning','reversal'))))  AS cents
       FROM payments p JOIN users u ON u.id = p.expert_id
      WHERE p.kind IN ('video','live') AND p.status IN ('paid','refunded') AND p.transfer_ref IS NULL
        AND EXISTS (SELECT 1 FROM ledger e WHERE e.payment_id = p.id AND e.type = 'earning' AND e.available_at <= ?)
        AND NOT ${ON_HOLD_SQL}
      GROUP BY p.expert_id, u.name, u.email
     HAVING SUM(GREATEST(0, (SELECT COALESCE(SUM(l.amount_cents), 0) FROM ledger l WHERE l.payment_id = p.id AND l.type IN ('earning','reversal')))) > 0
      ORDER BY cents DESC`,
    nowIso(),
  )).map(async (w) => {
    const account = await payoutAccount(w.expert_id);
    const problem = account ? accountProblem(account) : null;
    const tax = await taxProfile(w.expert_id);
    const owes = await artistDebt(w.expert_id);
    // Wise's fee for their account's currency decides what's too small to send on its own (lib/payouts.ts).
    const currency = account?.currency ?? "USD";
    const small = tooSmallToSend(currency, w.cents - owes);
    const [why, theirMove] = !account
      ? ["They haven’t saved their account details yet.", true]
      : problem === "returned"
        ? ["Their bank sent a payout back: they need to save their details again.", true]
        : problem === "refused"
          ? ["Wise turned down their details: they need to save them again.", true]
          : !isCurrentTaxForm(tax)
            ? [tax ? "They signed the old W-9 or W-8BEN and haven’t filled in the new tax form yet." : "They haven’t given their tax information yet.", true]
            : small
                ? [
                    `Not more than Wise’s fee (${formatUsd(wiseFeeCents(currency, Math.max(0, w.cents - owes)))}${currency === "USD" ? "" : ` to a ${currencyName(currency)} account`}) after what they owe, so it waits for their next sale.`,
                    false,
                  ]
                : ["Goes with the next payout run.", false];
    const stage: DueStage = theirMove ? "them" : small ? "small" : "next";
    return { ...w, owes, why: why as string, theirMove: theirMove as boolean, stage };
  }));
}

export type PayoutShow = "all" | "attention" | "waiting" | "arrived" | "stopped";
const SHOW_TONES: Record<Exclude<PayoutShow, "all">, PayoutTone[]> = { attention: ["bad"], waiting: ["wait", "held"], arrived: ["done"], stopped: ["off"] };
export const payoutShown = (rows: PayoutRow[], show: PayoutShow) => (show === "all" ? rows : rows.filter((r) => SHOW_TONES[show].includes(r.tone)));

/** What holds up a share that's due, as a chip: red only when it needs us (as a payout's colour, PAYOUT_TONE). */
const DUE_CHIP: Record<DueStage, { text: string; tone: string }> = {
  them: { text: "Waiting for the artist", tone: PAYOUT_TONE.held },
  us: { text: "Needs you", tone: PAYOUT_TONE.bad },
  small: { text: "Too small to send yet", tone: PAYOUT_TONE.off },
  next: { text: "Next payout run", tone: PAYOUT_TONE.wait },
};

// The two lists as tables, like the Reports tab's (the user, 2026-12-13), once they have room.
/** Due: what holds it up, the artist, what happens next, how much, and an email to the artist when it's theirs to do. */
const DUE_GRID = "@4xl:grid @4xl:grid-cols-[11rem_minmax(0,1fr)_minmax(0,1.6fr)_10.5rem_9rem] @4xl:items-start @4xl:gap-x-5";
/** Sent: where it stands, who it went to and where, what happened (with Wise’s fee), when it was sent, and how much. */
const SENT_GRID = "@4xl:grid @4xl:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1.4fr)_8.5rem_7.5rem] @4xl:items-start @4xl:gap-x-5";
const CHIP = "max-w-full rounded-full px-2.5 py-0.5 text-tag font-semibold";
const NAME_LINK = "font-semibold text-ink underline decoration-rose-700/30 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-rose-700";

/** The Payouts view of the tab: what's due and why it hasn't gone, then the payouts sent, the ones that need us first. */
/** App sales whose artists' shares wait for Apple's payment (lib/app-tutorials.ts awaitingApple). */
export type AppleWaiting = { month: string; sales: number; cents: number; artist_cents: number }[];

/** "December 2026", from "2026-12". */
const monthName = (m: string) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-15T12:00:00Z`));

export function PayoutsView({ due, rows, show, href, tz, apple = [] }: { due: DueRow[]; rows: PayoutRow[]; show: PayoutShow; href: (show: PayoutShow) => string; tz: string; apple?: AppleWaiting }) {
  const shown = payoutShown(rows, show);
  const counts = { all: rows.length, attention: payoutShown(rows, "attention").length, waiting: payoutShown(rows, "waiting").length, arrived: payoutShown(rows, "arrived").length, stopped: payoutShown(rows, "stopped").length };
  const labels: Record<PayoutShow, string> = { all: "All", attention: "Need you", waiting: "On the way", arrived: "Arrived", stopped: "Stopped" };
  return (
    <section id="payouts" className="mt-5 scroll-mt-24" aria-labelledby="payouts-h">
      <h3 id="payouts-h" className="sr-only">
        Payouts to artists
      </h3>
      <p className="max-w-[48rem] text-small text-ink-2">
        Wise sends each sale or session on its own, once the learner sends its checklist with everything ticked, or 72 hours after it if they don’t (a session also waits for the artist’s after-session checklist), unless a problem or a
        dispute is open on it. It goes to the account the artist saved, in US dollars or changed by Wise into their bank account’s currency,
        less anything they owe, and they pay Wise’s fee. One that fails on our side is tried again every hour; when Wise’s balance is short, top it up.
      </p>

      {apple.length > 0 && (
        <div id="apple-paid" className="mt-8 scroll-mt-24">
          <h4 className="font-semibold text-ink">App sales waiting for Apple</h4>
          <p className="mt-1 max-w-[48rem] text-small text-ink-2">
            Apple pays Blurbule for what’s bought in the iPhone app (tutorials, look spots and tutorial checks) within about 45 days of the end of Apple’s
            month, and artists’ shares of tutorials go out once it has. When Apple’s payment arrives, enter the last day it covers, from Apple’s payment
            email or App Store Connect’s Payments page.
          </p>
          <ul role="list" className="mt-3 divide-y divide-line border-y border-line text-small">
            {apple.map((m) => (
              <li key={m.month} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                <span className="font-semibold text-ink">{monthName(m.month)}</span>
                <span className="text-ink-2">
                  {m.sales === 1 ? "1 sale" : `${m.sales} sales`}, about {formatUsd(m.cents)} from Apple, {formatUsd(m.artist_cents)} to artists
                </span>
              </li>
            ))}
          </ul>
          <ActionForm action={markApplePaid} submit="Apple has paid" className="mt-4">
            <div>
              <label htmlFor="apple-up-to" className="field-label">
                Apple’s payment covers sales up to
              </label>
              <input id="apple-up-to" type="date" name="upTo" required className="input max-w-[14rem]" />
            </div>
          </ActionForm>
        </div>
      )}

      <h4 className="mt-8 font-semibold text-ink">Due, not sent yet</h4>
      {due.length === 0 ? (
        <p className="mt-3 border-y border-line py-5 text-small text-ink-2">Nothing is waiting: every share that’s due has gone.</p>
      ) : (
        <div className="mt-3">
          <TableCard
            grid={DUE_GRID}
            label="Due, not sent yet"
            columns={[{ name: "Status" }, { name: "Artist" }, { name: "What happens next" }, { name: "Due", end: true }, { name: "" }]}
            footer={`${due.length === 1 ? "1 artist" : `${due.length} artists`}, ${formatUsd(due.reduce((sum, w) => sum + w.cents, 0))} due in all.`}
          >
            {due.map((w) => (
              <li key={w.expert_id} className={`${TABLE_ROW} ${DUE_GRID}`}>
                <div className="flex flex-col items-start">
                  <span className="sr-only">Status: </span>
                  <span className={`${CHIP} ${DUE_CHIP[w.stage].tone}`}>{DUE_CHIP[w.stage].text}</span>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="sr-only">Artist: </span>
                  <Link href={`/admin/people/${w.expert_id}`} className={NAME_LINK}>
                    {w.name}
                  </Link>
                  <span className="text-tag text-ink-2">
                    {w.sales} sale{w.sales === 1 ? "" : "s"} or session{w.sales === 1 ? "" : "s"}
                  </span>
                </div>
                <p className={`min-w-0 ${w.theirMove ? "font-semibold text-rose-700" : "text-ink"}`}>
                  <span className="font-normal text-ink-2 @4xl:sr-only">Next: </span>
                  {w.why}
                </p>
                <div className="flex flex-col gap-0.5 @4xl:items-end @4xl:text-right">
                  <span className="sr-only">Due: </span>
                  <span className="font-semibold tabular-nums text-ink">{formatUsd(w.cents)}</span>
                  <span className={`text-tag ${w.owes > 0 ? "font-semibold text-rose-700" : "text-ink-2"}`}>
                    {w.owes > 0 ? `Less the ${formatUsd(w.owes)} they owe` : "Nothing owed"}
                  </span>
                </div>
                {w.theirMove && (
                  <div className="flex @4xl:justify-end">
                    <a href={`mailto:${w.email}?subject=${encodeURIComponent("Finish setting up your payouts on Blurbule")}`} className="btn btn-secondary btn-sm">
                      Email {w.name.split(" ")[0]}
                    </a>
                  </div>
                )}
              </li>
            ))}
          </TableCard>
        </div>
      )}

      <h4 className="mt-10 font-semibold text-ink">Sent</h4>
      {rows.length > 0 && (
        <div className="mt-3">
          <Pills
            label="Show payouts"
            items={(Object.keys(labels) as PayoutShow[])
              .filter((k) => k === "all" || counts[k] > 0 || k === show)
              .map((k) => ({ label: labels[k], count: counts[k], href: href(k), current: k === show }))}
          />
        </div>
      )}
      {shown.length === 0 ? (
        <p className="mt-3 border-y border-line py-5 text-small text-ink-2">{rows.length === 0 ? "No payouts yet. The first goes when a learner sends the checklist for an artist’s first sale, or 72 hours after it." : "None here."}</p>
      ) : (
        <div className="mt-4">
          <TableCard
            grid={SENT_GRID}
            label="Payouts sent"
            columns={[{ name: "Status" }, { name: "Sent to" }, { name: "What happened" }, { name: "Sent" }, { name: "Amount", end: true }]}
            footer={`${shown.length === 1 ? "1 payout" : `${shown.length} payouts`}${show === "all" ? "" : ` of ${rows.length}`}, the ones that need you first.`}
          >
            {shown.map((p) => {
              const flagged = p.tone === "bad";
              const said = !!p.status_note || (!!p.error && flagged) || p.fee_cents !== null;
              return (
                <li key={p.id} className={`${TABLE_ROW} ${SENT_GRID}`}>
                  <div className="flex flex-col items-start">
                    <span className="sr-only">Status: </span>
                    <span className={`${CHIP} ${PAYOUT_TONE[p.tone]}`}>{p.status_text}</span>
                  </div>
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="sr-only">Sent to: </span>
                    <Link href={`/admin/people/${p.expert_id}`} className={NAME_LINK}>
                      {p.name}
                    </Link>
                    <span className="text-tag text-ink-2 [overflow-wrap:anywhere]">{p.destination}</span>
                  </div>
                  <div className={`${said ? "flex" : "hidden @4xl:flex"} min-w-0 flex-col gap-0.5`}>
                    <span className="sr-only">What happened: </span>
                    {p.status_note && <p className={flagged ? "font-semibold text-rose-700" : p.tone === "off" ? "text-ink-2" : "text-ink"}>{p.status_note}</p>}
                    {p.fee_cents !== null && (
                      <p className="text-ink-2">
                        Wise’s fee {formatUsd(p.fee_cents)}, so{" "}
                        {p.currency && p.currency !== "USD" && p.received_amount != null
                          ? formatMoney(p.currency, p.received_amount)
                          : formatUsd(p.received_cents ?? p.amount_cents - p.fee_cents)}{" "}
                        {p.status === "paid" ? "reached them" : "reaches them"}
                        {/* Changed into another currency: at Wise's rate (2026-12-15). */}
                        {p.currency && p.currency !== "USD" && p.rate ? ` (${rateWords(p.currency, p.rate)})` : ""}
                      </p>
                    )}
                    {p.error && flagged && <p className="text-tag text-danger [overflow-wrap:anywhere]">{p.error}</p>}
                    {!said && (
                      <span className="text-ink-2">
                        <span aria-hidden>–</span>
                        <span className="sr-only">Nothing to add</span>
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="sr-only">Sent: </span>
                    {/* One line on a phone ("Dec 13, 9:15 AM"), the day over the time in the table. */}
                    <time dateTime={p.created_at} className="flex flex-wrap gap-x-1.5 text-tag text-ink-2 tabular-nums @4xl:flex-col @4xl:gap-0.5">
                      <span className="@4xl:text-small @4xl:text-ink">
                        {day(p.created_at, tz)}
                        <span className="@4xl:hidden">,</span>
                      </span>
                      <span>{new Date(p.created_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz })}</span>
                    </time>
                  </div>
                  <div className="flex flex-col gap-0.5 @4xl:items-end @4xl:text-right">
                    <span className="sr-only">Amount: </span>
                    <span className="font-semibold tabular-nums text-ink">{formatUsd(p.amount_cents)}</span>
                  </div>
                </li>
              );
            })}
          </TableCard>
        </div>
      )}
    </section>
  );
}

// --- Money owed ----------------------------------------------------------------------------

export type OwedArtist = {
  id: string;
  name: string;
  email: string;
  reminded: string | null;
  owed: number;
  card: Awaited<ReturnType<typeof artistCard>>;
  items: Awaited<ReturnType<typeof artistDebtItems>>;
  waiting: number;
};
export type OwedLearner = { id: string; user_id: string; amount_cents: number; reason: string; created_at: string; reminded_at: string | null; name: string };

/** Everyone who owes Blurbule money: artists (the oldest debts first, the ones to chase), then learners. */
export async function owedPeople(): Promise<{ artists: OwedArtist[]; learners: OwedLearner[]; total: number }> {
  const debtors = await all<{ id: string; name: string; email: string; reminded: string | null }>(
    `SELECT DISTINCT u.id, u.name, u.email, e.debt_reminded_at AS reminded FROM ledger l JOIN users u ON u.id = l.expert_id
       LEFT JOIN expert_profiles e ON e.user_id = u.id`,
  );
  const owing = (await Promise.all(debtors.map(async (a) => ({ ...a, owed: await artistDebt(a.id) })))).filter((a) => a.owed > 0);
  const artists = (
    await Promise.all(owing.map(async (a) => ({ ...a, card: await artistCard(a.id), items: await artistDebtItems(a.id), waiting: await unsentShares(a.id) })))
  ).sort((a, b) => (a.items.at(-1)?.at ?? "").localeCompare(b.items.at(-1)?.at ?? "") || b.owed - a.owed);
  const learners = await all<OwedLearner>(
    `SELECT c.id, c.user_id, c.amount_cents, c.reason, c.created_at, c.reminded_at, u.name FROM learner_charges c JOIN users u ON u.id = c.user_id
      WHERE c.paid_at IS NULL ORDER BY c.created_at`,
  );
  const total = artists.reduce((s, a) => s + a.owed, 0) + learners.reduce((s, c) => s + c.amount_cents, 0);
  return { artists, learners, total };
}

/** The Owed view: what each person owes and since when, with what to do about it on the right. */
export async function OwedView({ owed, tz }: { owed: Awaited<ReturnType<typeof owedPeople>>; tz: string }) {
  const { artists, learners } = owed;
  const paid = await all<{ id: string; price_cents: number; total_cents: number; paid_at: string; settle_side: "artist" | "learner" | null; provider_ref: string | null; name: string }>(
    `SELECT p.id, p.price_cents, p.total_cents, p.paid_at, p.settle_side, p.provider_ref, u.name FROM payments p JOIN users u ON u.id = p.user_id
      WHERE p.kind = 'settle' AND p.status = 'paid' ORDER BY p.paid_at DESC LIMIT 10`,
  );
  const declinedAt = async (id: string) =>
    (await one<{ at: string | null }>(
      "SELECT MAX(created_at) AS at FROM payments WHERE kind = 'settle' AND user_id = ? AND settle_side = 'artist' AND provider_ref = 'card-on-file-declined'",
      id,
    ))?.at ?? null;
  const declinedAll = new Map(await Promise.all(artists.map(async (a) => [a.id, await declinedAt(a.id)] as const)));
  const Amount = ({ cents }: { cents: number }) => <span className="display block text-[22px] leading-none tabular-nums text-rose-800">{formatUsd(cents)}</span>;
  return (
    <section id="owed" className="mt-5 scroll-mt-24" aria-labelledby="owed-h">
      <h3 id="owed-h" className="sr-only">
        Money owed to Blurbule
      </h3>
      <p className="max-w-[48rem] text-small text-ink-2">
        Artists’ saved cards are charged at once for what they owe, with the card processing fee added; when a card is declined, it comes off their next payouts.
        Learners owe only when you rule a bank dispute was theirs, and can’t buy or book until they’ve paid it on their Payments page. The oldest first:
        remind them, record a payment they made another way, or write it off. Each step is logged.
      </p>
      {artists.length === 0 && learners.length === 0 ? (
        <p className="mt-6 border-y border-line py-5 text-small text-ink-2">Nobody owes Blurbule anything.</p>
      ) : (
        <ul role="list" className="mt-6 border-t border-line">
          {artists.map((a) => {
            const declined = declinedAll.get(a.id) ?? null;
            const since = a.items.at(-1)?.at;
            return (
              <li key={a.id} className="grid gap-x-10 gap-y-4 border-b border-line py-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
                <div className="flex min-w-0 gap-4 text-small">
                  <div className="w-28 shrink-0">
                    <Amount cents={a.owed} />
                    {since && <span className="mt-1.5 block text-tag text-ink-2">since {day(since, tz)}</span>}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <Link href={`/admin/people/${a.id}`} className="font-semibold text-ink underline decoration-rose-700/30 underline-offset-4 hover:decoration-rose-700">
                        {a.name}
                      </Link>
                      <span className="chip text-[13px]">Artist</span>
                    </p>
                    {a.items.length > 0 && (
                      <ul role="list" className="mt-2 flex flex-col gap-1 text-ink-2">
                        {a.items.slice(0, 3).map((i, n) => (
                          <li key={n}>
                            <span className="tabular-nums text-ink">{formatUsd(i.cents)}</span> for “{i.memo}”, {day(i.at, tz)}
                          </li>
                        ))}
                        {a.items.length > 3 && <li>and {a.items.length - 3} more</li>}
                      </ul>
                    )}
                    <p className="mt-2 text-ink-2">
                      {a.card ? `Card: ${a.card.card_brand ?? "card"} ending ${a.card.card_last4}${a.card.card_exp ? `, expires ${a.card.card_exp}` : ""}.` : "No card saved."}
                      {declined ? ` Last declined ${when(declined, tz)}.` : ""}{" "}
                      {a.waiting > 0
                        ? `${formatUsd(a.waiting)} of their sales is still to be paid to them: it comes off that when it’s sent.`
                        : "No sales are waiting to be paid to them, so nothing comes off a payout yet."}
                      {a.reminded ? ` Last reminded ${day(a.reminded, tz)}.` : ""}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col items-start gap-3 lg:border-l lg:border-line lg:pl-8">
                  {a.card && (
                    <ActionForm action={chargeCardAgain.bind(null, a.id)} submit={`Charge their card ${formatUsd(a.owed)}`} tone="primary">
                      <p className="text-tag text-ink-2">Plus the card processing fee. They’re told either way.</p>
                    </ActionForm>
                  )}
                  <ActionForm action={remindArtistToPay.bind(null, a.id)} submit="Email them a reminder">
                    <p className="text-tag text-ink-2">What they owe and how to pay it. Once a day at most.</p>
                  </ActionForm>
                  <Step title="Paid another way, or write it off">
                    <ActionForm action={clearArtistDebt.bind(null, a.id)} submit="Take it off what they owe">
                      <label htmlFor={`clear-${a.id}`} className="text-label font-semibold text-ink">
                        Amount
                      </label>
                      <p id={`clear-${a.id}-hint`} className="-mt-1 text-tag text-ink-2">
                        In dollars, up to {formatUsd(a.owed)}.
                      </p>
                      <input
                        id={`clear-${a.id}`}
                        name="amount"
                        required
                        inputMode="decimal"
                        autoComplete="off"
                        defaultValue={(a.owed / 100).toFixed(2)}
                        pattern="\$?[0-9]+(\.[0-9]{1,2})?"
                        className="input text-small tabular-nums"
                        aria-describedby={`clear-${a.id}-hint`}
                      />
                      <Choice
                        legend="What happened"
                        name="how"
                        options={[
                          { value: "paid", label: "They paid us another way" },
                          { value: "waived", label: "We’re writing it off" },
                        ]}
                      />
                      <TextBox id={`clear-note-${a.id}`} label="Why, for the records" hint="Only our team sees this." required min={3} rows={2} />
                    </ActionForm>
                  </Step>
                </div>
              </li>
            );
          })}
          {learners.map((c) => (
            <li key={c.id} className="grid gap-x-10 gap-y-4 border-b border-line py-5 text-small lg:grid-cols-[minmax(0,1fr)_22rem]">
              <div className="flex min-w-0 gap-4">
                <div className="w-28 shrink-0">
                  <Amount cents={c.amount_cents} />
                  <span className="mt-1.5 block text-tag text-ink-2">since {day(c.created_at, tz)}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <Link href={`/admin/people/${c.user_id}`} className="font-semibold text-ink underline decoration-rose-700/30 underline-offset-4 hover:decoration-rose-700">
                      {c.name}
                    </Link>
                    <span className="chip text-[13px]">Learner</span>
                  </p>
                  <p className="mt-1 text-ink-2">
                    {c.reason}. They can’t buy or book until it’s paid.{c.reminded_at ? ` Last reminded ${day(c.reminded_at, tz)}.` : ""}
                  </p>
                </div>
              </div>
              <div className="flex flex-col items-start gap-3 lg:border-l lg:border-line lg:pl-8">
                <ActionForm action={remindLearnerToPay.bind(null, c.id)} submit="Email them a reminder">
                  <p className="text-tag text-ink-2">What they owe and where to pay it. Once a day at most.</p>
                </ActionForm>
                <Step title="Write it off">
                  <ActionForm action={writeOffLearnerCharge.bind(null, c.id)} submit={`Write off ${formatUsd(c.amount_cents)}`}>
                    <TextBox id={`waive-${c.id}`} label="Why, for the records" hint="Only our team sees this. They can buy and book again if it was all they owed." required min={3} rows={2} />
                  </ActionForm>
                </Step>
              </div>
            </li>
          ))}
        </ul>
      )}
      {paid.length > 0 && (
        <details className="group mt-6">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-small font-semibold text-ink [&::-webkit-details-marker]:hidden">
            Paid lately
            <ChevronDown className="size-4 shrink-0 text-ink-2 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <ul role="list" className="mt-2 border-t border-line">
            {paid.map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-line py-3 text-small">
                <span className="font-semibold tabular-nums text-ink">{formatUsd(p.price_cents)}</span>
                <span className="text-ink">
                  {p.name}, {p.settle_side === "learner" ? "a learner" : "an artist"}
                </span>
                <span className="text-ink-2">
                  {p.provider_ref?.startsWith("card-on-file") || p.provider_ref === "test-card" ? "Charged to their saved card" : "Paid by card"} on {day(p.paid_at, tz)},{" "}
                  {formatUsd(p.total_cents)} with the card processing fee
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

// --- Payments, refundable by hand ------------------------------------------------------------

type PaymentRow = Payment & { learner: string; artist: string; title: string | null };

const PAYMENT_SEARCH = `(instr(lower(lu.name), lower(?1)) > 0 OR instr(lower(lu.email), lower(?1)) > 0 OR instr(lower(au.name), lower(?1)) > 0
    OR instr(lower(au.email), lower(?1)) > 0 OR instr(lower(COALESCE(l.title, '')), lower(?1)) > 0 OR ${ORDER_SEARCH_SQL("p")})`;
const PAYMENT_FROM = `FROM payments p JOIN users lu ON lu.id = p.user_id JOIN users au ON au.id = p.expert_id
       LEFT JOIN looks l ON p.kind = 'video' AND l.id = p.ref_id
      WHERE p.kind IN ('video','live') AND p.paid_at IS NOT NULL`;

/** How many sales and sessions there are, or match the search. */
export async function paymentCount(query: string) {
  const q = query.trim().slice(0, 100);
  return (await one<{ n: number }>(`SELECT COUNT(*) AS n ${PAYMENT_FROM}${q ? ` AND ${PAYMENT_SEARCH}` : ""}`, ...(q ? [q] : [])))!.n;
}

/** The Payments view: the latest sales and sessions (or those matching the search), each refundable by hand. */
export async function PaymentsView({ query = "", tz }: { query?: string; tz: string }) {
  const q = query.trim().slice(0, 100);
  const payments = await all<PaymentRow>(
    `SELECT p.*, lu.name AS learner, au.name AS artist, l.title ${PAYMENT_FROM}${q ? ` AND ${PAYMENT_SEARCH}` : ""}
      ORDER BY p.paid_at DESC LIMIT 40`,
    ...(q ? [q] : []),
  );
  return (
    <section id="recent-payments" className="mt-5 scroll-mt-24" aria-labelledby="payments-h">
      <h3 id="payments-h" className="sr-only">
        Payments
      </h3>
      <p className="max-w-[48rem] text-small text-ink-2">
        {q ? `Sales and sessions matching “${q}”, the latest first.` : "The latest 40 sales and sessions."} Refund one by hand and choose who pays: the artist
        (out of their share, or charged to their card if they’ve been paid; a full refund costs them the card processing fee too) or Blurbule.
      </p>
      {payments.length === 0 ? (
        <p className="mt-6 border-y border-line py-5 text-small text-ink-2">{q ? `No payments match “${q}”.` : "No payments yet."}</p>
      ) : (
        <ul role="list" className="mt-6 border-t border-line">
          {payments.map((p) => {
            const left = p.total_cents - p.refunded_cents;
            const stripeUrl = stripePaymentUrl(p);
            // Bought in the iPhone app: only Apple can refund it (payments.staffRefund), and the artist's share waits for Apple's payment.
            const app = p.provider === "apple";
            const share =
              p.transfer_ref === "debt"
                ? "The artist’s share went to what they owed"
                : p.transfer_ref === "given-up"
                  ? "The artist gave up their share when they left: less than Wise’s fee to send"
                : p.transfer_ref === "none"
                  ? "The artist isn’t paid for it"
                  : p.transfer_ref
                    ? "Artist paid"
                    : app && !p.apple_paid_at
                      ? "The artist is paid once Apple pays Blurbule"
                      : "Artist not paid yet";
            const state =
              p.status === "refunded"
                ? { text: "Refunded in full", tone: "bg-paper-2 text-ink-2" }
                : p.refunded_cents > 0
                  ? { text: `${formatUsd(p.refunded_cents)} refunded`, tone: "bg-amber-soft text-amber" }
                  : { text: "Paid", tone: "bg-sage-soft text-sage" };
            return (
              <li key={p.id} className="border-b border-line py-4">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                  <DateTile iso={p.paid_at!} timezone={tz} tone="muted" />
                  <div className="min-w-0 flex-1 basis-[14rem]">
                    <Link href={`/admin/cases/${p.kind === "live" ? p.ref_id : p.id}`} className="font-semibold text-ink underline decoration-rose-700/30 underline-offset-4 hover:decoration-rose-700">
                      {p.kind === "video" ? `“${p.title ?? "A tutorial"}”` : `Live session with ${p.artist}`}
                    </Link>
                    <p className="text-small text-ink-2">
                      <span className="mr-2 inline-block rounded-full px-2 py-0.5 text-tag font-semibold ring-1 ring-line ring-inset">{app ? "App Store" : p.provider === "paypal" ? "PayPal" : "Card"}</span>
                      {p.kind === "video" ? `Bought by ${p.learner} from ${p.artist}` : `Booked by ${p.learner}`}. {share}.
                    </p>
                  </div>
                  <div className="flex basis-full flex-row flex-wrap items-center gap-x-3 gap-y-1 pl-[76px] sm:basis-auto sm:flex-col sm:items-end sm:pl-0 sm:text-right">
                    <span className="font-semibold tabular-nums text-ink">{formatUsd(p.total_cents)}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-tag font-semibold ${state.tone}`}>{state.text}</span>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 pl-[76px]">
                  <Link href={`/admin/cases/${p.kind === "live" ? p.ref_id : p.id}`} className="btn btn-secondary btn-sm">
                    Case file
                  </Link>
                  {stripeUrl && (
                    <a href={stripeUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
                      In Stripe<span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  )}
                </div>
                {p.status === "paid" && left > 0 && app && <p className="mt-2 pl-[76px] text-small text-ink-2">Bought in the app, so only Apple can refund it.</p>}
                {p.status === "paid" && left > 0 && !app && (
                  <details className="group mt-2 pl-[76px]">
                    <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 text-small font-semibold text-rose-700 [&::-webkit-details-marker]:hidden">
                      Refund by hand
                      <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                    </summary>
                    <HandRefund p={p} className="mt-2 max-w-[30rem]" />
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
