import "server-only";
import type Stripe from "stripe";
import { all, one, run, tx, newId, nowIso } from "./db";
import { DISPUTE_FEE_CENTS, formatUsd, processingFee } from "./money";
import { notifyPayout } from "./notifications";
import { mailTeamAlert } from "./mails";
import {
  chargeArtist, chargeArtistCard, chargeArtistFee, chargeStillOwed, closeCheckouts, describePayment, feeKeys, feeTax, feeTaxGivenBack, getPayment,
  giveBackFeeTax, paymentWords, shareLeft, usableCard, type CardCharge, type Payment,
} from "./payments";
import { stopPayoutFor } from "./payouts";
import { logAdmin } from "./admin-log";
import { FIX_HOURS } from "./booking-rules";
import { closeFix, fixForDispute, lapsedFixes, requestFix, tidyNote } from "./fixes";
import { timeUp } from "./job-runs";
import { TEAM_ZONE, formatInZone } from "./zones";

// ---------------------------------------------------------------------------------------------
// Bank disputes (chargebacks; the user, 2026-12-12). A learner's bank takes the money back through Stripe, with a $15
// fee (DISPUTE_FEE_CENTS) that never comes back. Answered with evidence in Stripe's dashboard; recorded here from
// Stripe's webhook so none is missed. While one is open, the artist's payment for the sale waits (payouts.ON_HOLD_SQL).
// Answering with evidence costs another $15, back only if Blurbule wins (`answered`). When the dispute is about the
// artist's work, our team first gives them FIX_HOURS to fix the tutorial (lib/fixes.ts; the user, 2026-12-12). Once
// Stripe has decided, our team rules whose fault it was; whoever is at fault owes everything Blurbule lost:
//   won,  'learner' – it wasn't valid: the learner owes the $15 (learner_charges), before buying or booking again.
//   lost, 'learner' – it wasn't valid (they watched the whole tutorial, say), or a stolen card was used on their account
//                     (the user, 2026-12-12: "it wouldnt be our fault and the learner will still be charged. they can go
//                     to their bank to restore lost funds"): they owe what their bank took back and the bank's fees.
//   lost, 'artist'  – the artist didn't fix the tutorial in time, or the fix wasn't right: they aren't paid, or if they
//                     were, owe what was sent; and the card fee and the bank's fees. Got back in this order (the user,
//                     2026-12-13): their payout is stopped if it hasn't reached them; then their card is charged; then
//                     it's something they owe, off their next payouts, which our team can chase (recoverFromArtist).
//                     Ruled by itself when the bank decides, once their time to fix it has run out.
//   'nobody'        – Blurbule's own mistake (charging someone twice, say): Blurbule pays, and the artist keeps their pay.
// A tutorial's artist can be ruled at fault without a fix when our team believes they took part in the payment (someone
// they work with paying with a stolen card, say: the user, 2026-12-19, "yes"). A learner who owes after a lost dispute
// can't watch what they paid for with it until it's paid (card-sql.PAUSED_SQL). An artist's own card payment (look
// spots, our team's check, what they owed) disputed by their bank is theirs or Blurbule's: what it took back and the
// bank's fees are owed again, and disputed look spots are owed like a renewal the card didn't pay (ownChargeDisputed).
// ---------------------------------------------------------------------------------------------

export type Dispute = {
  id: string;
  provider: "stripe" | "paypal";
  payment_id: string | null;
  amount_cents: number;
  reason: string | null;
  status: string;
  outcome: "won" | "lost" | null;
  evidence_due_at: string | null;
  answered: number;
  ruling: "learner" | "artist" | "nobody" | null;
  ruled_at: string | null;
  ruled_by: string | null;
  created_at: string;
  updated_at: string;
  /** What was got back from the artist, in words for the admin page (recoverFromArtist). */
  recovery: string | null;
  recovered_at: string | null;
  /** Held while a recovery runs, so only one does (recoverFromArtist). */
  recovering_at: string | null;
};

/** The reasons a bank gives for a dispute, in plain words. */
const BANK_REASONS: Record<string, string> = {
  fraudulent: "the cardholder says they didn’t make the payment",
  unrecognized: "the cardholder doesn’t recognise the payment",
  product_not_received: "they say they didn’t get what they paid for",
  product_unacceptable: "they say it wasn’t what was described",
  duplicate: "they say they were charged twice",
  credit_not_processed: "they say a refund they were promised never came",
  subscription_canceled: "they say they’d cancelled",
  general: "no reason given",
};

/** Why the bank says the payment was disputed, in plain words (lower case, to go in a sentence). */
export const bankReasonWords = (reason: string | null) => BANK_REASONS[reason ?? "general"] ?? (reason ?? "no reason given").replaceAll("_", " ");

/** A refund still owed on a payment whose dispute the bank decided for the learner: closed, as the bank paid them. */
async function closeOwedRefund(paymentId: string, disputeId: string) {
  const owed = await one<{ amount_cents: number | null }>("SELECT amount_cents FROM refund_retries WHERE payment_id = ? AND done_at IS NULL", paymentId);
  if (!owed) return;
  const closed = Number(
    (await run(
      "UPDATE refund_retries SET done_at = ?, last_error = ? WHERE payment_id = ? AND done_at IS NULL",
      nowIso(), "Closed: the learner’s bank took the payment back in a dispute, so the refund isn’t sent too.", paymentId,
    )).changes,
  );
  if (!closed) return;
  const p = await getPayment(paymentId);
  const what = p ? await describePayment(p) : `Payment ${paymentId}`;
  await logAdmin(null, "refund_closed", `Automatically: closed the refund still owed on ${what}, as the learner’s bank took the payment back (dispute ${disputeId})`, { type: "payment", id: paymentId });
  await mailTeamAlert(
    "A refund we owed is closed: the bank paid the learner",
    [`${what}: we still owed the learner a refund${owed.amount_cents ? ` of ${formatUsd(owed.amount_cents)}` : ""}, but their bank decided the dispute for them and gave them the money, so the refund is closed and won’t be sent too. Rule the dispute as usual.`],
    "/admin/cases#disputes",
    "orders",
  ).catch(() => {});
}

/** A dispute Stripe told us about (charge.dispute.created, .updated, .closed): recorded, or brought up to date. */
export async function recordStripeDispute(d: Stripe.Dispute) {
  const pi = typeof d.payment_intent === "string" ? d.payment_intent : d.payment_intent?.id;
  const payment = pi ? await one<{ id: string }>("SELECT id FROM payments WHERE provider_ref = ?", `pi:${pi}`) : undefined;
  const outcome = d.status === "won" ? "won" : d.status === "lost" ? "lost" : null;
  const due = d.evidence_details?.due_by ? new Date(d.evidence_details.due_by * 1000).toISOString() : null;
  const answered = (d.evidence_details?.submission_count ?? 0) > 0 ? 1 : 0;
  // New or not is the insert's own answer (xmax is 0 for a row it added): when Stripe sends two messages about one
  // dispute at once, only one of them finds it new, so our team is told once.
  const isNew = !!(await one<{ inserted: boolean }>(
    `INSERT INTO disputes (id, provider, payment_id, amount_cents, reason, status, outcome, evidence_due_at, answered)
     VALUES (?, 'stripe', ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET status = excluded.status, outcome = COALESCE(excluded.outcome, disputes.outcome),
       evidence_due_at = COALESCE(excluded.evidence_due_at, disputes.evidence_due_at), amount_cents = excluded.amount_cents,
       answered = GREATEST(disputes.answered, excluded.answered), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     RETURNING (xmax = 0) AS inserted`,
    d.id, payment?.id ?? null, d.amount, d.reason ?? null, d.status, outcome, due, answered,
  ))?.inserted;
  // Lost: the learner's bank has given them the money, so a refund we still owed them on the same payment is closed
  // rather than sent too (the user, 2026-12-18: "A bank dispute we lose on a payment we already owed a refund on. Close
  // the refund." -> "yes"). Our team hears, and the case file keeps it.
  if (outcome === "lost" && payment) await closeOwedRefund(payment.id, d.id);
  if (!isNew) {
    // The bank's decision is in. The site doesn't rule whose it was, even when the artist didn't fix the tutorial in
    // time (the user, 2026-12-13: "the site should not make decisions by itself - anything urgent we should be sent
    // reminders!"): the scheduled jobs email our team to rule it within 10 minutes, and every 24 hours until they have
    // (lib/team-reminders.ts), with what the artist's fix came to.
    return;
  }
  const p = payment ? await getPayment(payment.id) : undefined;
  await mailTeamAlert(
    "A learner’s bank disputed a payment",
    [
      `${p ? await describePayment(p) : "A payment"}, ${formatUsd(d.amount)}: ${bankReasonWords(d.reason)}.`,
      due
        ? `Answer it with evidence in Stripe’s dashboard by ${formatInZone(due, TEAM_ZONE, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}.`
        : "Answer it with evidence in Stripe’s dashboard.",
      "The artist’s payment for the sale waits until it’s decided, if it hasn’t been sent yet.",
    ],
    "/admin/cases#disputes",
    "orders",
  ).catch(() => {});
  if (p) await takeOverReport(p, d.id);
  if (p && !p.transfer_ref && await shareLeft(p.id) > 0) {
    await notifyPayout(p.expert_id, {
      title: "A payment is on hold: the learner’s bank disputed it",
      body: `The learner’s bank disputed their payment for ${await paymentWords(p)}. Your payment for it waits until the bank has decided; we’ll be in touch if we need anything from you.`,
      path: "/studio/earnings",
      ref: p.id,
    });
  }
}

/** Disputes for the admin page: those to answer or rule on first. */
export async function disputesForAdmin(limit = 50) {
  return await all<Dispute & { learner: string | null; artist: string | null; total_cents: number | null; kind: string | null }>(
    `SELECT d.*, lu.name AS learner, au.name AS artist, p.total_cents, p.kind
       FROM disputes d LEFT JOIN payments p ON p.id = d.payment_id
       LEFT JOIN users lu ON lu.id = p.user_id LEFT JOIN users au ON au.id = p.expert_id
      ORDER BY CASE WHEN d.outcome IS NULL AND d.status != 'warning_closed' THEN 0 WHEN d.outcome IS NOT NULL AND d.ruling IS NULL THEN 1 ELSE 2 END,
               d.created_at DESC LIMIT ?`,
    limit,
  );
}

/**
 * What a ruling costs whoever is at fault, besides an artist's share (taken back separately): everything Blurbule lost.
 * The bank's $15, and the $15 for answering when Blurbule answered and still lost; for the learner, what their bank took
 * back; for the artist, the card payment's cost too. Shown on the admin page before it's made.
 */
export function rulingCost(d: Pick<Dispute, "outcome" | "amount_cents" | "answered">, p: { total_cents: number } | null, ruling: "learner" | "artist") {
  const fees = DISPUTE_FEE_CENTS + (d.outcome === "lost" && d.answered ? DISPUTE_FEE_CENTS : 0);
  if (ruling === "learner") return d.outcome === "won" ? DISPUTE_FEE_CENTS : d.amount_cents + fees;
  return (p ? processingFee(p.total_cents) : 0) + fees;
}

/**
 * A learner reported a problem with a sale, then disputed the payment with their bank: it's a bank dispute now, on the
 * Cases tab (the user, 2026-12-13: "any thing under 'reports' that leads to refund or bank dispute moves into the
 * appropriate location"). A refund can't be made on a disputed payment, so the report waits for the dispute: an
 * artist's fix under way for it carries on as the dispute's, with the dispute's rules, and they're told what changed.
 */
async function takeOverReport(p: Payment, disputeId: string) {
  const fix = await one<{ id: string }>(
    `SELECT f.id FROM fix_requests f JOIN problem_reports r ON r.id = f.report_id
      WHERE r.payment_id = ? AND r.status = 'open' AND f.closed_at IS NULL`,
    p.id,
  );
  if (!fix || await fixForDispute(disputeId)) return;
  const moved = Number(
    (await run("UPDATE fix_requests SET report_id = NULL, dispute_id = ? WHERE id = ? AND closed_at IS NULL AND dispute_id IS NULL", disputeId, fix.id)).changes,
  );
  if (!moved) return;
  const title = (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title ?? "your tutorial";
  const learner = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", p.user_id))?.name ?? "The learner";
  await notifyPayout(p.expert_id, {
    title: `“${title}” is now in a bank dispute`,
    body: `${learner}’s bank has disputed their payment for it. You still have until the same time to fix it. If it isn’t fixed and their bank takes the money back, you owe everything Blurbule loses: what you were paid for the sale, the card processing fee and the bank’s fees, charged to your card.`,
    path: `/studio/looks/${p.ref_id}#fix-h`,
    ref: p.id,
  });
}

/**
 * The learner's report on a disputed sale is settled by the dispute's ruling: refunded when the bank gave them their
 * money back, at the fault our team ruled; the artist paid when Blurbule won. Its pay hold goes with it, and a fix still
 * open for it closes.
 */
async function settleReport(paymentId: string, outcome: "won" | "lost", ruling: "learner" | "artist" | "nobody", adminId: string | null) {
  const fix = await one<{ id: string; ready_at: string | null }>(
    `SELECT f.id, f.ready_at FROM fix_requests f JOIN problem_reports r ON r.id = f.report_id
      WHERE r.payment_id = ? AND r.status = 'open' AND f.closed_at IS NULL`,
    paymentId,
  );
  if (fix) await closeFix(fix.id, fix.ready_at ? "fixed" : "missed");
  // A dispute's 'nobody' is Blurbule's own mistake, which a report calls 'blurbule' (its 'nobody' is a goodwill refund):
  // the Cases tab shows the ruling as "our mistake" either way (logic audit 2026-12-18).
  await run(
    `UPDATE problem_reports SET status = 'resolved', outcome = ?, fault = ?, note = COALESCE(note, ?), resolved_at = ?, resolved_by = ?, claimed_at = NULL
      WHERE payment_id = ? AND status = 'open'`,
    outcome === "lost" ? "refunded" : "paid", outcome === "lost" ? (ruling === "nobody" ? "blurbule" : ruling) : null, "Settled with the learner’s bank dispute.", nowIso(), adminId, paymentId,
  );
}

/** An artist's own card payment, not a learner's: look spots, our team's check of a tutorial, or what they owed Blurbule. */
export const ownCharge = (p: Pick<Payment, "kind" | "settle_side">) => p.kind === "spots" || p.kind === "check" || (p.kind === "settle" && p.settle_side !== "learner");

/**
 * Our team rules whose fault a decided dispute was (the user, 2026-12-12). Once. The learner or the artist at fault is
 * charged and told; with 'nobody', Blurbule pays and the artist is paid as usual. `involved`: the artist's, for a
 * tutorial whose artist our team believes took part in the payment, without a fix first (the user, 2026-12-19).
 */
export async function ruleDispute(
  disputeId: string,
  adminId: string | null,
  ruling: "learner" | "artist" | "nobody",
  opts: { involved?: boolean } = {},
): Promise<{ ok: true } | { error: string }> {
  const d = await one<Dispute>("SELECT * FROM disputes WHERE id = ?", disputeId);
  if (!d) return { error: "That dispute isn’t here." };
  if (!d.outcome) return { error: "Stripe hasn’t decided this dispute yet. Rule on it once it’s won or lost." };
  if (d.ruling) return { error: "This dispute has already been ruled on." };
  const p = d.payment_id ? await getPayment(d.payment_id) : undefined;
  const own = !!p && ownCharge(p);
  if (own && ruling === "learner") return { error: "This was the artist’s own card payment, so it’s theirs to pay, or Blurbule’s mistake." };
  // A learner paying what they owed has no artist in it (the same payment kind as an artist's, with settle_side).
  if (p?.kind === "settle" && p.settle_side === "learner" && ruling === "artist") {
    return { error: "This was the learner paying what they owed, so it’s theirs to pay, or Blurbule’s mistake." };
  }
  if (d.outcome === "won" && ruling === "artist" && !own) return { error: "Blurbule won this one, so nothing is lost but the $15: it’s the learner’s, or Blurbule’s." };
  if (!p && ruling !== "nobody") return { error: "This dispute isn’t linked to a payment here, so only Blurbule can pay it." };
  if (opts.involved && (ruling !== "artist" || own || d.outcome !== "lost")) return { error: "That ruling is only for a lost dispute of a learner’s payment." };
  // A tutorial's artist gets their FIX_HOURS first (the user, 2026-12-12): theirs only when it wasn't fixed, or when our
  // team believes they took part in the payment.
  const fix = await fixForDispute(d.id);
  if (ruling === "artist" && !opts.involved && p?.kind === "video" && !(fix?.outcome === "missed" || fix?.outcome === "not_fixed")) {
    return { error: fix && !fix.closed_at ? "The artist still has time to fix it, or you still have to check their fix." : `Give the artist ${FIX_HOURS} hours to fix the tutorial first.` };
  }
  const done = Number((await run("UPDATE disputes SET ruling = ?, ruled_at = ?, ruled_by = ? WHERE id = ? AND ruling IS NULL", ruling, nowIso(), adminId, d.id)).changes);
  if (!done) return { error: "This dispute has already been ruled on." };
  if (fix && !fix.closed_at) await closeFix(fix.id, fix.ready_at ? "fixed" : "missed");
  if (p) await settleReport(p.id, d.outcome, ruling, adminId);
  const what = p ? await describePayment(p) : "a payment";
  if (p && ruling === "learner") {
    const cents = rulingCost(d, p, "learner");
    const sale = await paymentWords(p);
    await run(
      "INSERT OR IGNORE INTO learner_charges (id, user_id, payment_id, dispute_id, amount_cents, reason) VALUES (?, ?, ?, ?, ?, ?)",
      newId(), p.user_id, p.id, d.id, cents,
      d.outcome === "won" ? `The $15 bank fee for disputing the payment for ${sale}` : `What the bank took back when it disputed the payment for ${sale}, and the bank’s fees`,
    );
    // They can't buy or book while they owe, so checkouts they still have open close, here and on Stripe's form, and a
    // time kept for them while they paid is let go (the user, 2026-12-19: "they shouldnt be able to buy in the first place").
    await closeCheckouts("user_id = ? AND kind IN ('video','live')", p.user_id);
    await run("UPDATE bookings SET status = 'expired' WHERE user_id = ? AND status = 'pending_payment'", p.user_id);
    // What the bank took back pays for nothing until it's paid again: the tutorial, or the session's recording, is paused.
    const paused =
      d.outcome !== "lost" ? "" : p.kind === "video" ? `, and ${sale} is paused` : p.kind === "live" ? `, and the recording of ${sale} is paused` : "";
    await notifyPayout(p.user_id, {
      title: `You owe Blurbule ${formatUsd(cents)}`,
      body: `Your bank disputed the payment made on your account for ${sale}, and we found it wasn’t the artist’s fault or ours, so ${formatUsd(cents)} of what it cost Blurbule is yours to pay. Please pay it on your Payments page; until then you can’t buy tutorials or book sessions${paused}. If your card was used without your permission, your bank can help you get the money back.`,
      path: "/payments",
      ref: p.id,
    });
  }
  if (p && ruling === "artist") {
    if (own) await ownChargeDisputed({ ...d, ruling }, p);
    else await recoverFromArtist({ ...d, ruling }, p, opts.involved ? "our team found you took part in the payment" : faultWords(fix));
  }
  const whose = ruling === "learner" ? "the learner’s" : ruling === "artist" ? "the artist’s" : "Blurbule’s";
  await logAdmin(
    adminId,
    "dispute_ruled",
    `${adminId ? "" : "Automatically: "}Dispute of ${what} (${d.outcome}): ${whose} to pay${opts.involved ? ", as our team believes they took part in the payment" : ""}`,
    p ? { type: "payment", id: p.id } : undefined,
  );
  return { ok: true };
}

/**
 * An artist's own card payment (look spots, our team's check of a tutorial, or what they owed) that their bank disputed,
 * ruled theirs (the user, 2026-12-19: "the amount plus the bank's fee goes back on what they owe", disputed look spots
 * "like an unpaid renewal"). Lost: what the bank took back is owed again, without tax (its taxes were counted with the
 * payment), and the bank's fees as a fee, with GST/HST for an artist in Canada; look spots for the month running are
 * owed like a renewal the card didn't pay (look-spots.spotsDisputed). Won: only the bank's $15 is theirs. Charged to
 * their card, or off their next payouts, and they're told. Once (each charge has its key).
 */
async function ownChargeDisputed(d: Dispute, p: Payment) {
  const lost = d.outcome === "lost";
  const back = lost ? d.amount_cents : 0;
  const fees = DISPUTE_FEE_CENTS + (lost && d.answered ? DISPUTE_FEE_CENTS : 0);
  const what = await paymentWords(p);
  const backKey = `dispute-back:${d.id}`;
  if (back > 0) await chargeArtist(p.expert_id, { key: backKey, cents: back, memo: `Your bank took back your card payment for ${what}`, paymentId: p.id }, { collect: false });
  await chargeArtistFee(p.expert_id, { key: `dispute:${d.id}`, cents: fees, memo: `Your bank disputed your card payment for ${what}: the bank’s fees`, paymentId: p.id, fee: "dispute" }, { collect: false });
  const feesGst = await feeTax(p.expert_id, fees);
  const card = await chargeArtistCard(p.expert_id, { quiet: true });
  // Look spots for the month running are owed like a renewal the card didn't pay, so only when their card didn't pay
  // it just now: hidden looks would come straight back (spotsPaidCheck), their waiting requests declined for nothing.
  const spots = lost && p.kind === "spots" && (await chargeStillOwed(p.expert_id, feeKeys(backKey)))
    ? await (await import("./look-spots")).spotsDisputed(p.id, backKey)
    : null;
  const owes = back + fees + feesGst;
  const withGst = feesGst ? `, with ${formatUsd(feesGst)} in taxes on the fees` : "";
  const hidden = spots?.hidden ?? [];
  await notifyPayout(p.expert_id, {
    title: `You owe ${formatUsd(owes)} for a bank dispute`,
    body:
      (lost
        ? `Your bank took back your card payment for ${what}, and our team found it was a payment you agreed to. So what it took back (${formatUsd(back)}) is owed again, with the bank’s fees (${formatUsd(fees)}${withGst}). `
        : `Your bank disputed your card payment for ${what}, and it was decided for Blurbule, so the bank’s fee (${formatUsd(fees)}${withGst}) is yours to pay. `) +
      (hidden.length
        ? `Until it’s paid, ${hidden.length === 1 ? "this look is" : "these looks are"} hidden: ${hidden.map((l) => `“${l.title}”`).join(", ")}. If it isn’t paid by ${spots!.until}, ${hidden.length === 1 ? "it’s" : "they’re"} deleted. `
        : "") +
      cardWords(card, owes),
    path: "/studio/payouts?tab=card#owed",
    ref: p.id,
  });
  const recovery =
    `${lost ? `What their bank took back (${formatUsd(back)}) and the bank’s fees are owed again` : "The bank’s fee is theirs"}` +
    `${hidden.length ? `, and ${hidden.length === 1 ? "1 look is" : `${hidden.length} looks are`} hidden until it’s paid` : ""}. ` +
    teamCardWords(card, owes);
  await run("UPDATE disputes SET recovery = ?, recovered_at = ? WHERE id = ?", recovery, nowIso(), d.id);
  await logAdmin(null, "dispute_recovered", `Dispute of ${await describePayment(p)}: ${recovery}`, { type: "payment", id: p.id });
}

/**
 * Getting back what a dispute cost Blurbule when it was the artist's fault, in the order the user set (2026-12-13):
 *   1. Their pay for the sale is stopped if it hasn't reached them (payouts.stopPayoutFor): not sent yet, or in a payout
 *      Wise hasn't paid for. Once Wise has paid for a transfer it can't be cancelled, nor pulled back from their bank.
 *   2. What they owe for it (what they were sent, if it had gone; the card payment's cost; the bank's fees) is charged
 *      to the card they saved, at once, with Stripe's fee added.
 *   3. Whatever the card doesn't cover stays as something they owe: it comes off their next payouts, and our team can
 *      chase it from the admin page (Money owed to Blurbule).
 * The artist is told once, in words that say which of those happened; our team sees it on the dispute and the case.
 * Each step happens once, so it's safe to run again. Waits (false) while a payout with the sale in it is being sent
 * this minute: the scheduled jobs finish it (finishDisputeRecoveries).
 */
async function recoverFromArtist(d: Dispute, p: Payment, why: string): Promise<boolean> {
  // One at a time: our team's ruling and the scheduled jobs can reach a dispute together, and this charges a card and
  // tells the artist. Held in the database, so it holds across requests; one that crashed is let go after a while.
  const since = new Date(Date.now() - RECOVERY_HOLD_MINUTES * 60_000).toISOString();
  const mine =
    Number(
      (await run(
        "UPDATE disputes SET recovering_at = ? WHERE id = ? AND recovered_at IS NULL AND (recovering_at IS NULL OR recovering_at < ?)",
        nowIso(), d.id, since,
      )).changes,
    ) > 0;
  if (!mine) return !!await one("SELECT 1 FROM disputes WHERE id = ? AND recovered_at IS NOT NULL", d.id);
  try {
    return await recoverHeld(d, p, why);
  } finally {
    await run("UPDATE disputes SET recovering_at = NULL WHERE id = ?", d.id);
  }
}

/** How long a recovery holds its dispute before another run may take over (one that crashed part way). */
const RECOVERY_HOLD_MINUTES = 15;

/** recoverFromArtist's steps, once it holds the dispute. */
async function recoverHeld(d: Dispute, p: Payment, why: string): Promise<boolean> {
  const stop = await stopPayoutFor(p.id);
  if (stop === "pending") {
    await run("UPDATE disputes SET recovery = ? WHERE id = ? AND recovered_at IS NULL", "Waiting: their payout for it was being sent at that moment. It’s finished within the hour.", d.id);
    return false;
  }
  const what = await describePayment(p);
  const sale = await paymentWords(p);
  const now = await getPayment(p.id) ?? p;
  // Sent: Wise has it, or it went to something they owed then. All of their share is theirs to pay back.
  const sent = stop === "sent";
  const key = `dispute-share:${d.id}`;
  const share = await tx(async () => {
    // What they had of the sale: the reversal also took back the GST/HST on our fees given back with it (below).
    const before = (await one<{ c: number }>("SELECT -amount_cents AS c FROM ledger WHERE charge_key = ?", key))?.c;
    if (before !== undefined) return before - (await feeTaxGivenBack(p.id));
    const left = Math.max(0, await shareLeft(p.id));
    if (left > 0) {
      // All of their share goes back before it was sent, so the GST/HST on our fees taken from it does too
      // (payments.giveBackFeeTax). Sent, they owe back what they were sent.
      const back = sent ? 0 : await giveBackFeeTax(p, nowIso());
      await run(
        "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at, charge_key) VALUES (?, ?, ?, 'reversal', ?, ?, ?, ?)",
        newId(), p.expert_id, p.id, -(left + back), `A learner’s bank took back their payment for ${sale}`, nowIso(), key,
      );
    }
    if (!sent && (!now.transfer_ref || now.transfer_ref === "none")) await run("UPDATE payments SET transfer_ref = 'none' WHERE id = ?", p.id);
    return left;
  });
  const fees = rulingCost(d, p, "artist");
  // With GST/HST on the fees for an artist who lives in Canada (payments.chargeArtistFee), never on their pay taken back.
  const feesGst = await feeTax(p.expert_id, fees);
  await chargeArtistFee(p.expert_id, { key: `dispute:${d.id}`, cents: fees, memo: `A dispute that was your fault: the card processing fee and the bank’s fees (${sale})`, paymentId: p.id, fee: "dispute" }, { collect: false });
  const card = await chargeArtistCard(p.expert_id, { quiet: true });
  const owes = (sent ? share : 0) + fees + feesGst;
  const withGst = feesGst ? `, with ${formatUsd(feesGst)} in taxes on the fees` : "";
  // An artist who deleted their artist profile, with no card to charge (artistGone): Blurbule covers it. Their payouts
  // page isn't theirs any more, so the notice links elsewhere.
  const leftOwing = card.kind === "no-card" && (await artistGone(p.expert_id)) ? card.owed : null;
  await notifyPayout(p.expert_id, {
    title: sent ? `You owe ${formatUsd(owes)} for a bank dispute` : `A disputed sale won’t be paid, and you owe ${formatUsd(fees + feesGst)}`,
    body:
      `The learner’s bank took back their payment for ${sale}, and ${why}. ` +
      (sent
        ? `Your pay for it had already been sent, so you owe what you were sent (${formatUsd(share)}), the card processing fee and the bank’s fees${withGst}. `
        : `${stop === "stopped" ? "We stopped your payout for it before it was sent" : "It won’t be paid"}${share > 0 ? ` (${formatUsd(share)})` : ""}, and you owe the card processing fee and the bank’s fees (${formatUsd(fees + feesGst)}${withGst}). `) +
      (leftOwing !== null
        ? `You’ve deleted your artist profile and we have no card of yours to charge, so ${allOwed(leftOwing, owes, true)} stays on your record. It comes off your pay if you teach on Blurbule again.`
        : cardWords(card, owes)),
    path: leftOwing !== null ? "/notifications" : "/studio/payouts?tab=card#owed",
    ref: p.id,
  });
  const recovery =
    (sent ? `Their pay (${formatUsd(share)}) had already been sent, so it’s owed with the fees. ` : `Their pay${share > 0 ? ` (${formatUsd(share)})` : ""} ${stop === "stopped" ? "was stopped before it was sent" : "wasn’t sent"}. `) +
    (leftOwing !== null
      ? `They’ve deleted their artist profile and there’s no card of theirs to charge, so Blurbule covers ${allOwed(leftOwing, owes, false)}. It stays on their record and comes off their pay if they teach again.`
      : teamCardWords(card, owes));
  await run("UPDATE disputes SET recovery = ?, recovered_at = ? WHERE id = ?", recovery, nowIso(), d.id);
  await logAdmin(null, "dispute_recovered", `Dispute of ${what}: ${recovery}`, { type: "payment", id: p.id });
  return true;
}

/**
 * An artist who deleted their artist profile and has no card we can charge: theirs is removed CARD_KEEP_DAYS after
 * (lib/profile-delete.ts), or it expired. What a dispute that was their fault cost can't be got back, so Blurbule covers
 * it (the user, 2026-12-15, a learner's fault still being theirs to pay). It stays on their record, and comes off their
 * pay if they teach again.
 */
export async function artistGone(expertId: string) {
  return !!(await one("SELECT 1 FROM expert_profiles WHERE user_id = ? AND left_at IS NOT NULL", expertId)) && !(await usableCard(expertId));
}

/** Why a dispute was the artist's, to follow "and" in a sentence to them. */
function faultWords(fix: { outcome: string | null } | null | undefined) {
  return fix?.outcome === "not_fixed" ? "your fix to the tutorial wasn’t right" : fix ? "the tutorial wasn’t fixed in time" : "our team found it was your fault";
}

/** All they owe now, which may hold more than this dispute (`thisOne`): what came before is said, so the sum adds up. */
function allOwed(owed: number, thisOne: number, you: boolean) {
  if (owed <= thisOne) return `${you ? "what you owe" : "what they owe"} (${formatUsd(owed)})`;
  return `everything ${you ? "you owe" : "they owe"} now (${formatUsd(owed)}, with ${formatUsd(owed - thisOne)} from before)`;
}

/** A card's decline, to follow "but" in a sentence: "the card was declined". */
const declineWords = (why: string) => {
  const w = why.trim().replace(/\.$/, "");
  return w ? `${w.charAt(0).toLowerCase()}${w.slice(1)}` : "the card was declined";
};

/** How charging their card went, in a sentence for the artist; `thisOne` is what this dispute added. */
function cardWords(c: CardCharge, thisOne: number) {
  switch (c.kind) {
    case "charged":
      return `We’ve charged ${formatUsd(c.total)} to your card ending ${c.last4}: ${allOwed(c.owed, thisOne, true)} and the cost of charging your card.`;
    case "declined":
      return `We tried your card ending ${c.last4}, but ${declineWords(c.why)}, so ${allOwed(c.owed, thisOne, true)} will come off your next payouts. If you update your card on the Payouts page, we’ll charge it then.`;
    case "no-card":
      return `You haven’t saved a card, so ${allOwed(c.owed, thisOne, true)} will come off your next payouts.`;
    case "no-agreement":
      return `Your card ending ${c.last4} was saved in the Blurbule app, where it’s only for what you owe, and what you owe includes your look spots, so ${allOwed(c.owed, thisOne, true)} will come off your next payouts. To pay it now, agree to use your card for look spots on your Looks page.`;
    case "busy":
      return "It’s being charged to your card now.";
    default:
      return "Money we were holding for you covered it.";
  }
}

/** The same, for our team (disputes.recovery). */
function teamCardWords(c: CardCharge, thisOne: number) {
  switch (c.kind) {
    case "charged":
      return `Their card ending ${c.last4} was charged ${formatUsd(c.total)}: ${allOwed(c.owed, thisOne, false)}, plus the cost of charging it.`;
    case "declined":
      return `Their card ending ${c.last4} was declined, so ${allOwed(c.owed, thisOne, false)} comes off their next payouts.`;
    case "no-card":
      return `They have no card saved, so ${allOwed(c.owed, thisOne, false)} comes off their next payouts.`;
    case "no-agreement":
      return `Their card ending ${c.last4} was saved in the app, whose agreement doesn’t cover the look spots they owe, so ${allOwed(c.owed, thisOne, false)} comes off their next payouts until they agree to the website’s.`;
    case "busy":
      return "A charge to their card was already going through.";
    default:
      return "Money we were holding for them covered it.";
  }
}

/** Recoveries that waited for a payout being sent (recoverFromArtist): finished by the scheduled jobs. */
export async function finishDisputeRecoveries() {
  for (const d of await all<Dispute>("SELECT * FROM disputes WHERE ruling = 'artist' AND recovered_at IS NULL AND payment_id IS NOT NULL ORDER BY ruled_at")) {
    if (timeUp()) break;
    const p = await getPayment(d.payment_id!);
    if (!p) continue;
    try {
      await recoverFromArtist(d, p, faultWords(await fixForDispute(d.id)));
    } catch (err) {
      console.error(`[disputes] Couldn't finish getting back dispute ${d.id}.`, err);
    }
  }
}

/**
 * Our team gives the artist FIX_HOURS to fix the tutorial a dispute is about (the user, 2026-12-12), with `note`:
 * what's wrong. Fixed, it's evidence to send the bank; not fixed, and the bank takes the money, it's theirs to pay.
 */
export async function askArtistToFixDispute(disputeId: string, adminId: string, note: string): Promise<{ ok: true } | { error: string }> {
  const d = await one<Dispute>("SELECT * FROM disputes WHERE id = ?", disputeId);
  if (!d || d.ruling) return { error: "This dispute has already been ruled on." };
  const p = d.payment_id ? await getPayment(d.payment_id) : undefined;
  if (!p || p.kind !== "video") return { error: "Only a tutorial can be fixed." };
  const res = await requestFix({ paymentId: p.id, disputeId: d.id, adminId, note });
  if ("error" in res) return res;
  await logAdmin(adminId, "dispute_fix_asked", `Dispute of ${await describePayment(p)}: the artist was asked to fix it within ${FIX_HOURS} hours`, { type: "payment", id: p.id });
  return { ok: true };
}

/**
 * Our team has watched the artist's fix to a disputed tutorial: right (the learner is told; send it to the bank as
 * evidence), or not (the artist is told it's theirs to pay if the bank takes the money; our team rules it once the bank
 * has decided, as the site doesn't).
 */
export async function checkDisputeFix(disputeId: string, adminId: string, fixed: boolean, note: string): Promise<{ ok: true } | { error: string }> {
  const d = await one<Dispute>("SELECT * FROM disputes WHERE id = ?", disputeId);
  const fix = await fixForDispute(disputeId);
  if (!d || !fix || fix.closed_at) return { error: "There’s no fix waiting to be checked on this dispute." };
  if (!fix.ready_at) return { error: "The artist hasn’t said it’s ready yet." };
  const p = await getPayment(fix.payment_id);
  if (!p || !await closeFix(fix.id, fixed ? "fixed" : "not_fixed")) return { error: "This fix has already been checked." };
  const words = tidyNote(note);
  const title = (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title ?? "the tutorial";
  await logAdmin(adminId, "dispute_fix_checked", `Dispute of ${await describePayment(p)}: the fix was ${fixed ? "right" : "not right"}`, { type: "payment", id: p.id });
  if (fixed) {
    await notifyPayout(p.user_id, { title: "The tutorial has been fixed", body: `“${title}” has been fixed, and we’ve checked it. Watch it again from your library.${words ? ` ${words}` : ""}`, path: `/looks/${p.ref_id}`, ref: p.id });
    await notifyPayout(p.expert_id, { title: "Thanks for fixing it", body: `We’ve checked your fix to “${title}”, and it’s right. We’ll send it to the learner’s bank as evidence.${words ? ` ${words}` : ""}`, path: `/studio/looks/${p.ref_id}`, ref: p.id });
  } else {
    await notifyPayout(p.expert_id, {
      title: `Your fix to “${title}” isn’t right yet`,
      body: `${words ? `${words} ` : ""}If the learner’s bank takes the money back, you owe everything Blurbule loses: what you were paid for the sale, the card processing fee and the bank’s fees, charged to your card.`,
      path: `/studio/looks/${p.ref_id}`,
      ref: p.id,
    });
  }
  return { ok: true };
}

/**
 * Disputes whose fix time is up with no answer from the artist: they're told what happens next, and so is our team.
 * The site doesn't rule whose it is (the user, 2026-12-13): once the bank has decided, our team does, reminded every 24
 * hours until they have (lib/team-reminders.ts).
 */
export async function expireDisputeFixes() {
  for (const f of await lapsedFixes()) {
    if (timeUp()) break;
    if (!f.dispute_id || !await closeFix(f.id, "missed")) continue;
    const d = await one<Dispute>("SELECT * FROM disputes WHERE id = ?", f.dispute_id);
    const p = await getPayment(f.payment_id);
    if (!d || !p) continue;
    // Decided by the bank already: our team rules whose it was, reminded until they have (lib/team-reminders.ts).
    if (d.outcome) continue;
    const title = (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title ?? "your tutorial";
    await notifyPayout(p.expert_id, {
      title: `“${title}” wasn’t fixed in time`,
      body: `You had ${FIX_HOURS} hours to fix it. If the learner’s bank takes the money back, you owe everything Blurbule loses: what you were paid for the sale, the card processing fee and the bank’s fees, charged to your card.`,
      path: `/studio/looks/${p.ref_id}`,
      ref: p.id,
    });
    await mailTeamAlert(
      "A disputed tutorial wasn’t fixed in time",
      [
        `The artist didn’t fix “${title}” within ${FIX_HOURS} hours.`,
        "If the bank takes the money back, rule the dispute the artist’s on the Cases tab, under Bank disputes, and it’s charged to them. You can also accept the dispute in Stripe’s dashboard.",
      ],
      `/admin/cases/${p.id}`,
      "orders",
    ).catch(() => {});
  }
}
