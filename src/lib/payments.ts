import "server-only";
import Stripe from "stripe";
import { afterCommit, all, one, run, tx, newId, nowIso } from "./db";
import { formatUsd, processingFee, splitFees, withCardFee } from "./money";
import { notifyBooking, notifyPayout, notifyQuiet } from "./notifications";
import { mailLearnerCancelled, mailMissedByBoth, mailNoShowRefund, mailReceipt, mailRefund, mailRequestSent, mailTeamAlert } from "./mails";
import { REPORT_HOURS } from "./booking-rules";
import { subscribeAccount } from "./newsletter";
import { timeUp } from "./job-runs";
import { sellerTax } from "./tax";
import { artistFeeTax, chargesGstHst, learnerTax, taxInRefund, taxLabel, type TaxPlace } from "./sales-tax";

// ---------------------------------------------------------------------------------------------
// Payments (the user, 2026-12-12: Stripe only, no Stripe Connect or PayPal). Learners pay Blurbule on its own checkout
// page, and all of it stays with Blurbule: Stripe pays it out to Blurbule's Wise account, and each artist's share is sent
// from there by Wise (lib/payouts.ts), one sale or session at a time, REPORT_HOURS after it, unless the learner reported
// a problem first. Two providers share one flow:
//   test   – the default. A built-in card form that behaves like Stripe's test mode
//            (4242 4242 4242 4242 succeeds, 4000 0000 0000 0002 is declined). No money moves.
//   stripe – used automatically when STRIPE_SECRET_KEY is set: Stripe's form, embedded in the checkout page (an
//            embedded Checkout Session: cards, Apple Pay, Google Pay and Link). A tutorial is charged at once. A live
//            session is first only held on the learner's card (a manual capture) while the artist decides: charged when
//            they confirm (capturePayment), let go when they don't (releasePayment).
//
// The ledger is what Blurbule owes each artist, and what they owe it: 'earning' their share of a sale, 'reversal' part of
// it taken back, 'charge' something they owe (a cancellation fee, the card fee of a refund that was their fault, a lost
// dispute), 'payout' money that moved: minus when Wise sent it to them, plus when they paid by card. What they owe is
// charged to the card they saved at once (collectArtistDebt); anything the card doesn't cover comes off their next
// payouts.
// ---------------------------------------------------------------------------------------------

export type Payment = {
  id: string;
  user_id: string;
  expert_id: string;
  /** "settle": someone paying what they owe Blurbule (settle_side says who); they're both user_id and expert_id. */
  kind: "video" | "live" | "settle";
  ref_id: string;
  price_cents: number;
  user_fee_cents: number;
  expert_fee_cents: number;
  total_cents: number;
  expert_net_cents: number;
  platform_cents: number;
  /** "authorized": a live session's amount is held on the card while the artist decides; "released": that hold was let go. */
  status: "pending" | "authorized" | "paid" | "released" | "refunded" | "failed" | "expired";
  /** "paypal" only on payments from before 2026-12-12. */
  provider: "test" | "stripe" | "paypal";
  /** cs: a Stripe Checkout Session, pi: its PaymentIntent. */
  provider_ref: string | null;
  created_at: string;
  paid_at: string | null;
  refunded_cents: number;
  refunded_at: string | null;
  instant_access_at: string | null;
  /** Set once the artist's share of it is done with: 'wise:<payout id>', 'debt' (all of it went to what they owed), or older values. */
  transfer_ref: string | null;
  /** What came off the artist's share of this payment for something they owed, when it was sent. */
  deducted_cents: number;
  hold_share: number;
  authorized_at: string | null;
  released_at: string | null;
  /** A hold Stripe didn't confirm letting go: tried again by the timer (retryReleases). */
  release_retry_at: string | null;
  /** A 'settle' payment: an artist ('artist') or a learner ('learner') paying what they owe. */
  settle_side: "artist" | "learner" | null;
  payout_id: string | null;
  /** 1 when the buyer ticked the newsletter box at checkout: they're subscribed once it goes through (buyerNewsletter). */
  newsletter: number;
  /** The look as it was at checkout (lib/snapshots.ts): what the learner bought or booked, kept if it changes later. */
  snapshot_id: string | null;
  /** GST/HST the learner pays on top (lib/sales-tax.ts), in total_cents; what it's on; where and at what rate. */
  tax_cents: number;
  tax_base_cents: number;
  tax_province: string | null;
  /** Basis points: 1300 is 13%. */
  tax_rate_bp: number | null;
  /** Where the learner said they live (a country code), when they were asked. */
  buyer_country: string | null;
  /** A registered artist's own GST/HST, already in their price: shown on the receipt, theirs to remit. */
  tax_artist_cents: number;
  /** GST/HST on Blurbule's fees to the artist (they live in Canada), taken off their share; null until worked out. */
  expert_tax_cents: number | null;
  expert_tax_province: string | null;
};

/** How cards are paid: Stripe when it's set up, else the test form. */
export const PAYMENT_PROVIDER: "test" | "stripe" = process.env.STRIPE_SECRET_KEY ? "stripe" : "test";
// Stripe's own limit is 80 seconds a request: ours is 15, so a slow answer is an error we can show, inside the 60 seconds
// Netlify gives a function even with Stripe's two tries again (same idempotency key, so nothing happens twice).
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY, { timeout: 15_000, maxNetworkRetries: 2 }) : null;
/** The key Stripe's form opens with (public by design). Null in test mode. */
export const STRIPE_PUBLISHABLE_KEY = stripe ? process.env.STRIPE_PUBLISHABLE_KEY?.trim() || null : null;

/** Stripe, when it's set up: for the webhook, and saving an artist's card (lib/artist-card.ts). */
export function stripeClient() {
  return stripe;
}
export const stripeWebhookClient = stripeClient;

/**
 * An earning's available_at while its live session hasn't happened yet. Once it has (bookings.settleBookings), it's when
 * the learner's REPORT_HOURS to report a problem end.
 */
export const SESSION_HOLD = "9999-12-31T23:59:59.999Z";

/** The moment REPORT_HOURS after `iso`. */
export const reportWindowEnd = (iso: string) => new Date(Date.parse(iso) + REPORT_HOURS * 3_600_000).toISOString();

export async function getPayment(id: string) {
  return await one<Payment>("SELECT * FROM payments WHERE id = ?", id);
}

// --- The artist's side of the ledger ----------------------------------------------------------

/** What's left of the artist's share of one sale: their earning, less what was taken back. */
export async function shareLeft(paymentId: string) {
  return (await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM ledger WHERE payment_id = ? AND type IN ('earning','reversal')", paymentId))!.c;
}

/** How much of the artist's share of a payment hasn't been taken back by a refund yet (refunds.artist_cents). */
export async function artistShareLeft(p: Pick<Payment, "id" | "expert_net_cents">) {
  const taken = (await one<{ c: number }>("SELECT COALESCE(SUM(artist_cents), 0) AS c FROM refunds WHERE payment_id = ?", p.id))!.c;
  return Math.max(0, Math.min(p.expert_net_cents - taken, await shareLeft(p.id)));
}

/** SQL, the artist's shares not sent yet: sales still in their 72 hours, on hold, or waiting for their account details. */
const UNSENT_SQL = `SELECT COALESCE(SUM(s.c), 0) AS c FROM (
    SELECT GREATEST(0, SUM(l.amount_cents)) AS c FROM ledger l JOIN payments p ON p.id = l.payment_id
     WHERE l.expert_id = ? AND l.type IN ('earning','reversal') AND p.transfer_ref IS NULL
     GROUP BY l.payment_id) s`;

/** The artist's shares not sent yet (UNSENT_SQL). */
export async function unsentShares(expertId: string) {
  return (await one<{ c: number }>(UNSENT_SQL, expertId))!.c;
}

/**
 * Everything else in the artist's ledger: below zero, what they owe Blurbule (charges, refunds after they were paid);
 * above, money of theirs that goes with their next payout (a card payment that crossed with a payout, say).
 */
export async function otherBalance(expertId: string) {
  const total = (await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM ledger WHERE expert_id = ?", expertId))!.c;
  return total - await unsentShares(expertId);
}

/** What an artist owes Blurbule now, whatever they're still to be paid: charged to their card, else off their next payouts. */
export async function artistDebt(expertId: string) {
  return Math.max(0, -await otherBalance(expertId));
}
/** The same: what they owe, which they pay before deleting their artist profile (lib/profile-delete.ts). */
export const artistOwes = artistDebt;

/**
 * What an artist's debt is made of, newest first, for our team chasing it (admin: Money owed): the charges, and pay
 * taken back after it was sent, that it isn't paid off from yet (whatever they pay goes to the oldest first). Each with
 * what's left of it; the last is the oldest still owed.
 */
export async function artistDebtItems(expertId: string): Promise<{ memo: string; cents: number; at: string }[]> {
  let left = await artistDebt(expertId);
  if (left <= 0) return [];
  const rows = await all<{ memo: string; amount_cents: number; created_at: string }>(
    `SELECT l.memo, l.amount_cents, l.created_at FROM ledger l LEFT JOIN payments p ON p.id = l.payment_id
      WHERE l.expert_id = ? AND l.amount_cents < 0
        AND (l.type = 'charge' OR (l.type = 'reversal' AND p.transfer_ref IS NOT NULL AND p.transfer_ref != 'none'))
      ORDER BY l.created_at DESC, l.seq DESC`,
    expertId,
  );
  const items: { memo: string; cents: number; at: string }[] = [];
  for (const r of rows) {
    if (left <= 0) break;
    const cents = Math.min(-r.amount_cents, left);
    items.push({ memo: r.memo, cents, at: r.created_at });
    left -= cents;
  }
  return items;
}

/** What paying `owedCents` by card costs, with Stripe's fee added on top so Blurbule receives all of it (the user, 2026-12-12). */
export const settleTotal = withCardFee;

/** A 'payout' line in the ledger: minus when money was sent to the artist, plus when they paid. Inside the transaction that says why. */
async function recordPayout(expertId: string, paymentId: string | null, cents: number, memo: string, at = nowIso()) {
  await run(
    "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at) VALUES (?, ?, ?, 'payout', ?, ?, ?)",
    newId(), expertId, paymentId, cents, memo, at,
  );
}

/**
 * Something an artist owes Blurbule (the user, 2026-12-12): a cancellation fee, not joining a session, the card fee of a
 * refund that was their fault, a dispute. Once per `key`. It's charged to their saved card at once (collectArtistDebt);
 * whatever isn't comes off their next payouts. True when it was added now.
 */
export async function chargeArtist(
  expertId: string,
  c: { key: string; cents: number; memo: string; paymentId?: string | null },
  /** collect: false when the caller charges the card itself, to tell them how it went (disputes.ts). */
  opts: { collect?: boolean } = {},
) {
  if (c.cents <= 0) return false;
  const added = Number(
    (await run(
      `INSERT OR IGNORE INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at, charge_key)
       VALUES (?, ?, ?, 'charge', ?, ?, ?, ?)`,
      newId(), expertId, c.paymentId ?? null, -c.cents, c.memo, nowIso(), c.key,
    )).changes,
  ) > 0;
  // Charged once whatever called this has committed (afterCommit), and waited for: a serverless function can stop as soon
  // as it has answered, so nothing here is left running in the background.
  if (added && opts.collect !== false) {
    await afterCommit(() => collectArtistDebt(expertId).catch((err) => console.error(`[payments] Charging artist ${expertId}'s card failed.`, err)));
  }
  return added;
}

/** The card an artist saved for what they owe, if any. */
export async function artistCard(expertId: string) {
  const c = await one<{ stripe_customer_id: string | null; card_pm_id: string | null; card_brand: string | null; card_last4: string | null; card_exp: string | null; card_saved_at: string | null }>(
    "SELECT stripe_customer_id, card_pm_id, card_brand, card_last4, card_exp, card_saved_at FROM expert_profiles WHERE user_id = ?",
    expertId,
  );
  return c?.card_pm_id && c.card_last4 ? c : null;
}

/** Whether a card's "MM/YY" has passed: a card works until the end of the month it expires. */
export function cardExpired(exp: string | null, now = new Date()) {
  const m = /^(\d{2})\/(\d{2})$/.exec(exp ?? "");
  if (!m) return false;
  const year = 2000 + Number(m[2]);
  const month = Number(m[1]);
  return year < now.getUTCFullYear() || (year === now.getUTCFullYear() && month < now.getUTCMonth() + 1);
}

/** The artist's card, if it can still be charged: an expired card doesn't count as a card (it's still shown, to replace). */
export async function usableCard(expertId: string) {
  const c = await artistCard(expertId);
  return c && !cardExpired(c.card_exp) ? c : null;
}

/** How long a charge to an artist's saved card counts as going through (chargeArtistCard): nothing else takes the debt meanwhile. */
const CARD_CHARGE_MINUTES = 10;

/** A charge to the artist's saved card for what they owe is going through now (chargeArtistCard). */
export async function cardChargeGoing(expertId: string) {
  const since = new Date(Date.now() - CARD_CHARGE_MINUTES * 60_000).toISOString();
  return !!await one(
    "SELECT 1 FROM payments WHERE kind = 'settle' AND user_id = ? AND status = 'pending' AND settle_side = 'artist' AND provider_ref = 'card-on-file' AND created_at > ?",
    expertId, since,
  );
}

/** Test cards that save but can't be charged (like Stripe's 4000 0000 0000 0341). */
const TEST_DECLINES = ["0341", "0002"];

/** How charging an artist's card for what they owe went (chargeArtistCard). Amounts in cents; total has the card fee. */
export type CardCharge =
  | { kind: "charged"; owed: number; total: number; last4: string }
  | { kind: "declined"; owed: number; total: number; last4: string; why: string }
  | { kind: "no-card"; owed: number }
  | { kind: "busy"; owed: number }
  | { kind: "none" };

/**
 * Charges what an artist owes to the card they saved, at once (the user, 2026-12-12), Stripe's fee added (settleTotal).
 * One charge at a time per artist. If the card is declined, or they have none, it comes off their next payouts, and
 * they're told. Returns what was charged, before the fee.
 */
export async function collectArtistDebt(expertId: string): Promise<number> {
  const r = await chargeArtistCard(expertId);
  return r.kind === "charged" ? r.owed : 0;
}

/**
 * The same, saying how it went. quiet: the artist isn't told of a decline here, because the caller tells them in its own
 * words (disputes.ts).
 */
export async function chargeArtistCard(expertId: string, opts: { quiet?: boolean } = {}): Promise<CardCharge> {
  // After whatever called it has finished its own transaction (a charge is added inside one, say).
  await null;
  // An expired card isn't tried: what they owe comes off their next payouts, and they're asked for a new card.
  const card = await usableCard(expertId);
  if (!card) {
    const owed = await artistDebt(expertId);
    return owed > 0 ? { kind: "no-card", owed } : { kind: "none" };
  }
  let busy = 0;
  const claimed = await tx(async () => {
    const owed = await artistDebt(expertId);
    if (owed <= 0) return null;
    // One at a time: another charge still going through covers it.
    if (await cardChargeGoing(expertId)) {
      busy = owed;
      return null;
    }
    const id = newId();
    const total = settleTotal(owed);
    await run(
      `INSERT INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents,
         total_cents, expert_net_cents, platform_cents, status, provider, provider_ref, settle_side)
       VALUES (?, ?, ?, 'settle', ?, ?, ?, 0, ?, 0, ?, 'pending', ?, 'card-on-file', 'artist')`,
      id, expertId, expertId, expertId, owed, total - owed, total, total, PAYMENT_PROVIDER,
    );
    return { id, owed, total };
  });
  if (!claimed) return busy > 0 ? { kind: "busy", owed: busy } : { kind: "none" };
  let ref: string | null = null;
  let declined = "";
  if (stripe && card.stripe_customer_id && !card.card_pm_id!.startsWith("test_")) {
    try {
      const pi = await stripe.paymentIntents.create(
        {
          amount: claimed.total,
          currency: "usd",
          customer: card.stripe_customer_id,
          payment_method: card.card_pm_id!,
          off_session: true,
          confirm: true,
          description: "What you owe Blurbule",
          metadata: { payment_id: claimed.id },
        },
        { idempotencyKey: `artist-debt-${claimed.id}` },
      );
      if (pi.status === "succeeded") ref = `pi:${pi.id}`;
      else declined = "The card needs the cardholder to approve the payment.";
    } catch (err) {
      declined = (err as Stripe.errors.StripeError)?.message || "The card was declined.";
      console.error(`[payments] Couldn't charge artist ${expertId}'s card for what they owe.`, err);
    }
  } else if (TEST_DECLINES.includes(card.card_last4!)) {
    declined = "The card was declined (test card).";
  } else {
    ref = "test-card";
  }
  if (!ref) {
    await run("UPDATE payments SET status = 'failed', provider_ref = 'card-on-file-declined' WHERE id = ? AND status = 'pending'", claimed.id);
    if (!opts.quiet) {
      await notifyPayout(expertId, {
        title: `We couldn’t charge your card ${formatUsd(claimed.total)}`,
        body: `${declined.replace(/\.?$/, ".")} What you owe (${formatUsd(claimed.owed)}) will come off your next payouts instead. You can update your card on the Payouts page.`,
        path: "/studio/payouts",
      });
    }
    return { kind: "declined", owed: claimed.owed, total: claimed.total, last4: card.card_last4!, why: declined };
  }
  await markPaid(claimed.id, ref, "pending");
  return { kind: "charged", owed: claimed.owed, total: claimed.total, last4: card.card_last4! };
}

// --- What a learner owes (a bank dispute ruled not valid) ------------------------------------

/** What a learner owes Blurbule: only after our team ruled their bank dispute wasn't valid (the user, 2026-12-12). */
export async function learnerOwes(userId: string) {
  return (await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM learner_charges WHERE user_id = ? AND paid_at IS NULL", userId))!.c;
}

/**
 * A card payment for what someone owes Blurbule, Stripe's fee added: an artist ("artist", so they can delete their artist
 * profile, or before their card is charged), or a learner ("learner", before they can buy or book again). One at a time:
 * a checkout already started for the same amount is reused, an older one for a different amount closed. Null when they
 * owe nothing.
 */
export async function createSettlement(userId: string, side: "artist" | "learner" = "artist"): Promise<Payment | null> {
  const owed = side === "artist" ? await artistDebt(userId) : await learnerOwes(userId);
  if (owed <= 0) return null;
  const open = await one<{ id: string }>(
    `SELECT id FROM payments WHERE kind = 'settle' AND user_id = ? AND status = 'pending' AND price_cents = ? AND COALESCE(settle_side, 'artist') = ?
        AND COALESCE(provider_ref, '') != 'card-on-file' ORDER BY created_at DESC LIMIT 1`,
    userId, owed, side,
  );
  if (open) return (await getPayment(open.id))!;
  await run(
    "UPDATE payments SET status = 'expired' WHERE kind = 'settle' AND user_id = ? AND status = 'pending' AND COALESCE(settle_side, 'artist') = ? AND COALESCE(provider_ref, '') != 'card-on-file'",
    userId, side,
  );
  const total = settleTotal(owed);
  const id = newId();
  await run(
    `INSERT INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents,
       total_cents, expert_net_cents, platform_cents, status, provider, settle_side)
     VALUES (?, ?, ?, 'settle', ?, ?, ?, 0, ?, 0, ?, 'pending', ?, ?)`,
    id, userId, userId, userId, owed, total - owed, total, total, PAYMENT_PROVIDER, side,
  );
  return (await getPayment(id))!;
}

// --- Taking payments --------------------------------------------------------------------------

export async function createPayment(input: {
  userId: string;
  expertId: string;
  kind: "video" | "live";
  refId: string;
  priceCents: number;
  /** A tutorial bought to watch straight away: the learner agreed they can't cancel it once it's unlocked. */
  instantAccess?: boolean;
  /** The look as it was at checkout (lib/snapshots.ts): what the learner is paying for. */
  snapshotId?: string | null;
}): Promise<Payment> {
  const fees = splitFees(input.priceCents);
  // GST/HST where the learner has said they live (asked at checkout otherwise: setLearnerPlace).
  const place = await learnerPlace(input.userId);
  const tax = learnerTax(place, await sellerTax(input.expertId), fees);
  const id = newId();
  await run(
    `INSERT INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents,
       total_cents, expert_net_cents, platform_cents, status, provider, instant_access_at, snapshot_id,
       tax_cents, tax_base_cents, tax_province, tax_rate_bp, buyer_country, tax_artist_cents)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, input.userId, input.expertId, input.kind, input.refId, fees.priceCents, fees.userFeeCents,
    fees.expertFeeCents, fees.totalCents + (tax?.cents ?? 0), fees.expertNetCents, fees.platformCents, PAYMENT_PROVIDER,
    input.instantAccess ? nowIso() : null, input.snapshotId ?? null,
    tax?.cents ?? 0, tax?.baseCents ?? 0, tax?.province ?? null, tax ? Math.round(tax.rate * 10_000) : null, place?.country ?? null,
    tax?.artistCents ?? 0,
  );
  return (await getPayment(id))!;
}

// --- GST/HST (lib/sales-tax.ts) -----------------------------------------------------------------

/**
 * Whether a payment waits for the learner to say where they live before it can be paid: while Blurbule charges GST/HST,
 * for a tutorial or a live session (not what someone owes Blurbule, which carries none).
 */
export const needsTaxPlace = (p: Pick<Payment, "kind" | "buyer_country">) => chargesGstHst() && p.kind !== "settle" && !p.buyer_country;

/** Where a learner lives, for GST/HST: what they said at checkout (setLearnerPlace). Null when they haven't said. */
export async function learnerPlace(userId: string): Promise<TaxPlace | null> {
  const u = await one<{ tax_country: string | null; tax_province: string | null }>("SELECT tax_country, tax_province FROM users WHERE id = ?", userId);
  return u?.tax_country ? { country: u.tax_country, province: u.tax_country === "CA" ? u.tax_province : null } : null;
}

/**
 * Saves where a learner lives (asked at checkout, kept for next time) and works out a waiting payment's GST/HST again.
 * A card checkout already opened at the old total is closed first, so Stripe's form opens again at the new one.
 */
export async function setLearnerPlace(
  paymentId: string,
  place: { country: string; province: string | null; postalCode: string | null },
): Promise<{ error?: string }> {
  const p = await getPayment(paymentId);
  if (!p || p.status !== "pending" || p.kind === "settle") return { error: "This checkout has closed. Refresh the page to see where it stands." };
  if (p.provider_ref?.startsWith("cs:") && stripe) {
    try {
      const open = await stripe.checkout.sessions.retrieve(p.provider_ref.slice(3));
      if (open.status === "complete") return { error: "This payment is already going through, so it can’t be changed now." };
      if (open.status === "open") await stripe.checkout.sessions.expire(open.id);
    } catch (err) {
      console.error(`[payments] Couldn't close the card checkout of payment ${p.id} to change its tax.`, err);
      return { error: "We couldn’t update the card form just now. Try again in a moment." };
    }
  }
  await run("UPDATE users SET tax_country = ?, tax_province = ?, tax_postal_code = ? WHERE id = ?", place.country, place.province, place.postalCode, p.user_id);
  // The fees as they were set when the checkout was made, not as they'd be today.
  const fees = { priceCents: p.price_cents, userFeeCents: p.user_fee_cents, userCardCents: p.total_cents - p.tax_cents - p.price_cents - p.user_fee_cents };
  const where = { country: place.country, province: place.country === "CA" ? place.province : null };
  const tax = learnerTax(where, await sellerTax(p.expert_id), fees);
  await run(
    `UPDATE payments SET total_cents = ?, tax_cents = ?, tax_base_cents = ?, tax_province = ?, tax_rate_bp = ?, buyer_country = ?, tax_artist_cents = ?,
       provider_ref = CASE WHEN provider_ref LIKE 'cs:%' THEN NULL ELSE provider_ref END
     WHERE id = ? AND status = 'pending'`,
    p.total_cents - p.tax_cents + (tax?.cents ?? 0), tax?.cents ?? 0, tax?.baseCents ?? 0, tax?.province ?? null,
    tax ? Math.round(tax.rate * 10_000) : null, place.country, tax?.artistCents ?? 0, p.id,
  );
  return {};
}

/**
 * GST/HST on what Blurbule charges an artist on a sale (its fee and their share of the card processing), when they live
 * in Canada (sales-tax.artistFeeTax). Worked out once: as the sale is paid if their tax information is in, otherwise
 * before their share is sent (payouts.payArtist), as their tax information is needed by then. It comes off their share
 * in the ledger, a line of its own, never more than what's left of it: a sale whose share was all given back to the
 * learner carries no fee, so no tax on one.
 */
export async function applyArtistFeeTax(paymentId: string) {
  const p = await getPayment(paymentId);
  if (!p || (p.kind !== "video" && p.kind !== "live") || p.expert_tax_cents !== null || p.transfer_ref) return;
  const earned = await one<{ at: string | null }>("SELECT MAX(available_at) AS at FROM ledger WHERE payment_id = ? AND type = 'earning'", p.id);
  if (!earned?.at) return;
  const seller = await sellerTax(p.expert_id);
  if (!seller) return;
  const t = artistFeeTax(seller, { expertFeeCents: p.expert_fee_cents, expertCardCents: p.price_cents - p.expert_fee_cents - p.expert_net_cents });
  await tx(async () => {
    const left = await shareLeft(p.id);
    const cents = t && left > 0 ? Math.min(t.cents, left) : 0;
    const set = Number(
      (await run(
        "UPDATE payments SET expert_tax_cents = ?, expert_tax_province = ? WHERE id = ? AND expert_tax_cents IS NULL AND transfer_ref IS NULL",
        cents, cents ? t!.province : null, p.id,
      )).changes,
    );
    if (!set || !cents) return;
    await run(
      "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at, charge_key) VALUES (?, ?, ?, 'reversal', ?, ?, ?, ?)",
      newId(), p.expert_id, p.id, -cents, `GST/HST on our fees: ${taxLabel(t!.province)}`, earned.at, `gst-fee:${p.id}`,
    );
  });
}

/** The same for each of an artist's sales still waiting for it: once they've given their tax information. */
export async function applyArtistFeeTaxes(expertId: string) {
  for (const s of await all<{ id: string }>(
    `SELECT p.id FROM payments p WHERE p.expert_id = ? AND p.kind IN ('video','live') AND p.expert_tax_cents IS NULL AND p.transfer_ref IS NULL
        AND EXISTS (SELECT 1 FROM ledger l WHERE l.payment_id = p.id AND l.type = 'earning')`,
    expertId,
  )) await applyArtistFeeTax(s.id);
}

/** What a payment is for, as the payer sees it on Stripe's page and their statement. */
export async function describePayment(p: Payment) {
  if (p.kind === "settle") return "What you owe Blurbule";
  // The look's name as it was at checkout (lib/snapshots.ts), else as it is now.
  const kept = p.snapshot_id ? (await one<{ title: string }>("SELECT title FROM look_snapshots WHERE id = ?", p.snapshot_id))?.title : undefined;
  if (p.kind === "video") return `Tutorial: ${kept ?? (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title ?? "video"}`;
  const name = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", p.expert_id))?.name ?? "your artist";
  // Booked for a look since 2026-12-12: "Live session: Soft glam with Mercy".
  const look = kept ?? (await one<{ title: string }>("SELECT l.title FROM bookings b JOIN looks l ON l.id = b.look_id WHERE b.id = ?", p.ref_id))?.title;
  return look ? `Live session: ${look} with ${name}` : `Live session with ${name}`;
}

/**
 * The same, for the middle of a sentence to the learner or the artist: "the tutorial “Soft glam”", "the live session
 * “Soft glam”" (with no artist's name, so it reads right to the artist too).
 */
export async function paymentWords(p: Pick<Payment, "kind" | "ref_id" | "snapshot_id">) {
  if (p.kind === "settle") return "what you owed Blurbule";
  const kept = p.snapshot_id ? (await one<{ title: string }>("SELECT title FROM look_snapshots WHERE id = ?", p.snapshot_id))?.title : undefined;
  const title =
    kept ??
    (p.kind === "video"
      ? (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title
      : (await one<{ title: string }>("SELECT l.title FROM bookings b JOIN looks l ON l.id = b.look_id WHERE b.id = ?", p.ref_id))?.title);
  return `the ${p.kind === "video" ? "tutorial" : "live session"}${title ? ` “${title}”` : ""}`;
}

/** Whether a payment can still be paid: waiting, and for a live session, its time still kept for the learner. */
export async function stillPayable(p: Payment) {
  if (p.status !== "pending" || p.provider_ref === "card-on-file") return false;
  // A tutorial they have already (paid for in another tab meanwhile) isn't paid for twice.
  if (p.kind === "video") return !await ownsTutorial(p);
  return p.kind === "settle" || !!await one("SELECT 1 FROM bookings WHERE id = ? AND status = 'pending_payment'", p.ref_id);
}

/** Whether a tutorial payment's buyer has the tutorial already, from another payment. */
export async function ownsTutorial(p: Pick<Payment, "id" | "kind" | "user_id" | "ref_id">) {
  return p.kind === "video" && !!await one("SELECT 1 FROM purchases WHERE user_id = ? AND look_id = ? AND payment_id <> ?", p.user_id, p.ref_id, p.id);
}

/**
 * SQL, true for a look (aliased l) whose tutorial is on sale: published, sold as a tutorial with its video, not taken
 * down, held or hidden by our team, and its artist neither hidden, suspended nor gone. A tutorial paid for once it no
 * longer is goes back to the card (markPaid).
 */
export const TUTORIAL_ON_SALE_SQL = `(l.status = 'published' AND l.sell_tutorial = 1 AND l.video_file IS NOT NULL AND l.removed_at IS NULL
  AND l.held_at IS NULL AND l.hidden_at IS NULL AND l.left_at IS NULL
  AND EXISTS (SELECT 1 FROM expert_profiles se JOIN users su ON su.id = se.user_id
    WHERE se.user_id = l.expert_id AND se.hidden_at IS NULL AND se.left_at IS NULL AND su.suspended_at IS NULL AND su.deleted_at IS NULL))`;

/** The reasons a tutorial payment goes back to the card as soon as it's paid (markPaid), as its refund records them. */
const PAID_TWICE = "Paid twice for the same tutorial";
const OFF_SALE = "The tutorial was no longer for sale when it was paid for";

/** Why a tutorial payment went back to the card as soon as it was paid (markPaid), for the checkout's return page. */
export async function givenBack(paymentId: string): Promise<"twice" | "off-sale" | null> {
  const r = await one<{ reason: string }>("SELECT reason FROM refund_retries WHERE payment_id = ?", paymentId);
  return r?.reason === PAID_TWICE ? "twice" : r?.reason === OFF_SALE ? "off-sale" : null;
}

/**
 * Stripe's form on the checkout page: an embedded Checkout Session for cards, with Apple Pay and Google Pay on the
 * devices that have them, and Link (the user, 2026-12-11: not Klarna, Afterpay, Cash App or Amazon Pay, even if they're
 * switched on in Stripe). Returns the secret the form opens with, or null when Stripe isn't set up or the payment can't
 * be paid. A session still open from before (a reload, another tab) is reused, so one payment has one card checkout.
 */
export async function stripeClientSecret(paymentId: string, origin: string): Promise<string | null> {
  const payment = await getPayment(paymentId);
  if (!stripe || !payment || !await stillPayable(payment) || payment.provider === "test" || needsTaxPlace(payment)) return null;
  if (payment.provider_ref?.startsWith("cs:")) {
    try {
      const open = await stripe.checkout.sessions.retrieve(payment.provider_ref.slice(3));
      if (open.status === "open" && open.client_secret) return open.client_secret;
    } catch (err) {
      console.error(`[payments] Checkout session for payment ${payment.id} couldn't be read; starting a new one.`, err);
    }
  }
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    ui_mode: "embedded_page",
    client_reference_id: payment.id,
    metadata: { payment_id: payment.id },
    allowed_payment_method_types: ["card", "link"],
    // Stripe's button: "Book" for a live session (reserved, charged once the artist confirms), "Pay" for the rest.
    submit_type: payment.kind === "live" ? "book" : "pay",
    // A live session's time is kept for PAYMENT_HOLD_MINUTES, so its checkout closes soon after (Stripe's shortest is 30).
    ...(payment.kind === "live" ? { expires_at: Math.floor(Date.now() / 1000) + 31 * 60 } : {}),
    // The same lines as the checkout page: the price, then the fees, adding up to the total.
    line_items: [
      { quantity: 1, price_data: { currency: "usd", unit_amount: payment.price_cents, product_data: { name: await describePayment(payment) } } },
      ...(payment.total_cents - payment.tax_cents > payment.price_cents
        ? [
            {
              quantity: 1,
              price_data: {
                currency: "usd",
                unit_amount: payment.total_cents - payment.tax_cents - payment.price_cents,
                product_data: { name: payment.kind === "settle" ? "Card processing fee" : "Service and processing fees" },
              },
            },
          ]
        : []),
      // GST/HST for a learner in Canada (lib/sales-tax.ts), as its own line.
      ...(payment.tax_cents > 0
        ? [{ quantity: 1, price_data: { currency: "usd", unit_amount: payment.tax_cents, product_data: { name: payment.tax_province ? taxLabel(payment.tax_province) : "GST/HST" } } }]
        : []),
    ],
    // Everything stays with Blurbule. A live session is only held on the card (a manual capture) until the artist
    // confirms it (capturePayment).
    payment_intent_data: { metadata: { payment_id: payment.id }, ...(payment.kind === "live" ? { capture_method: "manual" as const } : {}) },
    return_url: `${origin}/checkout/${payment.id}/return?session_id={CHECKOUT_SESSION_ID}`,
  });
  await run("UPDATE payments SET provider = 'stripe', provider_ref = ? WHERE id = ? AND status = 'pending'", `cs:${session.id}`, payment.id);
  return session.client_secret;
}

/** Confirms a Stripe Checkout Session server-side (never trust the redirect alone). */
export async function confirmStripeSession(paymentId: string, sessionId: string) {
  if (!stripe) return false;
  return settleCheckout(paymentId, await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] }));
}

/**
 * A finished Stripe Checkout, from the return page or the webhook: a tutorial (or what someone owed) is paid; a live
 * session's amount is held on the card for the artist to confirm. The session's own payment_status can't tell a hold
 * from nothing (both read "unpaid"), so a live session's PaymentIntent is asked instead.
 */
export async function settleCheckout(paymentId: string, session: Stripe.Checkout.Session) {
  if (!stripe || session.client_reference_id !== paymentId) return false;
  const p = await getPayment(paymentId);
  if (!p || !session.payment_intent) return false;
  const intent = typeof session.payment_intent === "string" ? await stripe.paymentIntents.retrieve(session.payment_intent) : session.payment_intent;
  const ref = `pi:${intent.id}`;
  // Already paid or reserved another way (in another tab, say): this card payment is given back at once.
  if (["paid", "authorized", "refunded", "released"].includes(p.status) && p.provider_ref !== ref) {
    await giveBackCard(intent, p.id);
    return true;
  }
  if (p.kind === "live") {
    if (intent.status === "requires_capture") return (await authorizePayment(p.id, ref)) !== "none";
    // Charged outright (a checkout started before holds): booked straight away, as it was then.
    if (intent.status === "succeeded") {
      if (!await fulfillPayment(p.id, ref) && (await getPayment(p.id))?.provider_ref !== ref) await giveBackCard(intent, p.id);
      return true;
    }
    return false;
  }
  if (session.payment_status !== "paid" || intent.status !== "succeeded") return false;
  if (!await fulfillPayment(p.id, ref) && (await getPayment(p.id))?.provider_ref !== ref) await giveBackCard(intent, p.id);
  return true;
}

/** A card payment that came in for something already paid another way: refunded in full, or a hold let go. Once. */
async function giveBackCard(intent: Stripe.PaymentIntent, paymentId: string) {
  if (!stripe) return;
  try {
    if (intent.status === "requires_capture") await stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `give-back-${intent.id}` });
    else if (intent.status === "succeeded") await stripe.refunds.create({ payment_intent: intent.id }, { idempotencyKey: `give-back-${intent.id}` });
    console.warn(`[payments] Payment ${paymentId} was already paid another way, so card payment ${intent.id} was given back.`);
  } catch (err) {
    console.error(`[payments] Payment ${paymentId} was already paid another way; card payment ${intent.id} couldn't be given back.`, err);
  }
}

/**
 * Marks a payment paid and grants what was bought. Idempotent: safe to call twice
 * (webhook + redirect can both arrive).
 */
export async function fulfillPayment(paymentId: string, providerRef: string | null) {
  const paid = await markPaid(paymentId, providerRef, "pending");
  // A live session paid outright (a checkout started before holds, 2026-12-11): booked now, so the artist hears now.
  if (paid && paid.kind === "live") await notifyBooking("booking_new", paid.ref_id, paid.expert_id).catch((err) => console.error("[payments] Couldn't tell the artist about a booking.", err));
  return !!paid;
}

/**
 * The payment goes through: `from` "pending" when it's paid at checkout (a tutorial, or what someone owed), "authorized"
 * when a held amount is charged because the artist confirmed (capturePayment). What was bought is granted, and the payer
 * gets a receipt. Once only: the payment's status is checked and changed in one step. The payment, or null when it
 * wasn't `from`.
 */
async function markPaid(paymentId: string, providerRef: string | null, from: "pending" | "authorized") {
  // A tutorial they had already (paid for twice: two checkouts open at once), or one that went off sale while they paid
  // (the user, 2026-12-15: "Close the checkout, refund if paid"): nothing is granted or earned, and it all goes back.
  let back: string | null = null;
  const confirmed = await tx(async () => {
    const p = await getPayment(paymentId);
    if (!p || p.status !== from) return null;
    const paidAt = nowIso();
    await run("UPDATE payments SET status='paid', paid_at=?, provider_ref=COALESCE(?, provider_ref) WHERE id=?", paidAt, providerRef, p.id);
    if (p.kind === "settle") {
      if (p.settle_side === "learner") {
        // A learner paid what they owed: their charges, oldest first, as far as it goes (all of them, normally).
        let left = p.price_cents;
        for (const c of await all<{ id: string; amount_cents: number }>("SELECT id, amount_cents FROM learner_charges WHERE user_id = ? AND paid_at IS NULL ORDER BY created_at", p.user_id)) {
          if (c.amount_cents > left) break;
          left -= c.amount_cents;
          await run("UPDATE learner_charges SET paid_payment_id = ?, paid_at = ? WHERE id = ?", p.id, paidAt, c.id);
        }
        return p;
      }
      // An artist paid what they owed: it's added back in the ledger, so none of it comes off their payouts. (Older
      // deductions are marked settled too.)
      await recordPayout(p.expert_id, p.id, p.price_cents, p.provider_ref === "card-on-file" ? "Charged to your card: what you owed" : "Paid by card: what you owed is settled", paidAt);
      await run(
        "UPDATE deductions SET recovered_cents = amount_cents, recovered_at = ?, recovery_ref = ? WHERE expert_id = ? AND recovered_cents < amount_cents",
        paidAt, `settle:${p.id}`, p.expert_id,
      );
      return p;
    }
    // The artist's share is theirs once the learner's REPORT_HOURS to report a problem are up: from now for a tutorial,
    // from the end of a live session (SESSION_HOLD until then).
    let availableAt = reportWindowEnd(paidAt);
    if (p.kind === "video") {
      if (await ownsTutorial(p)) back = PAID_TWICE;
      else if (!await one(`SELECT 1 FROM looks l WHERE l.id = ? AND ${TUTORIAL_ON_SALE_SQL}`, p.ref_id)) back = OFF_SALE;
      else if (!Number((await run("INSERT OR IGNORE INTO purchases (user_id, look_id, payment_id) VALUES (?, ?, ?)", p.user_id, p.ref_id, p.id)).changes)) back = PAID_TWICE;
      if (back) return p;
    } else {
      // Booked: the artist's confirming (bookings.answerRequest) is over.
      await run("UPDATE bookings SET status='confirmed', confirming_at = NULL WHERE id=? AND status IN ('pending_payment','requested')", p.ref_id);
      availableAt = SESSION_HOLD;
    }
    await run(
      "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at) VALUES (?, ?, ?, 'earning', ?, ?, ?)",
      newId(), p.expert_id, p.id, p.expert_net_cents,
      p.kind === "video" ? "Tutorial video sale" : "Live session", availableAt,
    );
    return p;
  });
  if (!confirmed) return null;
  if (back) {
    await giveBackTutorial(confirmed, back);
    return confirmed;
  }
  if (from === "pending") await buyerNewsletter(confirmed);
  await applyArtistFeeTax(confirmed.id).catch((err) => console.error(`[payments] Couldn't work out the GST/HST on the fees of payment ${confirmed.id}.`, err));
  await mailReceipt(confirmed.id).catch((err) => console.error(`[payments] Couldn't send the receipt for payment ${confirmed.id}.`, err));
  // A tutorial's checklist (lib/learner-checks.ts): on the Notifications page too (the receipt email carries it).
  if (confirmed.kind === "video") {
    const title = (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", confirmed.ref_id))?.title;
    await notifyQuiet(confirmed.user_id, {
      title: "Check your tutorial",
      body: `Once you’ve watched ${title ? `“${title}”` : "it"}, tick its checklist within ${REPORT_HOURS} hours, so we know it had everything.`,
      path: `/payments/${confirmed.id}#check`,
    }).catch((err) => console.error("[payments] Couldn't send the tutorial's checklist notice.", err));
  }
  return confirmed;
}

/**
 * A tutorial payment that bought nothing (markPaid): the learner had it already, or it went off sale while they paid. All
 * of it goes back to their card, and they're told why, with no receipt; the artist earns nothing from it.
 */
async function giveBackTutorial(p: Payment, reason: string) {
  const title = (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title;
  try {
    await refundPayment(p.id, reason, {
      memo: reason === PAID_TWICE ? "A learner paid twice for this tutorial by mistake, so the second payment went back" : "Paid for after it went off sale, so it went back",
      fault: "nobody",
    });
  } catch (err) {
    console.error(`[payments] Couldn't refund payment ${p.id}, a tutorial that bought nothing.`, err);
  }
  await notifyPayout(
    p.user_id,
    reason === PAID_TWICE
      ? {
          title: "You paid for a tutorial twice",
          body: `You already had ${title ? `“${title}”` : "this tutorial"}, so the second payment (${formatUsd(p.total_cents)}) is going back to your card. It can take 5 to 10 working days to show.`,
          path: `/looks/${p.ref_id}`,
          ref: p.id,
        }
      : {
          title: "That tutorial is no longer for sale",
          body: `${title ? `“${title}”` : "The tutorial"} went off sale while you were paying, so the ${formatUsd(p.total_cents)} you paid is going back to your card. It can take 5 to 10 working days to show.`,
          path: `/payments/${p.id}`,
          ref: p.id,
        },
  ).catch((err) => console.error(`[payments] Couldn't tell a learner why payment ${p.id} went back.`, err));
}

/**
 * The buyer ticked the newsletter box at checkout (the user, 2026-12-15): now the payment has gone through (paid, or a
 * live session's amount held), they're subscribed. Paying needs a confirmed email, so it starts at once. Apart from the
 * payment: if it can't be saved, the purchase still stands.
 */
async function buyerNewsletter(p: Pick<Payment, "id" | "kind" | "user_id" | "newsletter">) {
  if (!p.newsletter || p.kind === "settle") return;
  try {
    const u = await one<{ email: string; confirmed: number }>(
      "SELECT email, email_verified_at IS NOT NULL AS confirmed FROM users WHERE id = ? AND password_hash != 'deleted'",
      p.user_id,
    );
    if (u) await subscribeAccount(u.email, "checkout", !!u.confirmed);
  } catch (err) {
    console.error(`[payments] Couldn't save the newsletter box for payment ${p.id}.`, err);
  }
}

/**
 * A live session's checkout went through as a hold on the card (the user, 2026-12-11: "the artist has to confirm before
 * it is penciled in"): the booking now waits for the artist, who has CONFIRM_HOURS to answer, and the time stays closed
 * to everyone else. The learner hears that the request is sent, the artist that there's one to answer. When the time was
 * no longer kept for the learner (they took longer than PAYMENT_HOLD_MINUTES to check out), the hold is let go at once:
 * "late". "held" the first time, "done" when it already was, "none" when there's no such live payment.
 */
export async function authorizePayment(paymentId: string, providerRef: string | null): Promise<"held" | "done" | "late" | "none"> {
  const now = nowIso();
  const result = await tx(async () => {
    const p = await getPayment(paymentId);
    if (!p || p.kind !== "live") return "none" as const;
    if (p.status === "authorized" || p.status === "paid") return "done" as const;
    if (p.status !== "pending") return "late" as const;
    const kept = Number(
      (await run("UPDATE bookings SET status = 'requested', requested_at = ? WHERE id = ? AND status = 'pending_payment'", now, p.ref_id)).changes,
    );
    if (!kept) return "late" as const;
    await run("UPDATE payments SET status = 'authorized', authorized_at = ?, provider_ref = COALESCE(?, provider_ref) WHERE id = ?", now, providerRef, p.id);
    return "held" as const;
  });
  if (result === "late") {
    if (providerRef) await run("UPDATE payments SET provider_ref = ? WHERE id = ? AND status IN ('pending','expired','failed')", providerRef, paymentId);
    await releasePayment(paymentId);
  }
  if (result === "held") {
    const p = (await getPayment(paymentId))!;
    await buyerNewsletter(p);
    await mailRequestSent(p.ref_id).catch((err) => console.error(`[payments] Couldn't send the request email for booking ${p.ref_id}.`, err));
    await notifyBooking("booking_requested", p.ref_id, p.expert_id);
  }
  return result;
}

/** What Stripe has a PaymentIntent as now, or null when it can't be reached either. */
async function intentState(intentId: string): Promise<Stripe.PaymentIntent.Status | null> {
  try {
    return (await stripe!.paymentIntents.retrieve(intentId)).status;
  } catch (err) {
    console.error(`[payments] Couldn't read PaymentIntent ${intentId} from Stripe.`, err);
    return null;
  }
}

/**
 * The artist confirmed: the held amount is charged (Stripe captures it) and the session is booked (markPaid). "paid"
 * when it was; "failed" when the card couldn't be charged (nothing changed); "unknown" when Stripe's answer was lost and
 * Stripe can't say what happened either, so it can be tried again. After any error, what Stripe has now decides, never
 * the error alone: a capture whose answer was lost on the way back has still happened. Once: Stripe's idempotency key
 * makes a second capture the same one.
 */
export async function capturePayment(paymentId: string): Promise<"paid" | "failed" | "unknown"> {
  const p = await getPayment(paymentId);
  if (p?.status === "paid") return "paid";
  if (!p || p.status !== "authorized") return "failed";
  if (p.provider === "stripe") {
    if (!stripe || !p.provider_ref?.startsWith("pi:")) return "failed";
    const intentId = p.provider_ref.slice(3);
    let state: Stripe.PaymentIntent.Status | null;
    try {
      state = (await stripe.paymentIntents.capture(intentId, {}, { idempotencyKey: `capture-${p.id}` })).status;
    } catch (err) {
      console.error(`[payments] The hold for payment ${p.id} couldn't be charged; asking Stripe what happened.`, err);
      state = await intentState(intentId);
    }
    if (state !== "succeeded") return state === "canceled" || state === "requires_payment_method" ? "failed" : "unknown";
    if (await markPaid(p.id, null, "authorized")) return "paid";
    // Charged, but the payment had moved on meanwhile (let go, say): the money goes straight back, and our team hears.
    if ((await getPayment(p.id))?.status === "paid") return "paid";
    await giveBackCard(await stripe.paymentIntents.retrieve(intentId), p.id);
    await mailTeamAlert(
      "A session hold was charged after it was let go",
      [`Payment ${p.id} was charged when its artist confirmed, but it had been let go meanwhile, so the charge was refunded in full. Check it in Stripe’s dashboard.`],
      `/admin/cases/${p.id}`,
      "orders",
    ).catch(() => {});
    return "failed";
  } else if (p.provider !== "test") {
    return "failed";
  }
  return (await markPaid(p.id, null, "authorized")) || (await getPayment(p.id))?.status === "paid" ? "paid" : "failed";
}

/**
 * Lets a hold go, nothing charged: the artist declined, didn't answer in time, or the learner withdrew the request (or
 * checked out too late). When Stripe doesn't confirm it, what Stripe has decides: let go already, fine; charged after
 * all (a confirm whose answer was lost), refunded in full; otherwise tried again by the timer (retryReleases). Left
 * alone, a card's issuer lets an uncharged hold go by itself within days.
 */
export async function releasePayment(paymentId: string) {
  const p = await getPayment(paymentId);
  if (!p || !["authorized", "pending", "expired"].includes(p.status)) return;
  const again = await cancelHold(p);
  await run(
    "UPDATE payments SET status = 'released', released_at = ?, release_retry_at = ? WHERE id = ? AND status IN ('authorized','pending','expired')",
    nowIso(), again ? nowIso() : null, p.id,
  );
}

/** Asks Stripe to let a hold go. True when it has to be tried again. */
async function cancelHold(p: Payment): Promise<boolean> {
  if (p.provider !== "stripe" || !stripe || !p.provider_ref?.startsWith("pi:")) return false;
  const intentId = p.provider_ref.slice(3);
  try {
    await stripe.paymentIntents.cancel(intentId, {}, { idempotencyKey: `release-${p.id}` });
    return false;
  } catch (err) {
    const state = await intentState(intentId);
    if (state === "canceled") return false;
    if (state === "succeeded") {
      await giveBackCard(await stripe.paymentIntents.retrieve(intentId), p.id);
      await mailTeamAlert(
        "A hold was charged after all, and refunded",
        [`Payment ${p.id} was to be let go, but Stripe had charged it (a confirm whose answer was lost, most likely). It was refunded in full. Check it in Stripe’s dashboard.`],
        `/admin/cases/${p.id}`,
        "orders",
      ).catch(() => {});
      return false;
    }
    console.error(`[payments] The hold for payment ${p.id} couldn't be let go at Stripe; trying again later.`, err);
    return true;
  }
}

/** Holds Stripe didn't confirm letting go, tried again: by the timer, for a week (a card's issuer lets one go by then). */
export async function retryReleases(paymentId?: string) {
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const due = await all<Payment>(
    `SELECT * FROM payments WHERE status = 'released' AND release_retry_at IS NOT NULL AND release_retry_at <= ? AND released_at > ?${paymentId ? " AND id = ?" : ""}
      ORDER BY release_retry_at LIMIT 20`,
    new Date(Date.now() - 4 * 60_000).toISOString(), week, ...(paymentId ? [paymentId] : []),
  );
  for (const p of due) {
    if (timeUp()) break;
    const again = await cancelHold(p);
    await run("UPDATE payments SET release_retry_at = ? WHERE id = ?", again ? nowIso() : null, p.id);
  }
  // Past a week: the issuer has let it go by itself.
  await run(
    `UPDATE payments SET release_retry_at = NULL WHERE status = 'released' AND release_retry_at IS NOT NULL AND released_at <= ?${paymentId ? " AND id = ?" : ""}`,
    week, ...(paymentId ? [paymentId] : []),
  );
}

export async function failPayment(paymentId: string) {
  await run("UPDATE payments SET status='failed' WHERE id=? AND status='pending'", paymentId);
}

/** Whose fault a refund was, kept with it for the Cases tab: 'blurbule' our mistake, 'nobody' a goodwill refund. */
export type RefundFault = "artist" | "learner" | "blurbule" | "nobody";

/**
 * Gives money back on a card payment through Stripe (from Blurbule's balance), or as if it did in test mode. Throws
 * when Stripe doesn't take it. `again`: an earlier try may have gone through with its answer lost (past Stripe's 24
 * hours of idempotency, too), so Stripe's refunds for the payment are looked through for it first.
 */
async function refundAtStripe(p: Payment, cents: number, key: string, again = false) {
  if (p.provider === "stripe" && p.provider_ref?.startsWith("pi:")) {
    if (!stripe) throw new Error("Stripe isn't set up here.");
    const intentId = p.provider_ref.slice(3);
    if (again) {
      const made = (await stripe.refunds.list({ payment_intent: intentId, limit: 100 })).data.find((r) => r.metadata?.key === key);
      if (made && made.status !== "failed" && made.status !== "canceled") return;
    }
    const r = await stripe.refunds.create({ payment_intent: intentId, amount: cents, metadata: { key, payment_id: p.id } }, { idempotencyKey: key });
    if (r.status === "failed" || r.status === "canceled") throw new Error(`Stripe’s refund ${r.status}${r.failure_reason ? `: ${r.failure_reason}` : ""}.`);
    return;
  }
  if (p.provider === "paypal") throw new Error("A PayPal payment from before 2026-12-12: refund it in PayPal.");
  // Test mode: a payment whose reference says so fails, so the retries can be tried (scripts and e2e tests only).
  if (p.provider === "test" && p.provider_ref === "test-refund-fails") throw new Error("The refund was declined (test payment).");
}

/** The email a learner gets once their refund has gone through (refundPayment): what it was for, and what came back. */
export type RefundMail = "learner_cancelled" | "no_show" | "missed_both";

/** Minutes between tries of a refund Stripe didn't take: each run of the timer (every 5 minutes). */
const REFUND_RETRY_MINUTES = 4;
/** After this many failed tries our team is emailed (and reminded daily after that: lib/team-reminders.ts). */
export const REFUND_ALERT_TRIES = 3;

/**
 * Refunds a learner for a live session that won't go ahead, and the artist is paid nothing for it: a cancellation by
 * either side, the artist not joining, or a move no new time was chosen for. `amountCents`: how much goes back, all of
 * what's left when it's left out. What the artist owes for it (a cancellation fee) is charged by the caller. `memo`: the
 * line the artist reads in their earnings, which never says what a learner got back. `mail`: the email the learner gets
 * once it has gone through. Once per payment.
 *
 * Written down as owed before Stripe is asked (refund_retries; the user, 2026-12-15: "Retry by itself, email the team").
 * If Stripe doesn't take it, it's tried again by the timer every 5 minutes until it does (retryRefunds), our team is
 * emailed after the 3rd failed try, and nothing says it's refunded until then: the payment, the learner's email and the
 * artist's earnings change only once it has gone through. "done" when it has, "owed" when it's waiting to be tried
 * again, "none" when there was nothing to refund.
 */
export async function refundPayment(
  paymentId: string,
  reason: string,
  opts: { amountCents?: number; memo?: string; fault?: RefundFault; mail?: RefundMail } = {},
): Promise<"done" | "owed" | "none"> {
  const p = await getPayment(paymentId);
  if (!p || p.status !== "paid") {
    await finishRetry(paymentId);
    return "none";
  }
  // Once per payment; a refund our team made before (a goodwill one) doesn't stop it, but only what's left goes back.
  if (await one("SELECT 1 FROM refunds WHERE payment_id = ? AND admin_id IS NULL", p.id)) {
    await finishRetry(p.id);
    return "none";
  }
  // What's owed, kept before anything else. One already waiting stays as it is, with its tries.
  await run(
    `INSERT INTO refund_retries (payment_id, amount_cents, reason, memo, fault, mail, attempts, last_error, next_at, created_at, done_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, NULL)
     ON CONFLICT (payment_id) DO UPDATE SET amount_cents = excluded.amount_cents, reason = excluded.reason, memo = excluded.memo,
       fault = excluded.fault, mail = excluded.mail, attempts = 0, last_error = NULL, next_at = excluded.next_at,
       created_at = excluded.created_at, done_at = NULL
     WHERE refund_retries.done_at IS NOT NULL`,
    p.id, opts.amountCents ?? null, reason, opts.memo ?? null, opts.fault ?? null, opts.mail ?? null, nowIso(), nowIso(),
  );
  const owed = (await one<{ attempts: number }>("SELECT attempts FROM refund_retries WHERE payment_id = ? AND done_at IS NULL", p.id))!;
  const left = p.total_cents - p.refunded_cents;
  const cents = Math.min(left, Math.max(0, opts.amountCents ?? left));
  const artistCents = await artistShareLeft(p);
  if (cents > 0) {
    try {
      await refundAtStripe(p, cents, `refund-${p.id}-${p.refunded_cents}-${cents}`, owed.attempts > 0);
    } catch (err) {
      await refundFailed(p, cents, reason, err);
      return "owed";
    }
  }
  // The reversal waits as long as the earning does, so a held earning and its reversal never land in different totals.
  const earning = (await one<{ at: string | null }>("SELECT MAX(available_at) AS at FROM ledger WHERE payment_id = ? AND type = 'earning'", p.id))?.at;
  const now = nowIso();
  const done = await tx(async () => {
    // Finished once: a second try running at the same time (the timer, say) finds it done and changes nothing.
    if (!Number((await run("UPDATE refund_retries SET done_at = ? WHERE payment_id = ? AND done_at IS NULL", now, p.id)).changes)) return false;
    // Added to what was refunded by then: Stripe has given this much back, whatever else happened meanwhile.
    await run(
      `UPDATE payments SET status = CASE WHEN refunded_cents + ? >= total_cents THEN 'refunded' ELSE status END, refunded_cents = refunded_cents + ?,
              refunded_at = ?, refund_reason = ? WHERE id = ?`,
      cents, cents, now, reason, p.id,
    );
    if (artistCents > 0) {
      await run(
        "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at) VALUES (?, ?, ?, 'reversal', ?, ?, ?)",
        newId(), p.expert_id, p.id, -artistCents, opts.memo ?? `Refund: ${reason}`, earning && earning > now ? earning : now,
      );
    }
    // A booking that ends with nothing to send: marked done so it never waits for a payout.
    if (await shareLeft(p.id) <= 0) await run("UPDATE payments SET transfer_ref = COALESCE(transfer_ref, 'none') WHERE id = ?", p.id);
    // Kept as a record even when nothing went back (a late cancel of a free session, say).
    if (cents > 0) {
      await run(
        "INSERT INTO refunds (id, payment_id, amount_cents, artist_cents, reason, fault, created_at, tax_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        newId(), p.id, cents, artistCents, reason, opts.fault ?? null, now, await refundTax(p, cents),
      );
    }
    return true;
  });
  if (!done) return "none";
  // Now that it's gone through, the learner hears what came back.
  if (opts.mail && p.kind === "live") {
    const send = opts.mail === "learner_cancelled" ? mailLearnerCancelled : opts.mail === "no_show" ? mailNoShowRefund : mailMissedByBoth;
    await send(p.ref_id).catch((err) => console.error(`[payments] Couldn't send the refund email for payment ${p.id}.`, err));
  }
  return cents > 0 ? "done" : "none";
}

/**
 * The GST/HST part of a refund of `cents` of a payment: the same share of its tax as of what it cost
 * (sales-tax.taxInRefund), and all that's left of the tax when the last of the payment goes back. Read inside the
 * refund's transaction, before it's recorded.
 */
async function refundTax(p: Payment, cents: number) {
  if (!(p.tax_cents > 0)) return 0;
  const back = Number((await one<{ c: number }>("SELECT COALESCE(SUM(tax_cents), 0) AS c FROM refunds WHERE payment_id = ?", p.id))!.c);
  const left = Math.max(0, p.tax_cents - back);
  const refunded = Number((await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM refunds WHERE payment_id = ?", p.id))!.c);
  return refunded + cents >= p.total_cents ? left : Math.min(left, taxInRefund(p.tax_cents, cents, p.total_cents));
}

/** A refund that's no longer needed (refunded another way meanwhile) stops being tried. */
async function finishRetry(paymentId: string) {
  await run("UPDATE refund_retries SET done_at = ? WHERE payment_id = ? AND done_at IS NULL", nowIso(), paymentId);
}

/** Stripe didn't take a refund: tried again with the next run of the timer, and our team hears after the 3rd try. */
async function refundFailed(p: Payment, cents: number, reason: string, err: unknown) {
  const why = (err instanceof Error ? err.message : String(err)).slice(0, 300);
  console.error(`[payments] Refund of payment ${p.id} failed; trying again with the next run.`, err);
  const r = await one<{ attempts: number }>(
    "UPDATE refund_retries SET attempts = attempts + 1, last_error = ?, next_at = ? WHERE payment_id = ? AND done_at IS NULL RETURNING attempts",
    why, new Date(Date.now() + REFUND_RETRY_MINUTES * 60_000).toISOString(), p.id,
  );
  if (r?.attempts !== REFUND_ALERT_TRIES) return;
  const learner = (await one<{ name: string }>("SELECT name FROM users WHERE id = ?", p.user_id))?.name ?? "a learner";
  await mailTeamAlert(
    `A refund hasn’t gone through: ${formatUsd(cents)} to ${learner}`,
    [
      `Stripe didn’t take a refund of ${formatUsd(cents)} on ${await describePayment(p)} (${reason.charAt(0).toLowerCase()}${reason.slice(1)}), ${REFUND_ALERT_TRIES} times now. The last answer: ${why}`,
      "It’s tried again every 5 minutes until Stripe takes it, and nothing tells the learner it’s refunded until then. If it keeps failing, refund it from its case file.",
    ],
    `/admin/cases/${p.id}`,
    "orders",
    { ref: p.id },
  ).catch(() => {});
}

/**
 * Refunds Stripe didn't take, tried again: every run of the timer (or only `paymentId`'s). Each goes ahead if one before
 * it fails.
 */
export async function retryRefunds(paymentId?: string) {
  const due = await all<{ payment_id: string; amount_cents: number | null; reason: string; memo: string | null; fault: RefundFault | null; mail: RefundMail | null }>(
    `SELECT payment_id, amount_cents, reason, memo, fault, mail FROM refund_retries WHERE done_at IS NULL AND next_at <= ?${paymentId ? " AND payment_id = ?" : ""}
      ORDER BY created_at LIMIT 20`,
    nowIso(), ...(paymentId ? [paymentId] : []),
  );
  for (const r of due) {
    if (timeUp()) break;
    try {
      await refundPayment(r.payment_id, r.reason, { amountCents: r.amount_cents ?? undefined, memo: r.memo ?? undefined, fault: r.fault ?? undefined, mail: r.mail ?? undefined });
    } catch (err) {
      console.error(`[payments] Trying the refund of payment ${r.payment_id} again failed.`, err);
    }
  }
}

/** Refunds owed that Stripe hasn't taken yet, for our team (team-reminders) and the case file: how many tries, and why. */
export async function refundOwed(paymentId: string) {
  return await one<{ attempts: number; last_error: string | null; created_at: string; amount_cents: number | null }>(
    "SELECT attempts, last_error, created_at, amount_cents FROM refund_retries WHERE payment_id = ? AND done_at IS NULL",
    paymentId,
  );
}

/**
 * A refund our team makes on the admin page (the user, 2026-12-12): any amount up to what's left to refund, and they
 * choose who pays it each time: `artistCents` of it comes out of the artist's share of the sale (never more than is left
 * of it), and Blurbule covers the rest. Before the artist is paid, that part of their share just isn't sent; after, it's
 * something they owe, charged to their card. `artistFault`: a full refund that was the artist's fault also costs them the
 * card fee Blurbule can't get back (the user, 2026-12-12). A tutorial can go out of the learner's library with it. The
 * learner gets an email; the artist is told only when they pay for it.
 */
export async function staffRefund(
  paymentId: string,
  input: { amountCents: number; artistCents: number; reason: string; adminId: string | null; removeAccess: boolean; artistFault?: boolean; artistNote?: string; fault?: RefundFault },
): Promise<{ ok: true; cents: number } | { error: string }> {
  let p = await getPayment(paymentId);
  if (!p || p.status !== "paid" || p.kind === "settle") return { error: "This payment can’t be refunded: it isn’t a completed sale." };
  const left = p.total_cents - p.refunded_cents;
  const cents = Math.round(input.amountCents);
  if (!(cents > 0) || cents > left) return { error: `Enter an amount from $0.01 to ${formatUsd(left)}, what’s left to refund.` };
  // Sent: the artist's share went out in a payout Wise accepted, or to what they owed. One still to go through (it
  // failed on our side, or waits on a dispute) isn't: when the artist pays part of this refund it's stopped first, so
  // that part is kept back from it rather than charged to them after (payouts.stopPayoutFor).
  let sent = p.transfer_ref === "debt" || (!!p.transfer_ref && p.transfer_ref !== "none" && !p.transfer_ref.startsWith("wise:"));
  if (p.transfer_ref?.startsWith("wise:")) {
    const po = await one<{ status: string }>("SELECT status FROM payouts WHERE id = ?", p.transfer_ref.slice(5));
    sent = !po || po.status === "sent" || po.status === "paid";
    if (!sent && input.artistCents > 0) {
      const stopped = await (await import("./payouts")).stopPayoutFor(p.id);
      if (stopped === "pending") return { error: "The artist’s payout for this sale is being sent right now. Try again in a few minutes." };
      sent = stopped === "sent";
      p = (await getPayment(p.id))!;
    }
  }
  // Before they're paid, only what's left of their share can be kept back; after, they can owe up to what they were sent.
  const most = sent ? Math.max(0, p.expert_net_cents - (await one<{ c: number }>("SELECT COALESCE(SUM(artist_cents), 0) AS c FROM refunds WHERE payment_id = ?", p.id))!.c) : await artistShareLeft(p);
  const artistCents = Math.min(Math.max(0, Math.round(input.artistCents)), cents, most);
  const reason = input.reason.trim().slice(0, 300);
  if (!reason) return { error: "Say why, for the records." };
  try {
    if (p.provider !== "test") await refundAtStripe(p, cents, `staff-refund-${p.id}-${p.refunded_cents}-${cents}`);
  } catch (err) {
    console.error(`[payments] Staff refund of payment ${p.id} failed.`, err);
    return { error: p.provider === "paypal" ? "This was paid with PayPal, before Blurbule stopped taking it: refund it in PayPal’s dashboard." : "Stripe didn’t accept the refund, so nothing changed. Try again, or refund it in Stripe’s dashboard." };
  }
  const earning = (await one<{ at: string | null }>("SELECT MAX(available_at) AS at FROM ledger WHERE payment_id = ? AND type = 'earning'", p.id))?.at;
  // In the artist's words on their Earnings page and in their notice: "the tutorial “Soft glam”".
  const sale = await paymentWords(p);
  const now = nowIso();
  const full = p.refunded_cents + cents >= p.total_cents;
  const pay = p;
  const recorded = await tx(async () => {
    const refunded = pay.refunded_cents + cents;
    // Only from what was refunded when this started: a second click finds it changed and adds nothing more (Stripe had
    // the same idempotency key, so the money went back once), so the artist isn't charged twice.
    const changed = Number(
      (await run(
        "UPDATE payments SET status = ?, refunded_cents = ?, refunded_at = ?, refund_reason = ? WHERE id = ? AND status = 'paid' AND refunded_cents = ?",
        full ? "refunded" : "paid", refunded, now, reason, pay.id, pay.refunded_cents,
      )).changes,
    );
    if (!changed) return false;
    // An automatic refund still waiting to be tried again (refundPayment) isn't any more: our team refunded it by hand.
    await run("UPDATE refund_retries SET done_at = ? WHERE payment_id = ? AND done_at IS NULL", now, pay.id);
    if (artistCents > 0) {
      await run(
        "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at) VALUES (?, ?, ?, 'reversal', ?, ?, ?)",
        newId(), p.expert_id, p.id, -artistCents,
        sent ? `A learner was refunded for ${sale} after you were paid` : `A learner was refunded for ${sale}`,
        sent || !earning || earning < now ? now : earning,
      );
    }
    if (!sent && await shareLeft(p.id) <= 0) await run("UPDATE payments SET transfer_ref = COALESCE(transfer_ref, 'none') WHERE id = ?", p.id);
    await run(
      "INSERT INTO refunds (id, payment_id, amount_cents, artist_cents, reason, admin_id, removed_access, fault, created_at, tax_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      newId(), p.id, cents, artistCents, reason, input.adminId, input.removeAccess && p.kind === "video" ? 1 : 0, input.fault ?? (input.artistFault ? "artist" : null), now,
      await refundTax(pay, cents),
    );
    if (input.removeAccess && p.kind === "video") await run("DELETE FROM purchases WHERE payment_id = ?", p.id);
    return true;
  });
  if (!recorded) return { error: "This payment changed while you were refunding it, so nothing more was recorded. Refresh the page to see where it stands." };
  // Their fault, and everything went back: the card fee on the sale is theirs to pay too.
  const fee = input.artistFault && full ? processingFee(p.total_cents) : 0;
  if (fee > 0) await chargeArtist(p.expert_id, { key: `refund-fee:${p.id}`, cents: fee, memo: `Card fee: a learner was refunded for ${sale}, and it was your fault`, paymentId: p.id });
  else if (sent && artistCents > 0) await collectArtistDebt(p.expert_id).catch((err) => console.error(`[payments] Charging artist ${p.expert_id}'s card failed.`, err));
  await mailRefund(p.id, cents).catch((err) => console.error(`[payments] Couldn't send the refund email for payment ${p.id}.`, err));
  if (artistCents > 0 || fee > 0) {
    await notifyPayout(p.expert_id, {
      title: sent ? `You owe ${formatUsd(artistCents + fee)} for a refund` : `${formatUsd(artistCents)} of a sale won’t be paid: a refund`,
      body: sent
        ? `A learner was refunded for ${sale} after you were paid, so ${formatUsd(artistCents + fee)} is charged to your card (or comes off your next payouts).`
        : `A learner was refunded for ${sale}, so ${formatUsd(artistCents)} of your share isn’t sent${fee ? `, and the ${formatUsd(fee)} card fee is charged to your card` : ""}.${input.artistNote ? ` ${input.artistNote}` : ""}`,
      path: "/studio/earnings",
      ref: p.id,
    }).catch((err) => console.error(`[payments] Couldn't tell artist ${p.expert_id} about a refund.`, err));
  }
  return { ok: true, cents };
}

/**
 * An artist's totals for their Earnings page: shares still to be sent (in their 72 hours, on hold, or waiting for their
 * account details), what Wise has sent them, what they owe, and everything earned (net of refunds).
 */
export async function expertBalance(expertId: string) {
  // Sent: what Wise accepted. A payout that didn't go through is the artist's again (payouts.undo), so it isn't counted.
  const sent = (await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM payouts WHERE expert_id = ? AND status IN ('sent','paid')", expertId))!.c;
  // On its way: claimed for a payout that Wise hasn't accepted yet (being sent, or tried again after a fault on our side).
  const sending = (await one<{ c: number }>(
    "SELECT COALESCE(SUM(amount_cents), 0) AS c FROM payouts WHERE expert_id = ? AND (status = 'sending' OR (status = 'failed' AND settled_at IS NULL))",
    expertId,
  ))!.c;
  const earned = (await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM ledger WHERE expert_id = ? AND type IN ('earning','reversal')", expertId))!.c;
  // Older deductions were written as reversals; they were never earnings taken back, so they're left out of what was earned.
  const deducted = (await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM deductions WHERE expert_id = ?", expertId))!.c;
  const other = await otherBalance(expertId);
  return { waiting: await unsentShares(expertId), sending, sent, owed: Math.max(0, -other), credit: Math.max(0, other), lifetime: earned + deducted };
}
