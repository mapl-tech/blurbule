import "server-only";
import Stripe from "stripe";
import { afterCommit, all, one, run, tx, newId, nowIso } from "./db";
import { DISPUTE_FEE_CENTS, FEE_RATES, MIN_CARD_CHARGE_CENTS, PROCESSOR, formatUsd, itemised, paidRates, processingFee, splitFeesWithTax, tutorialRates, withCardFee } from "./money";
import { notifyBooking, notifyPayout, notifyQuiet } from "./notifications";
import { mailLearnerCancelled, mailMissedByBoth, mailNoShowRefund, mailReceipt, mailRefund, mailRequestSent, mailTeamAlert } from "./mails";
import { REPORT_HOURS } from "./booking-rules";
import { subscribeAccount } from "./newsletter";
import { timeUp } from "./job-runs";
import { claimReminder, forgetUnsent } from "./reminders";
import { keepArtistTaxNumber, sellerTax } from "./tax";
import { artistCardCharge, artistChargeTax, artistFeeTax, artistTaxInRefund, chargesGstHst, chargesProvincialTax, learnerTax, ptaxInRefund, taxInKept, taxInRefund, taxLabel, type TaxPlace } from "./sales-tax";
import { LISTED } from "./card-sql";
import { coversSpotsAndChecks } from "./legal";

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
  /**
   * "settle": someone paying what they owe Blurbule (settle_side says who); "spots": an artist's saved card charged for
   * their extra looks (lib/look-spots.ts); "check": for our team's check of one of their tutorials (lib/look-checks.ts);
   * "room": room for more looks paid for in the iPhone app through Apple (lib/app-spots.ts, since 2026-12-30). In all
   * four they're user_id and expert_id.
   */
  kind: "video" | "live" | "settle" | "spots" | "check" | "room";
  ref_id: string;
  price_cents: number;
  user_fee_cents: number;
  expert_fee_cents: number;
  total_cents: number;
  expert_net_cents: number;
  platform_cents: number;
  /** "authorized": a live session's amount is held on the card while the artist decides; "released": that hold was let go. */
  status: "pending" | "authorized" | "paid" | "released" | "refunded" | "failed" | "expired";
  /** "paypal" only on payments from before 2026-12-12; "apple": a tutorial bought in the iPhone app (lib/app-tutorials.ts). */
  provider: "test" | "stripe" | "paypal" | "apple";
  /** cs: a Stripe Checkout Session, pi: its PaymentIntent; Apple's transaction ID for "apple". */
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
  /** A registered artist's own GST/HST, added on top of their price (option B): shown on the receipt, passed to them, theirs to remit. */
  tax_artist_cents: number;
  /**
   * The provincial part of tax_cents (QST, PST or RST: sales-tax.PROVINCIAL_TAX), owed to the province rather than the
   * CRA; what it's on, its name and its rate in millionths (9.975% is 99750).
   */
  ptax_cents: number;
  ptax_base_cents: number;
  ptax_name: string | null;
  ptax_rate_ppm: number | null;
  /** GST/HST on Blurbule's fees to the artist (they live in Canada), taken off their share; null until worked out. */
  expert_tax_cents: number | null;
  expert_tax_province: string | null;
  /**
   * Bought in the iPhone app (provider "apple", db/37): Apple's transaction, the environment it was made in (only
   * "Production" is real money), Apple's commission, the storefront and what the buyer paid in their own currency
   * (thousandths), and when Apple paid Blurbule for it (the artist's share waits until then).
   */
  apple_transaction_id: string | null;
  apple_environment: string | null;
  apple_cents: number;
  apple_storefront: string | null;
  apple_currency: string | null;
  apple_price_milli: number | null;
  apple_paid_at: string | null;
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
 * The learner's own Stripe customer, made the first time Stripe's form opens for them: its checkout lists the cards they
 * saved and offers to save the one they pay with (lib/learner-cards.ts). It's kept apart from the customer of an
 * artist's card (expert_profiles.stripe_customer_id), whose card is for what they owe as an artist. Its email follows
 * the account's, so Stripe's receipts go where they expect. Null without Stripe.
 */
export async function learnerCustomer(userId: string): Promise<string | null> {
  if (!stripe) return null;
  const u = await one<{ email: string; stripe_customer_id: string | null; learner_since: string | null }>(
    "SELECT email, stripe_customer_id, learner_since FROM users WHERE id = ?",
    userId,
  );
  if (!u) return null;
  if (u.stripe_customer_id) {
    // Deleted at Stripe, or unknown to this Stripe account (its keys changed): a new one is made.
    const have = await stripe.customers.retrieve(u.stripe_customer_id).catch((err: { code?: string }) => {
      if (err.code === "resource_missing") return null;
      throw err;
    });
    if (have && !have.deleted) {
      if (have.email !== u.email) await stripe.customers.update(have.id, { email: u.email });
      return have.id;
    }
  }
  // Made once however many forms open at the same moment (the same key gives the same customer); a new key after one
  // was deleted, or when they learn again after deleting their learner profile.
  const made = await stripe.customers.create(
    { email: u.email, metadata: { user_id: userId, side: "learner" } },
    { idempotencyKey: `learner-customer-${userId}-${u.stripe_customer_id ?? `first-${u.learner_since ?? ""}`}` },
  );
  await run("UPDATE users SET stripe_customer_id = ? WHERE id = ?", made.id, userId);
  return made.id;
}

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

/**
 * How much of the artist's share of a payment hasn't been taken back by a refund yet (refunds.artist_cents): their share,
 * with a registered artist's own GST/HST on top of their price, which is theirs too (option B).
 */
export async function artistShareLeft(p: Pick<Payment, "id" | "expert_net_cents" | "tax_artist_cents">) {
  const taken = (await one<{ c: number }>("SELECT COALESCE(SUM(artist_cents), 0) AS c FROM refunds WHERE payment_id = ?", p.id))!.c;
  return Math.max(0, Math.min(p.expert_net_cents + p.tax_artist_cents - taken, await shareLeft(p.id)));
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
 * Money of an artist's that Blurbule still has as they leave (a credit: otherBalance above zero, such as a card payment
 * that crossed with a payout): refunded to the card they paid Blurbule with, newest card payment first (the user,
 * 2026-12-18: "Refund it to their card" -> "yes"; logic audit, 2026-12-18, #3). It leaves their ledger first, so it's
 * never sent twice; a refund Stripe can't make at once is tried again, and our team is emailed if it keeps failing
 * (refundPayment). What no card payment of theirs can take back is left for our team to send, and they're emailed.
 * They hear how much is coming back. Returns what was refunded, and what's left for our team.
 */
export async function refundArtistCredit(expertId: string): Promise<{ refunded: number; left: number }> {
  let credit = Math.max(0, await otherBalance(expertId));
  if (credit <= 0) return { refunded: 0, left: 0 };
  const paid = await all<{ id: string; left: number; last4: string | null }>(
    `SELECT p.id, p.total_cents - p.refunded_cents AS left, e.card_last4 AS last4 FROM payments p LEFT JOIN expert_profiles e ON e.user_id = p.user_id
      WHERE p.user_id = ? AND p.kind IN ('settle','spots','check') AND COALESCE(p.settle_side, 'artist') = 'artist' AND p.status = 'paid'
        AND p.total_cents > p.refunded_cents AND (p.provider_ref LIKE 'pi:%' OR p.provider_ref = 'test-card')
      ORDER BY p.paid_at DESC, p.id DESC`,
    expertId,
  );
  let refunded = 0;
  for (const p of paid) {
    if (credit <= 0) break;
    const cents = Math.min(credit, Number(p.left));
    const memo = "Refunded to your card: money of yours Blurbule had when you left";
    await recordPayout(expertId, p.id, -cents, memo);
    await refundPayment(p.id, "Money of yours Blurbule still had when you left", { amountCents: cents, memo, fault: "nobody" });
    credit -= cents;
    refunded += cents;
  }
  if (refunded > 0) {
    await notifyPayout(expertId, {
      title: `${formatUsd(refunded)} is going back to your card`,
      body: `Blurbule still had ${formatUsd(refunded)} of yours when you left, so it’s going back to the card you paid us with. It can take 5 to 10 working days to show.`,
      path: "/payments",
    }).catch((err) => console.error(`[payments] Couldn't tell artist ${expertId} about their credit going back.`, err));
  }
  if (credit > 0) {
    await mailTeamAlert(
      "An artist left with money of theirs we couldn’t refund to a card",
      [`An artist deleted their artist profile while Blurbule still had ${formatUsd(credit)} of theirs${refunded ? `, after ${formatUsd(refunded)} went back to their card` : ""}. No card payment of theirs could take the rest back, so it needs sending to them another way. It stays in their ledger until then.`],
      `/admin/people/${expertId}`,
      "orders",
    ).catch((err) => console.error(`[payments] Couldn't tell our team about artist ${expertId}'s credit.`, err));
  }
  return { refunded, left: credit };
}

/**
 * An artist's earnings too small for Wise to send, which they gave up to delete their artist profile (the user,
 * 2026-12-18: "Let them give it up with a tick, so they can delete their profile" -> "yes or they cant delete until
 * settled"): each share is marked given up, and its money leaves their ledger, so nothing waits to be sent. Only when
 * they come to `upTo` or less, the amount they agreed to. Returns what was given up.
 */
export async function giveUpShares(expertId: string, upTo: number): Promise<number> {
  return tx(async () => {
    const shares = await all<{ id: string; c: number }>(
      `SELECT l.payment_id AS id, SUM(l.amount_cents) AS c FROM ledger l JOIN payments p ON p.id = l.payment_id
        WHERE l.expert_id = ? AND l.type IN ('earning','reversal') AND p.transfer_ref IS NULL GROUP BY l.payment_id`,
      expertId,
    );
    const total = shares.reduce((s, x) => s + Math.max(0, Number(x.c)), 0);
    if (total <= 0 || total > upTo) return 0;
    for (const s of shares) {
      if (!Number((await run("UPDATE payments SET transfer_ref = 'given-up' WHERE id = ? AND transfer_ref IS NULL", s.id)).changes)) continue;
      if (Number(s.c) > 0) await recordPayout(expertId, s.id, -Number(s.c), "Given up as you left: less than Wise’s fee to send");
    }
    return total;
  });
}

/**
 * What an artist's debt is made of, newest first, for our team chasing it (admin: Money owed): the charges, and pay
 * taken back after it was sent, that it isn't paid off from yet (whatever they pay goes to the oldest first). Each with
 * what's left of it; the last is the oldest still owed.
 */
export async function artistDebtItems(expertId: string): Promise<{ memo: string; cents: number; at: string; key: string | null }[]> {
  let left = await artistDebt(expertId);
  if (left <= 0) return [];
  const rows = await all<{ memo: string; amount_cents: number; created_at: string; charge_key: string | null }>(
    `SELECT l.memo, l.amount_cents, l.created_at, l.charge_key FROM ledger l LEFT JOIN payments p ON p.id = l.payment_id
      WHERE l.expert_id = ? AND l.amount_cents < 0
        AND (l.type = 'charge' OR (l.type = 'reversal' AND p.transfer_ref IS NOT NULL AND p.transfer_ref != 'none'))
      ORDER BY l.created_at DESC, l.seq DESC`,
    expertId,
  );
  const items: { memo: string; cents: number; at: string; key: string | null }[] = [];
  for (const r of rows) {
    if (left <= 0) break;
    const cents = Math.min(-r.amount_cents, left);
    items.push({ memo: r.memo, cents, at: r.created_at, key: r.charge_key });
    left -= cents;
  }
  return items;
}

/** Whether any of a charge's ledger lines (`keys`: the fee and its GST/HST, feeKeys) is still part of what the artist owes. */
export async function chargeStillOwed(expertId: string, keys: string[]) {
  return (await artistDebtItems(expertId)).some((i) => i.key !== null && keys.includes(i.key));
}

/**
 * What paying `owedCents` by card costs, with Stripe's fee added on top so Blurbule receives all of it (the user, 2026-12-12),
 * and never less than the least a card can be charged (MIN_CARD_CHARGE_CENTS, 50¢): what's added to reach it is shown with
 * the card fee.
 */
export const settleTotal = (owedCents: number) => Math.max(MIN_CARD_CHARGE_CENTS, withCardFee(owedCents));

/**
 * What paying `owedCents` by card costs an artist (`side` "artist") or a learner: the card fee on top (settleTotal), and
 * for an artist who lives in Canada GST/HST on that card fee (the user, 2026-12-19: card fees taxed "where applicable";
 * what they owe already has the GST/HST on each fee in it: chargeArtistFee). Learners' debts aren't taxed.
 */
export async function settleCharge(userId: string, owedCents: number, side: "artist" | "learner" = "artist") {
  if (side === "learner") return { cardFee: settleTotal(owedCents) - owedCents, tax: null, total: settleTotal(owedCents) };
  const c = artistCardCharge(await sellerTax(userId), owedCents, { feeOnly: true, min: MIN_CARD_CHARGE_CENTS });
  return { cardFee: c.cardFee, tax: c.tax, total: c.total };
}

/**
 * A new payment's id, whose first 8 characters (its order number, lib/order-number.ts) no other payment has (the user,
 * 2026-12-15: order numbers "each needs to be unique!"). The database refuses a second one too (db/14: payments_order_number).
 */
export async function newPaymentId(): Promise<string> {
  for (;;) {
    const id = newId();
    if (!(await one("SELECT 1 FROM payments WHERE lower(substr(id, 1, 8)) = ? AND id ~ '^[0-9a-f]{8}-'", id.slice(0, 8).toLowerCase()))) return id;
  }
}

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
  /** taxProvince: on a GST/HST line (chargeArtistFee), the province whose rate it is, for the tax reports. */
  c: { key: string; cents: number; memo: string; paymentId?: string | null; taxProvince?: string | null },
  /** collect: false when the caller charges the card itself, to tell them how it went (disputes.ts). */
  opts: { collect?: boolean } = {},
) {
  if (c.cents <= 0) return false;
  const added = Number(
    (await run(
      `INSERT OR IGNORE INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at, charge_key, tax_province)
       VALUES (?, ?, ?, 'charge', ?, ?, ?, ?, ?)`,
      newId(), expertId, c.paymentId ?? null, -c.cents, c.memo, nowIso(), c.key, c.taxProvince ?? null,
    )).changes,
  ) > 0;
  // Charged once whatever called this has committed (afterCommit), and waited for: a serverless function can stop as soon
  // as it has answered, so nothing here is left running in the background.
  if (added && opts.collect !== false) {
    await afterCommit(() => collectArtistDebt(expertId).catch((err) => console.error(`[payments] Charging artist ${expertId}'s card failed.`, err)));
  }
  return added;
}

/** What each fee chargeArtistFee charges is called on its GST/HST line. */
const FEE_NAMES = { cancellation: "cancellation fee", "no-show": "no-show fee", card: "card processing fee", dispute: "card and bank fees", spots: "look spot fee" } as const;

/**
 * A fee an artist owes, with GST/HST on it for an artist who lives in Canada (sales-tax.artistChargeTax): a session they
 * cancelled or didn't join (lib/bookings.ts; the user, 2026-12-15: "GST/HST on artists' cancel fees"), and the card fee
 * of a refund that was their fault or what a bank dispute that was their fault cost (lib/disputes.ts; the user,
 * 2026-12-15: "yes", taxed the same way). The tax is a line of its own, added first and without charging the card, so
 * their card is charged once for the fee and its tax together. Once per `key`, like the fee. Pay of theirs taken back
 * is never taxed: it isn't a fee. collect: false when the caller charges the card itself (disputes.ts).
 */
export async function chargeArtistFee(
  expertId: string,
  c: { key: string; cents: number; memo: string; paymentId?: string | null; fee: keyof typeof FEE_NAMES },
  opts: { collect?: boolean } = {},
) {
  if (c.cents <= 0) return false;
  const t = artistChargeTax(await sellerTax(expertId), c.cents);
  if (t) {
    await chargeArtist(
      expertId,
      { key: `gst-charge:${c.key}`, cents: t.cents, memo: `${taxLabel(t.province)} on the ${FEE_NAMES[c.fee]}`, paymentId: c.paymentId, taxProvince: t.province },
      { collect: false },
    );
  }
  return chargeArtist(expertId, { key: c.key, cents: c.cents, memo: c.memo, paymentId: c.paymentId }, opts);
}

/** The GST/HST chargeArtistFee adds to a fee of `cents` for this artist, in cents: none unless they live in Canada. */
export async function feeTax(expertId: string, cents: number) {
  return cents > 0 ? (artistChargeTax(await sellerTax(expertId), cents)?.cents ?? 0) : 0;
}

/** The ledger keys of a session's fee and the GST/HST on it (chargeArtistFee), for adding up what an artist owes for it. */
export const feeKeys = (key: string) => [key, `gst-charge:${key}`];

/** The card an artist saved for what they owe, if any. */
export async function artistCard(expertId: string) {
  const c = await one<{ stripe_customer_id: string | null; card_pm_id: string | null; card_brand: string | null; card_last4: string | null; card_exp: string | null; card_saved_at: string | null; debit_consent_version: string | null }>(
    "SELECT stripe_customer_id, card_pm_id, card_brand, card_last4, card_exp, card_saved_at, debit_consent_version FROM expert_profiles WHERE user_id = ?",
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

/**
 * Whether the artist's card on file may be charged for look spots and team checks: not one saved in the iPhone app under
 * its shorter agreement until they agree to the website's (lib/legal.ts coversSpotsAndChecks; the user approved the card
 * agreement proposal, 2026-12-29). True with no card: there's nothing to agree to.
 */
export async function cardCoversSpots(expertId: string) {
  const c = await artistCard(expertId);
  return !c || coversSpotsAndChecks(c.debit_consent_version);
}

/** Whether what the artist owes has a renewal of their look spots in it, still unpaid (lib/look-spots.ts renewalUnpaid). */
export async function owesForSpots(expertId: string) {
  const rows = await all<{ charge_key: string }>(
    "SELECT charge_key FROM look_spots WHERE expert_id = ? AND status IN ('owed', 'lapsed') AND charge_key LIKE 'spots:%'",
    expertId,
  );
  for (const r of rows) if (await chargeStillOwed(expertId, feeKeys(r.charge_key))) return true;
  return false;
}

/**
 * How long a charge to an artist's saved card is left to finish by itself: after that, the scheduled jobs ask Stripe
 * what happened to it (settleCardCharges). The request that made it has long stopped by then.
 */
const CARD_CHARGE_MINUTES = 10;

/**
 * A charge to the artist's saved card for what they owe is going through now (chargeArtistCard), or its outcome isn't
 * known yet: nothing else takes the debt meanwhile, however long Stripe takes to say (settleCardCharges decides it). A
 * charge whose answer was lost used to count as going through for 10 minutes only, so the same debt then came off a
 * payout too (logic audit 2026-12-18, #2).
 */
export async function cardChargeGoing(expertId: string) {
  return !!await one(
    "SELECT 1 FROM payments WHERE kind = 'settle' AND user_id = ? AND status = 'pending' AND settle_side = 'artist' AND provider_ref = 'card-on-file'",
    expertId,
  );
}

/** Test cards that save but can't be charged (like Stripe's 4000 0000 0000 0341). */
const TEST_DECLINES = ["0341", "0002"];

/**
 * Whether a Stripe error says for certain that nothing was charged: the card was declined, or Stripe refused the request
 * as it was (or before looking at it: our key, too many requests). Anything else (no answer in time, a dropped
 * connection, Stripe's own fault, another request with the same key still going) can't say, so it isn't a decline.
 */
function surelyNotCharged(err: unknown) {
  const e = err as { type?: string; statusCode?: number } | null;
  if (e?.statusCode === 409) return false;
  return ["StripeCardError", "StripeInvalidRequestError", "StripeAuthenticationError", "StripePermissionError", "StripeRateLimitError"].includes(e?.type ?? "");
}

/**
 * Charges an artist's saved card at once, while they're away (Stripe's off-session payment), or as the test card form
 * would: Stripe's reference for the payment ("pi:…", or "test-card"), or why it was declined. `key` keeps a retry from
 * charging twice. `unknown`: Stripe's answer was lost, so it may or may not have charged the card. The payment is left
 * pending, and the scheduled jobs ask Stripe what happened (settleCardCharges): a lost answer is never taken for a
 * decline, which charged artists twice (logic audit 2026-12-18, #2).
 */
async function payWithSavedCard(
  card: { stripe_customer_id: string | null; card_pm_id: string | null; card_last4: string | null },
  c: { amount: number; description: string; paymentId: string; key: string },
): Promise<{ ref: string } | { declined: string } | { unknown: true }> {
  if (stripe && card.stripe_customer_id && !card.card_pm_id!.startsWith("test_")) {
    try {
      const pi = await stripe.paymentIntents.create(
        {
          amount: c.amount,
          currency: "usd",
          customer: card.stripe_customer_id,
          payment_method: card.card_pm_id!,
          off_session: true,
          confirm: true,
          description: c.description,
          metadata: { payment_id: c.paymentId },
        },
        { idempotencyKey: c.key },
      );
      if (pi.status === "succeeded") return { ref: `pi:${pi.id}` };
      // Still being processed (some cards and banks take a moment): it isn't a decline yet.
      if (pi.status === "processing") return { unknown: true };
      return { declined: "The card needs the cardholder to approve the payment." };
    } catch (err) {
      console.error(`[payments] Couldn't charge a saved card for payment ${c.paymentId}.`, err);
      if (!surelyNotCharged(err)) return { unknown: true };
      return { declined: (err as Stripe.errors.StripeError)?.message || "The card was declined." };
    }
  }
  if (TEST_DECLINES.includes(card.card_last4!)) return { declined: "The card was declined (test card)." };
  return { ref: "test-card" };
}

/**
 * How charging an artist's card for look spots went (chargeSpotsCard). total has the GST/HST and the card fee.
 * "unknown": Stripe's answer was lost; the payment stays pending until the scheduled jobs find out (settleCardCharges),
 * which then finish what it was for. "no-agreement": a card saved in the iPhone app, not charged for look spots or a
 * check until they agree to the website's card agreement (2026-12-29); nothing was charged or recorded.
 */
export type SpotsCharge =
  | { kind: "paid"; paymentId: string; total: number; last4: string }
  | { kind: "declined"; paymentId: string; total: number; last4: string; why: string }
  | { kind: "unknown"; paymentId: string; total: number; last4: string }
  | { kind: "no-agreement"; last4: string }
  | { kind: "no-card" };

/**
 * Charges an artist's saved card for look spots (lib/look-spots.ts): their extra looks' price and the card fee, with
 * GST/HST on both for an artist who lives in Canada, each shown apart (the user, 2026-12-12: the card fee itemised;
 * 2026-12-19: the card fee taxed). `total` is what the quote showed them (sales-tax.artistCardCharge). A
 * 'spots' payment of its own, apart from anything they owe, so a declined card leaves nothing owed. `refId` is the
 * look_spots row it pays for. With `kind: "check"`, the same for our team's check of tutorials (lib/look-checks.ts),
 * `refId` their batch (one check's id when it's alone).
 */
export async function chargeSpotsCard(
  expertId: string,
  c: { refId: string; cents: number; tax: { cents: number; province: string; rate: number } | null; total: number; description: string; kind?: "spots" | "check" },
): Promise<SpotsCharge> {
  const kind = c.kind ?? "spots";
  const card = await usableCard(expertId);
  if (!card) return { kind: "no-card" };
  // A card saved in the iPhone app, under its shorter agreement, isn't charged for look spots or a team check until they
  // agree to the website's (lib/legal.ts coversSpotsAndChecks; the user approved the card agreement proposal, 2026-12-29).
  if (!coversSpotsAndChecks(card.debit_consent_version)) return { kind: "no-agreement", last4: card.card_last4! };
  const taxCents = c.tax?.cents ?? 0;
  const before = c.cents + taxCents;
  const total = Math.max(c.total, withCardFee(before));
  const id = await newPaymentId();
  await run(
    `INSERT INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents, total_cents,
       expert_net_cents, platform_cents, status, provider, provider_ref, tax_cents, tax_base_cents, tax_province, tax_rate_bp)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, 'pending', ?, 'card-on-file', ?, ?, ?, ?)`,
    id, expertId, expertId, kind, c.refId, c.cents, total - before, total, total - taxCents, PAYMENT_PROVIDER,
    taxCents, taxCents ? total - taxCents : 0, c.tax?.province ?? null, c.tax ? Math.round(c.tax.rate * 10_000) : null,
  );
  const paid = await payWithSavedCard(card, { amount: total, description: c.description, paymentId: id, key: `${kind === "check" ? "look-check" : "look-spots"}-${id}` });
  if ("unknown" in paid) return { kind: "unknown", paymentId: id, total, last4: card.card_last4! };
  if ("declined" in paid) {
    await run("UPDATE payments SET status = 'failed', provider_ref = 'card-on-file-declined' WHERE id = ? AND status = 'pending'", id);
    return { kind: "declined", paymentId: id, total, last4: card.card_last4!, why: paid.declined };
  }
  await run("UPDATE payments SET status = 'paid', paid_at = ?, provider_ref = ? WHERE id = ? AND status = 'pending'", nowIso(), paid.ref, id);
  return { kind: "paid", paymentId: id, total, last4: card.card_last4! };
}

/** How charging an artist's card for what they owe went (chargeArtistCard). Amounts in cents; total has the card fee. */
export type CardCharge =
  | { kind: "charged"; owed: number; total: number; last4: string }
  | { kind: "declined"; owed: number; total: number; last4: string; why: string }
  | { kind: "no-card"; owed: number }
  | { kind: "no-agreement"; owed: number; last4: string }
  | { kind: "busy"; owed: number }
  | { kind: "small"; owed: number }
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
 * words (disputes.ts). asked: the artist chose to pay now (actions/studio.ts payOwedNow), so a debt too small for a card
 * charge is rounded up to the least a card can be charged (settleTotal, 50¢); unasked, it isn't charged (`small`) and
 * comes off their next payouts, rather than reading as a declined card.
 */
export async function chargeArtistCard(expertId: string, opts: { quiet?: boolean; asked?: boolean } = {}): Promise<CardCharge> {
  // After whatever called it has finished its own transaction (a charge is added inside one, say).
  await null;
  // An expired card isn't tried: what they owe comes off their next payouts, and they're asked for a new card.
  const card = await usableCard(expertId);
  if (!card) {
    const owed = await artistDebt(expertId);
    return owed > 0 ? { kind: "no-card", owed } : { kind: "none" };
  }
  // A renewal of their look spots in what they owe isn't charged to a card saved in the iPhone app under its shorter
  // agreement until they agree to the website's (the user approved the card agreement proposal, 2026-12-29): it waits
  // for that, or comes off their payouts, as a declined card's would.
  if (!coversSpotsAndChecks(card.debit_consent_version) && (await owesForSpots(expertId))) {
    const owed = await artistDebt(expertId);
    if (owed > 0) return { kind: "no-agreement", owed, last4: card.card_last4! };
  }
  let busy = 0;
  let small = 0;
  const claimed = await tx(async () => {
    const owed = await artistDebt(expertId);
    if (owed <= 0) return null;
    if (!opts.asked && withCardFee(owed) < MIN_CARD_CHARGE_CENTS) {
      small = owed;
      return null;
    }
    // One at a time: another charge still going through covers it.
    if (await cardChargeGoing(expertId)) {
      busy = owed;
      return null;
    }
    const id = await newPaymentId();
    const { cardFee, tax, total } = await settleCharge(expertId, owed);
    await run(
      `INSERT INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents,
         total_cents, expert_net_cents, platform_cents, status, provider, provider_ref, settle_side, tax_cents, tax_base_cents, tax_province, tax_rate_bp)
       VALUES (?, ?, ?, 'settle', ?, ?, ?, 0, ?, 0, ?, 'pending', ?, 'card-on-file', 'artist', ?, ?, ?, ?)`,
      id, expertId, expertId, expertId, owed, cardFee, total, total - (tax?.cents ?? 0), PAYMENT_PROVIDER,
      tax?.cents ?? 0, tax ? cardFee : 0, tax?.province ?? null, tax ? Math.round(tax.rate * 10_000) : null,
    );
    return { id, owed, total };
  });
  if (!claimed) return busy > 0 ? { kind: "busy", owed: busy } : small > 0 ? { kind: "small", owed: small } : { kind: "none" };
  const paid = await payWithSavedCard(card, { amount: claimed.total, description: "What you owe Blurbule", paymentId: claimed.id, key: `artist-debt-${claimed.id}` });
  // Stripe's answer was lost: still going through as far as anyone knows (cardChargeGoing), until the scheduled jobs
  // find out what happened (settleCardCharges). Nothing is said to the artist yet.
  if ("unknown" in paid) return { kind: "busy", owed: claimed.owed };
  const ref = "ref" in paid ? paid.ref : null;
  const declined = "declined" in paid ? paid.declined : "";
  if (!ref) {
    await run("UPDATE payments SET status = 'failed', provider_ref = 'card-on-file-declined' WHERE id = ? AND status = 'pending'", claimed.id);
    if (!opts.quiet) await tellDebtDeclined(expertId, claimed.total, claimed.owed, declined);
    return { kind: "declined", owed: claimed.owed, total: claimed.total, last4: card.card_last4!, why: declined };
  }
  await markPaid(claimed.id, ref, "pending");
  return { kind: "charged", owed: claimed.owed, total: claimed.total, last4: card.card_last4! };
}

/** The artist hears their card was declined for what they owe, which comes off their next payouts instead. */
async function tellDebtDeclined(expertId: string, total: number, owed: number, why: string) {
  await notifyPayout(expertId, {
    title: `We couldn’t charge your card ${formatUsd(total)}`,
    body: `${(why || "The card was declined.").replace(/\.?$/, ".")} What you owe (${formatUsd(owed)}) will come off your next payouts instead. You can update your card on the Payouts page.`,
    path: "/studio/payouts",
  });
}

/**
 * The PaymentIntent Stripe made for a charge to a saved card (payment `p`), found by the payment id it carries, among
 * those made from just before the payment began to well after its request had to end: null when Stripe has none (the
 * request never reached it), undefined when Stripe couldn't be asked. Stripe's list is read from its records as they
 * are, unlike its search, which can lag behind.
 */
async function cardIntentOf(p: Payment): Promise<Stripe.PaymentIntent | null | undefined> {
  if (!stripe) return null;
  const began = Math.floor(Date.parse(p.created_at) / 1000);
  try {
    let seen = 0;
    for await (const pi of stripe.paymentIntents.list({ created: { gte: began - 5 * 60, lte: began + 2 * CARD_CHARGE_MINUTES * 60 }, limit: 100 })) {
      if (pi.metadata?.payment_id === p.id) return pi;
      if (++seen >= 2000) return undefined;
    }
    return null;
  } catch (err) {
    console.error(`[payments] Couldn't look up card payment ${p.id} at Stripe; trying again later.`, err);
    return undefined;
  }
}

/**
 * Charges to artists' saved cards (what they owe, look spots, our team's check) still pending CARD_CHARGE_MINUTES after
 * they began: Stripe's answer was lost (payWithSavedCard's "unknown"), or the request stopped half way. What Stripe has
 * decides, never the lost answer (logic audit 2026-12-18, #2; the user, 2026-12-15: "fix all the issues with obvious
 * solutions"): charged, it's paid and what it paid for goes through, receipt and all; declined, it failed as a decline
 * would have; never made, nothing was charged, so what it was for is tried again or let go. Run by the scheduled jobs.
 */
export async function settleCardCharges() {
  const stale = await all<Payment>(
    "SELECT * FROM payments WHERE provider_ref = 'card-on-file' AND status = 'pending' AND created_at < ? ORDER BY created_at LIMIT 20",
    new Date(Date.now() - CARD_CHARGE_MINUTES * 60_000).toISOString(),
  );
  for (const p of stale) {
    if (timeUp()) break;
    // A test card (or no Stripe here) is charged at once: one left pending was never charged.
    const found = p.provider === "stripe" ? await cardIntentOf(p) : null;
    // Stripe can't be asked now, or the card's bank is still deciding: asked again with the next run.
    if (found === undefined || found?.status === "processing") continue;
    try {
      if (found?.status === "succeeded") await cardChargePaid(p, `pi:${found.id}`);
      else await cardChargeFailed(p, found ? found.last_payment_error?.message || "The card was declined." : null);
    } catch (err) {
      console.error(`[payments] Couldn't settle card payment ${p.id}.`, err);
    }
  }
  // Look spots and checks whose payment never began, or whose request stopped before it finished them.
  await (await import("./look-spots")).settleStaleSpots().catch((err) => console.error("[payments] Couldn't settle look spots left half paid.", err));
  await (await import("./look-checks")).settleStaleChecks().catch((err) => console.error("[payments] Couldn't settle checks left half paid.", err));
}

/** A saved-card charge Stripe made after all (settleCardCharges): paid, and what it paid for goes through. */
async function cardChargePaid(p: Payment, ref: string) {
  // What an artist owed: added back in their ledger, with its receipt (markPaid).
  if (p.kind === "settle") {
    await markPaid(p.id, ref, "pending");
    return;
  }
  if (!Number((await run("UPDATE payments SET status = 'paid', paid_at = ?, provider_ref = ? WHERE id = ? AND status = 'pending'", nowIso(), ref, p.id)).changes)) return;
  if (p.kind === "spots") await (await import("./look-spots")).spotsChargeSettled(p.id);
  else if (p.kind === "check") await (await import("./look-checks")).checkChargeSettled(p.id);
}

/**
 * A saved-card charge that didn't go through (settleCardCharges): `declined` says why the card was declined, or null
 * when Stripe never made it, so nothing was charged and what it was for is tried again (a debt, a renewal) or let go.
 */
async function cardChargeFailed(p: Payment, declined: string | null) {
  const done = Number(
    (await run("UPDATE payments SET status = 'failed', provider_ref = ? WHERE id = ? AND status = 'pending'", declined === null ? "card-on-file" : "card-on-file-declined", p.id)).changes,
  );
  if (!done) return;
  if (p.kind === "settle") {
    if (declined !== null) await tellDebtDeclined(p.expert_id, p.total_cents, p.price_cents, declined);
    else await collectArtistDebt(p.expert_id).catch((err) => console.error(`[payments] Charging artist ${p.expert_id}'s card again failed.`, err));
    return;
  }
  if (p.kind === "spots") await (await import("./look-spots")).spotsChargeSettled(p.id, declined ?? undefined);
  else if (p.kind === "check") await (await import("./look-checks")).checkChargeSettled(p.id, declined ?? undefined);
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
  // Closed at Stripe too, so an older amount can't be paid in a tab left open (closeCheckouts).
  await closeCheckouts("kind = 'settle' AND user_id = ? AND COALESCE(settle_side, 'artist') = ?", userId, side);
  const { cardFee, tax, total } = await settleCharge(userId, owed, side);
  const id = await newPaymentId();
  await run(
    `INSERT INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents,
       total_cents, expert_net_cents, platform_cents, status, provider, settle_side, tax_cents, tax_base_cents, tax_province, tax_rate_bp)
     VALUES (?, ?, ?, 'settle', ?, ?, ?, 0, ?, 0, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
    id, userId, userId, userId, owed, cardFee, total, total - (tax?.cents ?? 0), PAYMENT_PROVIDER, side,
    tax?.cents ?? 0, tax ? cardFee : 0, tax?.province ?? null, tax ? Math.round(tax.rate * 10_000) : null,
  );
  return (await getPayment(id))!;
}

/**
 * Closes checkouts nobody can finish any more (`where`, a condition on payments, with its values): marked expired here,
 * then Stripe's form for each closed too, once whatever called this has committed, so a tab left open can't be paid
 * (logic audit 2026-12-18, #1: only our side used to be closed, and the card payments that still came in went back
 * off the books). One paid at that very moment is given back in full as it lands, and written down like any refund
 * (settleCheckout). Saved-card charges are never touched. How many were closed.
 */
export async function closeCheckouts(where: string, ...params: (string | number | null)[]) {
  const rows = await all<{ id: string; provider_ref: string | null }>(
    `UPDATE payments SET status = 'expired' WHERE status = 'pending' AND COALESCE(provider_ref, '') NOT LIKE 'card-on-file%' AND (${where})
     RETURNING id, provider_ref`,
    ...params,
  );
  const open = rows.filter((r) => r.provider_ref?.startsWith("cs:"));
  if (open.length) await afterCommit(async () => {
    for (const r of open) await expireStripeSession(r.provider_ref!.slice(3), r.id);
  });
  return rows.length;
}

/** Closes Stripe's form for a checkout, so it can't be paid. One already paid, or closed, has nothing to close. */
async function expireStripeSession(sessionId: string, paymentId: string) {
  if (!stripe) return;
  try {
    await stripe.checkout.sessions.expire(sessionId);
  } catch (err) {
    console.warn(`[payments] Stripe's form for payment ${paymentId} couldn't be closed (paid or closed already, most likely).`, (err as Error).message);
  }
}

/** How long a tutorial's checkout stays open: as long as Stripe keeps its form open (24 hours). */
const CHECKOUT_HOURS = 24;

/**
 * Tutorial checkouts still open CHECKOUT_HOURS after they began: closed, here and at Stripe, so one can't be paid weeks
 * later at the price and fees of the day it began (logic audit 2026-12-18, #11), and the version of the look kept for
 * it can go (snapshots.pruneSnapshots). Buying it again starts a new one. Run by the scheduled jobs.
 */
export async function expireOldCheckouts() {
  await closeCheckouts("kind = 'video' AND created_at < ?", new Date(Date.now() - CHECKOUT_HOURS * 3_600_000).toISOString());
}

/**
 * Why a learner can't buy or book now, whatever checkout they still have open (logic audit 2026-12-18, #11): their
 * account is suspended ("suspend = can sign in and watch what they bought, can't buy, book or sell", the user,
 * 2026-12-12), or they owe Blurbule after a bank dispute our team ruled wasn't valid, which they pay first (the user,
 * 2026-12-12). Null when they can.
 */
export async function buyerBlock(userId: string): Promise<"suspended" | "owes" | null> {
  if (await one("SELECT 1 FROM users WHERE id = ? AND suspended_at IS NOT NULL", userId)) return "suspended";
  return (await learnerOwes(userId)) > 0 ? "owes" : null;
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
  // GST/HST where the learner has said they live (asked at checkout otherwise: setLearnerPlace), and the fees with the
  // card processing on it too (money.splitFeesWithTax: the user, 2026-12-19, Blurbule doesn't pay it).
  const place = await learnerPlace(input.userId);
  const seller = await sellerTax(input.expertId);
  // A tutorial's price is rounded up to the next whole dollar, as the app sells it (money.tutorialRates; the user,
  // 2026-12-28); a live session's has a third added to the cent.
  const { fees, tax } = splitFeesWithTax(input.priceCents, (f) => {
    const t = learnerTax(place, seller, f, input.kind);
    return { cents: (t?.cents ?? 0) + (t?.ptaxCents ?? 0) + (t?.artistCents ?? 0), detail: t };
  }, PROCESSOR, input.kind === "video" ? tutorialRates(input.priceCents) : FEE_RATES);
  // A registered artist's own GST/HST is added on top of the price (tax_artist_cents). It's theirs: their earning for the
  // sale is their share (expert_net_cents, before it) and it (markPaid).
  const artistTax = tax?.artistCents ?? 0;
  // All the sales tax Blurbule adds, GST/HST and the province's own (QST, PST or RST, kept apart in ptax_cents).
  const ourTax = (tax?.cents ?? 0) + (tax?.ptaxCents ?? 0);
  const id = await newPaymentId();
  await run(
    `INSERT INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents,
       total_cents, expert_net_cents, platform_cents, status, provider, instant_access_at, snapshot_id,
       tax_cents, tax_base_cents, tax_province, tax_rate_bp, buyer_country, tax_artist_cents,
       ptax_cents, ptax_base_cents, ptax_name, ptax_rate_ppm)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, input.userId, input.expertId, input.kind, input.refId, fees.priceCents, fees.userFeeCents,
    fees.expertFeeCents, fees.totalCents + ourTax + artistTax, fees.expertNetCents, fees.platformCents, PAYMENT_PROVIDER,
    input.instantAccess ? nowIso() : null, input.snapshotId ?? null,
    ourTax, tax?.baseCents ?? 0, tax?.province ?? null, tax ? Math.round(tax.rate * 10_000) : null, place?.country ?? null,
    artistTax, tax?.ptaxCents ?? 0, tax?.ptaxBaseCents ?? 0, tax?.ptaxName ?? null, tax?.ptaxRate ? Math.round(tax.ptaxRate * 1_000_000) : null,
  );
  return (await getPayment(id))!;
}

// --- GST/HST (lib/sales-tax.ts) -----------------------------------------------------------------

/**
 * Whether a payment waits for the learner to say where they live before it can be paid: while Blurbule charges GST/HST,
 * for a tutorial or a live session (not what someone owes Blurbule, which carries none).
 */
export const needsTaxPlace = (p: Pick<Payment, "kind" | "buyer_country">) => (chargesGstHst() || chargesProvincialTax()) && p.kind !== "settle" && !p.buyer_country;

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
  // The fees on the price as it was when the checkout was made, at the rates it was made at (a checkout opened before the
  // prices of 2026-12-24 keeps its own), not as it'd be today, with the card processing on the new taxes (createPayment).
  const where = { country: place.country, province: place.country === "CA" ? place.province : null };
  const seller = await sellerTax(p.expert_id);
  const { fees, tax } = splitFeesWithTax(p.price_cents, (f) => {
    const t = learnerTax(where, seller, f, p.kind === "live" ? "live" : "video");
    return { cents: (t?.cents ?? 0) + (t?.ptaxCents ?? 0) + (t?.artistCents ?? 0), detail: t };
  }, undefined, paidRates(p));
  // A registered artist's own GST/HST, on top of the price (createPayment).
  const artistTax = tax?.artistCents ?? 0;
  // GST/HST and the province's own tax, together (createPayment).
  const ourTax = (tax?.cents ?? 0) + (tax?.ptaxCents ?? 0);
  await run(
    `UPDATE payments SET total_cents = ?, expert_net_cents = ?, platform_cents = ?, tax_cents = ?, tax_base_cents = ?, tax_province = ?, tax_rate_bp = ?, buyer_country = ?, tax_artist_cents = ?,
       ptax_cents = ?, ptax_base_cents = ?, ptax_name = ?, ptax_rate_ppm = ?,
       provider_ref = CASE WHEN provider_ref LIKE 'cs:%' THEN NULL ELSE provider_ref END
     WHERE id = ? AND status = 'pending'`,
    fees.totalCents + ourTax + artistTax, fees.expertNetCents, fees.platformCents, ourTax, tax?.baseCents ?? 0, tax?.province ?? null,
    tax ? Math.round(tax.rate * 10_000) : null, place.country, artistTax,
    tax?.ptaxCents ?? 0, tax?.ptaxBaseCents ?? 0, tax?.ptaxName ?? null, tax?.ptaxRate ? Math.round(tax.ptaxRate * 1_000_000) : null, p.id,
  );
  return {};
}

/**
 * GST/HST on what Blurbule charges an artist on a sale (its fee, and on a sale made before 2026-12-31 their half of the
 * card processing: price − fee − share, as it was sold, never worked out again), when they live in Canada (sales-tax.artistFeeTax). Worked out once: as the sale is paid if their tax information is in, otherwise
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
      newId(), p.expert_id, p.id, -cents, `Tax on our fees: ${taxLabel(t!.province)}`, earned.at, `gst-fee:${p.id}`,
    );
  });
}

/**
 * When all of an artist's share of a sale goes back before it was sent to them (a cancelled or refunded sale, a bank
 * dispute that was theirs), the GST/HST on our fees taken from it (applyArtistFeeTax) goes back to them too: no fee was
 * kept from them, so no tax on one, and the tax reports net it off (gst-fee-back:). A line of its own, inside the
 * transaction that takes back their share, before it: that reversal takes this too, so they lose what they had of the
 * sale and no more. Once it was sent, they owe back what they were sent, and the tax stays as it was. Once per sale.
 * What was given back, in cents.
 */
export async function giveBackFeeTax(p: Pick<Payment, "id" | "expert_id">, at: string) {
  const taken = Number((await one<{ c: number }>("SELECT COALESCE(SUM(-amount_cents), 0) AS c FROM ledger WHERE charge_key = ?", `gst-fee:${p.id}`))!.c);
  if (taken <= 0) return 0;
  const added = Number(
    (await run(
      "INSERT OR IGNORE INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at, charge_key) VALUES (?, ?, ?, 'reversal', ?, ?, ?, ?)",
      newId(), p.expert_id, p.id, taken, "Tax on our fees, given back: the sale was refunded", at, `gst-fee-back:${p.id}`,
    )).changes,
  );
  return added ? taken : 0;
}

/** What giveBackFeeTax gave back on a sale, in cents. */
export async function feeTaxGivenBack(paymentId: string) {
  return Number((await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM ledger WHERE charge_key = ?", `gst-fee-back:${paymentId}`))!.c);
}

/** The same for each of an artist's sales still waiting for it: once they've given their tax information. */
export async function applyArtistFeeTaxes(expertId: string) {
  for (const s of await all<{ id: string }>(
    `SELECT p.id FROM payments p WHERE p.expert_id = ? AND p.kind IN ('video','live') AND p.expert_tax_cents IS NULL AND p.transfer_ref IS NULL
        AND EXISTS (SELECT 1 FROM ledger l WHERE l.payment_id = p.id AND l.type = 'earning')`,
    expertId,
  )) await applyArtistFeeTax(s.id);
}

/**
 * The tutorials a check payment was for (lib/look-checks.ts), in words: "“Soft glam”", or "3 tutorials" for checks paid
 * for together. `refId` is the payment's ref_id: their batch, or the one check's own id.
 */
const checkedLooks = async (refId: string) => {
  const titles = await all<{ title: string }>(
    "SELECT l.title FROM look_checks k JOIN looks l ON l.id = k.look_id WHERE (k.batch_id = ? OR (k.batch_id IS NULL AND k.id = ?)) ORDER BY k.created_at, k.id",
    refId, refId,
  );
  return titles.length > 1 ? `${titles.length} tutorials` : titles.length ? `“${titles[0].title}”` : "your tutorial";
};

/** What a payment is for, as the payer sees it on Stripe's page and their statement. */
export async function describePayment(p: Payment) {
  if (p.kind === "settle") return "What you owe Blurbule";
  if (p.kind === "spots") return "Look spots";
  if (p.kind === "room") return "Look spots in the Blurbule app";
  if (p.kind === "check") return `Our check of ${await checkedLooks(p.ref_id)}`;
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
  if (p.kind === "spots") return "your look spots";
  if (p.kind === "room") return "your look spots in the Blurbule app";
  if (p.kind === "check") return `our check of ${await checkedLooks(p.ref_id)}`;
  const kept = p.snapshot_id ? (await one<{ title: string }>("SELECT title FROM look_snapshots WHERE id = ?", p.snapshot_id))?.title : undefined;
  const title =
    kept ??
    (p.kind === "video"
      ? (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title
      : (await one<{ title: string }>("SELECT l.title FROM bookings b JOIN looks l ON l.id = b.look_id WHERE b.id = ?", p.ref_id))?.title);
  return `the ${p.kind === "video" ? "tutorial" : "live session"}${title ? ` “${title}”` : ""}`;
}

/**
 * Whether a payment can still be paid: waiting, and for a live session, its time still kept for the learner. Not by a
 * learner who can't buy now (buyerBlock: suspended, or owing after a bank dispute), whatever checkout they opened
 * before (logic audit 2026-12-18, #11). What someone owes only while it's still what they owe: one opened for an amount
 * paid off another way meanwhile (a payout, their saved card) or written off can't be paid twice (#3, #19); paying
 * starts a new one for what's owed now (createSettlement).
 */
export async function stillPayable(p: Payment) {
  if (p.status !== "pending" || p.provider_ref === "card-on-file") return false;
  if (p.kind === "settle") return p.price_cents === (p.settle_side === "learner" ? await learnerOwes(p.user_id) : await artistDebt(p.user_id));
  if (await buyerBlock(p.user_id)) return false;
  // A tutorial they have already (paid for in another tab meanwhile) isn't paid for twice.
  if (p.kind === "video") return !await ownsTutorial(p);
  return !!await one("SELECT 1 FROM bookings WHERE id = ? AND status = 'pending_payment'", p.ref_id);
}

/** Whether a tutorial payment's buyer has the tutorial already, from another payment. */
export async function ownsTutorial(p: Pick<Payment, "id" | "kind" | "user_id" | "ref_id">) {
  return p.kind === "video" && !!await one("SELECT 1 FROM purchases WHERE user_id = ? AND look_id = ? AND payment_id <> ?", p.user_id, p.ref_id, p.id);
}

/**
 * SQL, true for a look (aliased l) whose tutorial is on sale: published, sold as a tutorial with its video, not taken
 * down, held or hidden by our team, and its artist neither hidden, suspended nor gone, with their tax information in
 * (the user, 2026-12-15: without it, "tutorials stop selling") and a card that works (2026-12-31, card-sql.LISTED). A tutorial paid for once it no longer is goes back to
 * the card (markPaid).
 */
export const TUTORIAL_ON_SALE_SQL = `(l.status = 'published' AND l.sell_tutorial = 1 AND l.video_file IS NOT NULL AND l.removed_at IS NULL
  AND l.held_at IS NULL AND l.hidden_at IS NULL AND l.left_at IS NULL AND l.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM expert_profiles se JOIN users su ON su.id = se.user_id
    WHERE se.user_id = l.expert_id AND se.hidden_at IS NULL AND se.left_at IS NULL AND su.suspended_at IS NULL AND su.deleted_at IS NULL
      AND ${LISTED("se")}))`;

/**
 * The reasons a card payment goes back as soon as it lands (giveBackPaid), as its refund records them: a tutorial they
 * had already, or that went off sale while they paid (markPaid); and (logic audit 2026-12-18, #1, #3, #11, #12, #19,
 * #20) a checkout closed before it was paid, a second card form for one payment, a total that wasn't the checkout's,
 * an account that couldn't buy any more, a session that wasn't waiting for its charge any more, a hold charged after it
 * was let go, or more than was still owed.
 */
const GIVEN_BACK = {
  twice: "Paid twice for the same tutorial",
  "off-sale": "The tutorial was no longer for sale when it was paid for",
  closed: "Paid after its checkout had closed",
  again: "Paid a second time, on another card form",
  total: "Charged a different total from the checkout’s",
  "cant-buy": "Paid while the account couldn’t buy or book",
  "not-booked": "The session wasn’t waiting to be booked any more when it was charged",
  "let-go": "Charged after its hold was let go",
  "not-owed": "More than was still owed",
} as const;
export type GivenBack = keyof typeof GIVEN_BACK;

/**
 * Why a card payment went back as soon as it landed (giveBackPaid), all of it, for the checkout's return page. Null when
 * it didn't (or only part of it did: what someone paid beyond what they still owed).
 */
export async function givenBack(paymentId: string): Promise<GivenBack | null> {
  const r = await one<{ reason: string; amount_cents: number | null; total_cents: number }>(
    "SELECT r.reason, r.amount_cents, p.total_cents FROM refund_retries r JOIN payments p ON p.id = r.payment_id WHERE r.payment_id = ?",
    paymentId,
  );
  if (!r || (r.amount_cents !== null && r.amount_cents < r.total_cents)) return null;
  return (Object.keys(GIVEN_BACK) as GivenBack[]).find((k) => GIVEN_BACK[k] === r.reason) ?? null;
}

/** A registered artist's own GST/HST, as a line of a checkout: "Lena’s HST (Ontario, 13%)". */
export async function artistTaxName(p: Pick<Payment, "expert_id" | "tax_province">) {
  const artist = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", p.expert_id))?.name ?? "The artist";
  return `${artist}’s ${p.tax_province ? taxLabel(p.tax_province) : "GST/HST"}`;
}

/**
 * Stripe's form on the checkout page: an embedded Checkout Session for cards, with Apple Pay and Google Pay on the
 * devices that have them, and Link (the user, 2026-12-11: not Klarna, Afterpay, Cash App or Amazon Pay, even if they're
 * switched on in Stripe). Returns the secret the form opens with, or null when Stripe isn't set up or the payment can't
 * be paid. A session still open from before (a reload, another tab) is reused, so one payment has one card checkout:
 * claimed before a new one is made, so two forms opening at once make one between them, and never a second beside one
 * that couldn't be read (logic audit 2026-12-18, #1: both could be paid).
 */
export async function stripeClientSecret(paymentId: string, origin: string): Promise<string | null> {
  const payment = await getPayment(paymentId);
  if (!stripe || !payment || !await stillPayable(payment) || payment.provider === "test" || needsTaxPlace(payment)) return null;
  if (payment.provider_ref?.startsWith("cs:")) {
    let open: Stripe.Checkout.Session;
    try {
      open = await stripe.checkout.sessions.retrieve(payment.provider_ref.slice(3));
    } catch (err) {
      console.error(`[payments] Checkout session for payment ${payment.id} couldn't be read, so no new one is made beside it.`, err);
      return null;
    }
    if (open.status === "open" && open.client_secret) return open.client_secret;
    // Paid already: it's going through (settleCheckout).
    if (open.status === "complete") return null;
  }
  // The claim: a session that's no longer open is replaced, a claim left by a try that stopped half way lapses.
  const claim = `${CREATING}${nowIso()}`;
  const claimed = Number(
    (await run(
      `UPDATE payments SET provider_ref = ? WHERE id = ? AND status = 'pending' AND total_cents = ?
          AND (provider_ref IS NULL OR provider_ref = ? OR (provider_ref LIKE '${CREATING}%' AND provider_ref < ?))`,
      claim, payment.id, payment.total_cents, payment.provider_ref?.startsWith("cs:") ? payment.provider_ref : null,
      `${CREATING}${new Date(Date.now() - CREATING_MINUTES * 60_000).toISOString()}`,
    )).changes,
  );
  if (!claimed) return null;
  // The account's email, so Stripe's form doesn't ask for one (decisions 2026-12-17: "No contact-info step"; logic
  // audit 2026-12-18, #41).
  const email = (await one<{ email: string }>("SELECT email FROM users WHERE id = ?", payment.user_id))?.email;
  // A learner buying or booking pays as their own Stripe customer, which carries the same email: the form lists the
  // cards they saved and offers to save this one, never charged unless they press Pay or Reserve (lib/learner-cards.ts;
  // the user, 2026-12-19: "yes implement it"). Never for what someone owes. If Stripe can't be reached for it, the form
  // opens all the same, without saved cards.
  const customer =
    payment.kind === "video" || payment.kind === "live"
      ? await learnerCustomer(payment.user_id).catch((err) => {
          console.error(`[payments] Couldn't get learner ${payment.user_id}'s Stripe customer, so checkout opens without saved cards.`, err);
          return null;
        })
      : null;
  // What they bought at the price they were shown, then the card fee (money.itemised): what they owe, for a settlement.
  const sold = itemised(payment);
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    ui_mode: "embedded_page",
    client_reference_id: payment.id,
    metadata: { payment_id: payment.id },
    ...(customer
      ? { customer, saved_payment_method_options: { payment_method_save: "enabled" as const } }
      : email
        ? { customer_email: email }
        : {}),
    allowed_payment_method_types: ["card", "link"],
    // Stripe's button: "Book" for a live session (reserved, charged once the artist confirms), "Pay" for the rest.
    submit_type: payment.kind === "live" ? "book" : "pay",
    // A live session's time is kept for PAYMENT_HOLD_MINUTES, so its checkout closes soon after (Stripe's shortest is 30).
    ...(payment.kind === "live" ? { expires_at: Math.floor(Date.now() / 1000) + 31 * 60 } : {}),
    // The same lines as the checkout page: the price, then the fees, adding up to the total.
    line_items: [
      { quantity: 1, price_data: { currency: "usd", unit_amount: sold.itemCents, product_data: { name: await describePayment(payment) } } },
      ...(sold.feeCents > 0
        ? [
            {
              quantity: 1,
              price_data: {
                currency: "usd",
                unit_amount: sold.feeCents,
                product_data: { name: payment.kind === "settle" ? "Card processing fee" : sold.feeLabel },
              },
            },
          ]
        : []),
      // A registered artist's own GST/HST on their price, and Blurbule's, for a learner in Canada (lib/sales-tax.ts): a line each.
      ...(payment.tax_artist_cents > 0
        ? [{ quantity: 1, price_data: { currency: "usd", unit_amount: payment.tax_artist_cents, product_data: { name: await artistTaxName(payment) } } }]
        : []),
      ...(payment.tax_cents > 0
        ? [{ quantity: 1, price_data: { currency: "usd", unit_amount: payment.tax_cents, product_data: { name: payment.tax_province ? taxLabel(payment.tax_province) : "GST/HST" } } }]
        : []),
    ],
    // Everything stays with Blurbule. A live session is only held on the card (a manual capture) until the artist
    // confirms it (capturePayment).
    payment_intent_data: { metadata: { payment_id: payment.id }, ...(payment.kind === "live" ? { capture_method: "manual" as const } : {}) },
    return_url: `${origin}/checkout/${payment.id}/return?session_id={CHECKOUT_SESSION_ID}`,
  }).catch(async (err: unknown) => {
    // None made: the claim goes, so the next try can make one.
    await run("UPDATE payments SET provider_ref = NULL WHERE id = ? AND provider_ref = ?", payment.id, claim);
    throw err;
  });
  // Kept only if nothing changed meanwhile (closed, or a new total from the billing address); otherwise this form is
  // closed at once, as it shouldn't be paid.
  const saved = Number(
    (await run(
      "UPDATE payments SET provider = 'stripe', provider_ref = ? WHERE id = ? AND status = 'pending' AND provider_ref = ? AND total_cents = ?",
      `cs:${session.id}`, payment.id, claim, payment.total_cents,
    )).changes,
  );
  if (!saved) {
    await run("UPDATE payments SET provider_ref = NULL WHERE id = ? AND provider_ref = ?", payment.id, claim);
    await expireStripeSession(session.id, payment.id);
    return null;
  }
  return session.client_secret;
}

/** A card checkout's claim while its Stripe session is made (stripeClientSecret): never "cs:", so nothing takes it for one. */
const CREATING = "cs-creating:";
/** How long a claim holds: a try that stopped half way (Stripe's own tries take well under this) lets go after it. */
const CREATING_MINUTES = 2;

/**
 * Confirms a Stripe Checkout Session server-side (never trust the redirect alone). The id of the payment its card
 * payment is recorded on (settleCheckout), for the return page; null when nothing came of it.
 */
export async function confirmStripeSession(paymentId: string, sessionId: string) {
  if (!stripe) return null;
  return settleCheckout(paymentId, await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] }));
}

/**
 * A finished Stripe Checkout, from the return page or the webhook: a tutorial (or what someone owed) is paid; a live
 * session's amount is held on the card for the artist to confirm. The session's own payment_status can't tell a hold
 * from nothing (both read "unpaid"), so a live session's PaymentIntent is asked instead. A card payment that can't buy
 * it goes back, written down (giveBackCard). The id of the payment the card payment is recorded on: the checkout's own,
 * or one of its own beside it when it was given back; null when nothing came of it.
 */
export async function settleCheckout(paymentId: string, session: Stripe.Checkout.Session): Promise<string | null> {
  if (!stripe || session.client_reference_id !== paymentId) return null;
  const p = await getPayment(paymentId);
  if (!p || !session.payment_intent) return null;
  const intent = typeof session.payment_intent === "string" ? await stripe.paymentIntents.retrieve(session.payment_intent) : session.payment_intent;
  const ref = `pi:${intent.id}`;
  if (p.provider_ref === ref) return p.id;
  // Already paid or reserved another way (on another card form, say): this card payment is given back at once.
  if (["paid", "authorized", "refunded", "released"].includes(p.status)) return await giveBackCard(intent, p.id, "again");
  // Charged (or reserved) a different total from the checkout's: a card form opened before its total changed (a new
  // billing address) can't be paid at the old one (logic audit 2026-12-18, #20). It goes back; the checkout stays.
  if ((intent.status === "succeeded" ? intent.amount_received : intent.amount) !== p.total_cents && ["succeeded", "requires_capture"].includes(intent.status)) {
    return await giveBackCard(intent, p.id, "total");
  }
  if (p.kind === "live") {
    if (intent.status === "requires_capture") return (await authorizePayment(p.id, ref)) !== "none" ? p.id : null;
    // Charged outright (a checkout started before holds): booked straight away, as it was then.
    if (intent.status === "succeeded") return await payOrGiveBack(p, intent);
    return null;
  }
  if (session.payment_status !== "paid" || intent.status !== "succeeded") return null;
  return await payOrGiveBack(p, intent);
}

/** A card payment for a checkout: the checkout is paid with it, or, when it had closed meanwhile, it goes back. */
async function payOrGiveBack(p: Payment, intent: Stripe.PaymentIntent) {
  const ref = `pi:${intent.id}`;
  if (await fulfillPayment(p.id, ref) || (await getPayment(p.id))?.provider_ref === ref) return p.id;
  return await giveBackCard(intent, p.id, "closed");
}

/**
 * A card payment that can't buy what it was for (settleCheckout, capturePayment, cancelHold): its checkout had closed,
 * it was paid or reserved another way already, Stripe charged a total that wasn't the checkout's, or a hold was charged
 * after it was let go. All of it goes back, written down like any refund (logic audit 2026-12-18, #1: these used to go
 * back off the books, with nothing tried again when Stripe didn't take it). A charge is recorded on the checkout itself
 * when it was its own (so it keeps its order number), else on a payment of its own beside it, with its own order number
 * (the user, 2026-12-15: "make sure every transaction has the order number/transaction number recorded"); then refunded
 * the usual way (giveBackPaid: Stripe's refund number, a credit note, tried again until Stripe takes it, our team emailed
 * after the 3rd try), and the payer is told. A hold is let go the usual way (releasePayment: tried again until Stripe
 * confirms). Once: a second call for the same card payment (the webhook and the return page together) finds it
 * recorded already. The id of the payment it's recorded on; null when it was neither a charge nor a hold.
 */
async function giveBackCard(intent: Stripe.PaymentIntent, paymentId: string, why: GivenBack): Promise<string | null> {
  const ref = `pi:${intent.id}`;
  const charged = intent.status === "succeeded";
  if (!charged && intent.status !== "requires_capture") return null;
  const cents = charged ? intent.amount_received : intent.amount;
  const made = await tx(async () => {
    const p = await getPayment(paymentId);
    if (!p) return null;
    const had = await one<{ id: string }>("SELECT id FROM payments WHERE provider_ref = ? ORDER BY created_at LIMIT 1", ref);
    // The checkout's own card payment (a hold charged after it was let go), or one it never had another of (a checkout
    // closed before it was paid): recorded on it, when it was charged its total and isn't paid already.
    const own = charged && cents === p.total_cents && p.status !== "paid" && p.status !== "refunded" &&
      (had ? had.id === p.id : !p.provider_ref?.startsWith("pi:") && (p.status === "expired" || p.status === "failed"));
    if (had && !own) return { id: had.id, fresh: false };
    const now = nowIso();
    let id = p.id;
    if (own) {
      await run("UPDATE payments SET status = 'paid', paid_at = ?, provider = 'stripe', provider_ref = ? WHERE id = ?", now, ref, p.id);
    } else {
      // Its taxes only when it's the checkout's total: a different total's breakdown isn't known, and all of it goes back.
      id = await newPaymentId();
      const same = cents === p.total_cents;
      await run(
        `INSERT INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents, total_cents, expert_net_cents,
           platform_cents, status, provider, provider_ref, paid_at, settle_side, snapshot_id, buyer_country,
           tax_cents, tax_base_cents, tax_province, tax_rate_bp, tax_artist_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'stripe', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, p.user_id, p.expert_id, p.kind, p.ref_id, p.price_cents, p.user_fee_cents, p.expert_fee_cents, cents, p.expert_net_cents,
        p.platform_cents, charged ? "paid" : "expired", ref, charged ? now : null, p.settle_side, p.snapshot_id, p.buyer_country,
        same ? p.tax_cents : 0, same ? p.tax_base_cents : 0, same ? p.tax_province : null, same ? p.tax_rate_bp : null, same ? p.tax_artist_cents : 0,
      );
    }
    // What's owed back, written down with the charge, so it's tried again (retryRefunds) even if what follows stops half way.
    if (charged) {
      await run(
        `INSERT INTO refund_retries (payment_id, amount_cents, reason, memo, fault, mail, attempts, last_error, next_at, created_at, done_at)
         VALUES (?, NULL, ?, NULL, 'nobody', NULL, 0, NULL, ?, ?, NULL) ON CONFLICT (payment_id) DO NOTHING`,
        id, GIVEN_BACK[why], now, now,
      );
    }
    return { id, fresh: true };
  });
  if (!made?.fresh) return made?.id ?? null;
  console.warn(`[payments] Card payment ${intent.id} for payment ${paymentId} can't buy anything (${GIVEN_BACK[why]}), so it goes back: payment ${made.id}.`);
  if (charged) await giveBackPaid((await getPayment(made.id))!, why);
  else await releasePayment(made.id);
  return made.id;
}

/**
 * Marks a payment paid and grants what was bought. Idempotent: safe to call twice
 * (webhook + redirect can both arrive).
 */
export async function fulfillPayment(paymentId: string, providerRef: string | null) {
  const paid = await markPaid(paymentId, providerRef, "pending");
  // A live session paid outright (a checkout started before holds, 2026-12-11): booked now, so the artist hears now.
  if (paid && !paid.back && paid.kind === "live") await notifyBooking("booking_new", paid.ref_id, paid.expert_id).catch((err) => console.error("[payments] Couldn't tell the artist about a booking.", err));
  return !!paid;
}

/**
 * The payment goes through: `from` "pending" when it's paid at checkout (a tutorial, or what someone owed), "authorized"
 * when a held amount is charged because the artist confirmed (capturePayment). What was bought is granted, and the payer
 * gets a receipt. Once only: the payment's status is checked and changed in one step. The payment, or null when it
 * wasn't `from`; `back` says why it went back to the card instead, when it did (giveBackPaid).
 */
async function markPaid(paymentId: string, providerRef: string | null, from: "pending" | "authorized") {
  // A tutorial they had already (paid for twice: two checkouts open at once), or one that went off sale while they paid
  // (the user, 2026-12-15: "Close the checkout, refund if paid"): nothing is granted or earned, and it all goes back.
  // So does a purchase by someone who can't buy any more, a session no longer waiting for its charge, and what someone
  // paid of a debt that was no longer owed (`cents`, part of it) (logic audit 2026-12-18, #3, #11, #12, #19).
  let back: { why: GivenBack; cents?: number } | null = null;
  const confirmed = await tx(async () => {
    const p = await getPayment(paymentId);
    if (!p || p.status !== from) return null;
    const paidAt = nowIso();
    await run("UPDATE payments SET status='paid', paid_at=?, provider_ref=COALESCE(?, provider_ref) WHERE id=?", paidAt, providerRef, p.id);
    if (p.kind === "settle") {
      // Only what's still owed counts: what was owed when it began may have come off a payout or their saved card
      // meanwhile, or been written off. The rest goes back, all but the card fee on what counted (logic audit
      // 2026-12-18, #3, #19: it used to be taken twice, or kept).
      let applied: number;
      if (p.settle_side === "learner") {
        // A learner paid what they owed: their charges, oldest first, as far as it goes (all of them, normally).
        let left = p.price_cents;
        for (const c of await all<{ id: string; amount_cents: number }>("SELECT id, amount_cents FROM learner_charges WHERE user_id = ? AND paid_at IS NULL ORDER BY created_at", p.user_id)) {
          if (c.amount_cents > left) break;
          left -= c.amount_cents;
          await run("UPDATE learner_charges SET paid_payment_id = ?, paid_at = ? WHERE id = ?", p.id, paidAt, c.id);
        }
        applied = p.price_cents - left;
      } else {
        // An artist paid what they owed: it's added back in the ledger, so none of it comes off their payouts. (Older
        // deductions are marked settled too.)
        applied = Math.min(p.price_cents, await artistDebt(p.expert_id));
        if (applied > 0) {
          await recordPayout(p.expert_id, p.id, applied, p.provider_ref === "card-on-file" ? "Charged to your card: what you owed" : "Paid by card: what you owed is settled", paidAt);
          await run(
            "UPDATE deductions SET recovered_cents = amount_cents, recovered_at = ?, recovery_ref = ? WHERE expert_id = ? AND recovered_cents < amount_cents",
            paidAt, `settle:${p.id}`, p.expert_id,
          );
        }
      }
      if (applied < p.price_cents) {
        back = { why: "not-owed", cents: applied > 0 ? Math.max(0, p.total_cents - (await settleCharge(p.user_id, applied, p.settle_side === "learner" ? "learner" : "artist")).total) : p.total_cents };
      }
      return p;
    }
    // Someone who can't buy or book now (suspended, or owing after a bank dispute), paying a checkout opened before.
    if (from === "pending" && await buyerBlock(p.user_id)) {
      back = { why: "cant-buy" };
      return p;
    }
    // The artist's share is theirs once the learner's REPORT_HOURS to report a problem are up: from now for a tutorial,
    // from the end of a live session (SESSION_HOLD until then).
    let availableAt = reportWindowEnd(paidAt);
    if (p.kind === "video") {
      if (await ownsTutorial(p)) back = { why: "twice" };
      else if (!await one(`SELECT 1 FROM looks l WHERE l.id = ? AND ${TUTORIAL_ON_SALE_SQL}`, p.ref_id)) back = { why: "off-sale" };
      else if (!Number((await run("INSERT OR IGNORE INTO purchases (user_id, look_id, payment_id) VALUES (?, ?, ?)", p.user_id, p.ref_id, p.id)).changes)) back = { why: "twice" };
      if (back) return p;
    } else {
      // Booked: the artist's confirming (bookings.answerRequest) is over. A request declined or withdrawn meanwhile isn't
      // booked by its charge: that goes back (logic audit 2026-12-18, #12).
      const booked = Number(
        (await run("UPDATE bookings SET status='confirmed', confirming_at = NULL WHERE id=? AND status IN ('pending_payment','requested')", p.ref_id)).changes,
      );
      if (!booked) {
        back = { why: "not-booked" };
        return p;
      }
      availableAt = SESSION_HOLD;
    }
    await run(
      "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at) VALUES (?, ?, ?, 'earning', ?, ?, ?)",
      newId(), p.expert_id, p.id, p.expert_net_cents + p.tax_artist_cents,
      p.kind === "video" ? "Tutorial video sale" : "Live session", availableAt,
    );
    return p;
  });
  if (!confirmed) return null;
  const gone = back as { why: GivenBack; cents?: number } | null;
  if (gone) {
    await giveBackPaid(confirmed, gone.why, gone.cents);
    // All of it went back: nothing was bought, so no receipt. (Part of what someone owed still counts, with a receipt.)
    if (gone.why !== "not-owed" || (gone.cents ?? confirmed.total_cents) >= confirmed.total_cents) return { ...confirmed, back: gone.why };
  }
  if (from === "pending") await buyerNewsletter(confirmed);
  await applyArtistFeeTax(confirmed.id).catch((err) => console.error(`[payments] Couldn't work out the GST/HST on the fees of payment ${confirmed.id}.`, err));
  // A registered artist's own GST/HST: their number as it is now goes with the sale, for its receipt and any credit note
  // made later (tax.keepArtistTaxNumber).
  if (confirmed.tax_artist_cents > 0) await keepArtistTaxNumber(confirmed);
  await mailReceipt(confirmed.id).catch((err) => console.error(`[payments] Couldn't send the receipt for payment ${confirmed.id}.`, err));
  // What an artist owed for look spots their card couldn't pay at renewal may be paid now: their hidden looks come back
  // (lib/look-spots.ts). The scheduled jobs check too, for what comes off their earnings.
  if (confirmed.kind === "settle" && confirmed.settle_side !== "learner") {
    await (await import("./look-spots")).spotsPaidCheck(confirmed.expert_id).catch((err) => console.error(`[payments] Couldn't check artist ${confirmed.expert_id}'s look spots.`, err));
  }
  // A tutorial's checklist (lib/learner-checks.ts): on the Notifications page too (the receipt email carries it).
  if (confirmed.kind === "video") {
    const title = (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", confirmed.ref_id))?.title;
    await notifyQuiet(confirmed.user_id, {
      title: "Check your tutorial",
      body: `Once you’ve watched ${title ? `“${title}”` : "it"}, tick its checklist within ${REPORT_HOURS} hours, so we know it had everything.`,
      path: `/payments/${confirmed.id}#check`,
    }).catch((err) => console.error("[payments] Couldn't send the tutorial's checklist notice.", err));
  }
  return { ...confirmed, back: gone?.why ?? null };
}

/**
 * A card payment that bought nothing (markPaid, giveBackCard), or paid more than was still owed: `cents` of it (all of
 * it when left out) goes back to the card, the recorded way (refundPayment: tried again until Stripe takes it, our team
 * emailed after the 3rd try), and the payer is told why, with no receipt; the artist earns nothing from it.
 */
async function giveBackPaid(p: Payment, why: GivenBack, cents?: number) {
  try {
    await refundPayment(p.id, GIVEN_BACK[why], {
      amountCents: cents,
      memo: why === "twice" ? "A learner paid twice for this tutorial by mistake, so the second payment went back" : why === "off-sale" ? "Paid for after it went off sale, so it went back" : undefined,
      fault: "nobody",
    });
  } catch (err) {
    console.error(`[payments] Couldn't refund payment ${p.id}, a card payment that bought nothing.`, err);
  }
  const amount = formatUsd(cents ?? p.total_cents);
  const what = await paymentWords(p);
  const days = "It can take 5 to 10 working days to show.";
  const title = why === "twice" || why === "off-sale" ? (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title : undefined;
  const notice =
    why === "twice"
      ? {
          title: "You paid for a tutorial twice",
          body: `You already had ${title ? `“${title}”` : "this tutorial"}, so the second payment (${amount}) is going back to your card. ${days}`,
          path: `/looks/${p.ref_id}`,
        }
      : why === "off-sale"
        ? {
            title: "That tutorial is no longer for sale",
            body: `${title ? `“${title}”` : "The tutorial"} went off sale while you were paying, so the ${amount} you paid is going back to your card. ${days}`,
            path: `/payments/${p.id}`,
          }
        : {
            title: why === "not-owed" && cents !== undefined && cents < p.total_cents ? "Part of your payment is going back to your card" : "Your payment is going back to your card",
            body: `${
              why === "closed" ? `The checkout for ${what} had closed by the time you paid, so the ${amount} is going back to your card.`
              : why === "again" ? `You paid for ${what} on two card forms, so the second payment (${amount}) is going back to your card.`
              : why === "total" ? `The card form you paid on for ${what} showed an older total, so the ${amount} is going back to your card. You can pay again from the checkout.`
              : why === "cant-buy" ? `Your account can’t buy tutorials or book sessions right now, so the ${amount} you paid for ${what} is going back to your card.`
              : why === "not-booked" ? `Your card was charged for ${what} after the request had already ended, so the ${amount} is going back to your card.`
              : why === "let-go" ? `Your card was charged for ${what} after the amount reserved for it had been released, so the ${amount} is going back to your card.`
              : `Some or all of what you owed Blurbule had been paid another way, or cleared, by the time you paid, so ${amount} is going back to your card.`
            } ${days}`,
            path: `/payments/${p.id}`,
          };
  await notifyPayout(p.user_id, { ...notice, ref: p.id }).catch((err) => console.error(`[payments] Couldn't tell why payment ${p.id} went back.`, err));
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
    // Someone who can't book now (suspended, or owing after a bank dispute), paying a checkout opened before (logic
    // audit 2026-12-18, #11): the time is let go, and so is the hold, as when they take too long.
    if (await buyerBlock(p.user_id)) {
      await run("UPDATE bookings SET status = 'expired' WHERE id = ? AND status = 'pending_payment'", p.ref_id);
      return "late" as const;
    }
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
 * makes a second capture the same one. "gone" when it was charged but the request had ended meanwhile (declined or
 * withdrawn), so the charge went back (logic audit 2026-12-18, #12): nothing is booked, and the learner was told.
 */
export async function capturePayment(paymentId: string): Promise<"paid" | "failed" | "unknown" | "gone"> {
  const p = await getPayment(paymentId);
  if (p?.status === "paid") return await givenBack(p.id) ? "gone" : "paid";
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
    const paid = await markPaid(p.id, null, "authorized");
    if (paid) return paid.back ? "gone" : "paid";
    // Charged, but the payment had moved on meanwhile (let go, say): the money goes straight back, the recorded way
    // (giveBackCard), and our team hears what came of it (logic audit 2026-12-18, #1: it used to say "refunded in full"
    // either way).
    const now = await getPayment(p.id);
    if (now?.status === "paid" && !await givenBack(p.id)) return "paid";
    const at = await giveBackCard(await stripe.paymentIntents.retrieve(intentId), p.id, "let-go");
    await mailTeamAlert(
      "A session hold was charged after it was let go",
      [`Payment ${p.id} was charged when its artist confirmed, but it had been let go meanwhile, so the charge is going back. ${await giveBackState(at)}`],
      `/admin/cases/${at ?? p.id}`,
      "orders",
    ).catch(() => {});
    return "gone";
  } else if (p.provider !== "test") {
    return "failed";
  }
  const paid = await markPaid(p.id, null, "authorized");
  if (paid) return paid.back ? "gone" : "paid";
  return (await getPayment(p.id))?.status === "paid" ? (await givenBack(p.id) ? "gone" : "paid") : "failed";
}

/** Where a charge given back stands (giveBackCard), in a line for our team's email: refunded, or still being tried. */
async function giveBackState(paymentId: string | null) {
  if (!paymentId) return "Stripe’s dashboard shows where it stands.";
  if (await refundOwed(paymentId)) return "Stripe hasn’t taken the refund yet: it’s tried again every 5 minutes, and its case file shows how it’s going.";
  return (await getPayment(paymentId))?.status === "refunded" ? "It was refunded in full." : "Its case file shows where it stands.";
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
  const now = nowIso();
  const next = again ? nextReleaseTry(now) : null;
  await run(
    "UPDATE payments SET status = 'released', released_at = ?, release_retry_at = ? WHERE id = ? AND status IN ('authorized','pending','expired')",
    now, next, p.id,
  );
  if (next) await tellTeamReleaseFailed(p, 1, next);
}

/**
 * When a hold Stripe didn't let go is tried again: soon at first, then less often, as a card's issuer lets an uncharged
 * hold go by itself within days. 5 minutes, 30 minutes and 2 hours after it was first let go, then every 12 hours.
 */
function nextReleaseTry(releasedAt: string, now = Date.now()) {
  const age = now - Date.parse(releasedAt);
  const wait = age < 10 * 60_000 ? 5 * 60_000 : age < 60 * 60_000 ? 30 * 60_000 : age < 4 * 3_600_000 ? 2 * 3_600_000 : 12 * 3_600_000;
  return new Date(now + wait).toISOString();
}

/**
 * Our team hears each time a hold couldn't be let go (the user, 2026-12-18: "Email the team after each failure"), with
 * when it's tried next, so they can let it go in Stripe's dashboard instead. Tries are spaced out (nextReleaseTry), so a
 * stuck hold means a few emails a day, not one every few minutes.
 */
async function tellTeamReleaseFailed(p: Payment, attempt: number, next: string | null) {
  await mailTeamAlert(
    `A card hold couldn’t be released (try ${attempt})`,
    [
      `Stripe didn’t confirm letting go of the hold for payment ${p.id} (${formatUsd(p.total_cents)}), so the learner’s card may still show it.`,
      next
        ? `It’s tried again at ${new Date(next).toUTCString()}, and you’ll hear again if that fails too. You can also cancel the payment in Stripe’s dashboard: the next try then finds it let go.`
        : "A week has passed since it was let go, so it isn’t tried again: the card’s issuer lets an uncharged hold go by itself by then. Check it in Stripe’s dashboard if the learner asks.",
    ],
    `/admin/cases/${p.id}`,
    "orders",
  ).catch((err) => console.error(`[payments] Couldn't tell our team about the hold for payment ${p.id}.`, err));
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
      // Given back the recorded way, and our team hears what came of it (logic audit 2026-12-18, #1).
      const at = await giveBackCard(await stripe.paymentIntents.retrieve(intentId), p.id, "let-go");
      await mailTeamAlert(
        "A hold was charged after all, and is going back",
        [`Payment ${p.id} was to be let go, but Stripe had charged it (a confirm whose answer was lost, most likely), so the charge is going back. ${await giveBackState(at)}`],
        `/admin/cases/${at ?? p.id}`,
        "orders",
      ).catch(() => {});
      return false;
    }
    console.error(`[payments] The hold for payment ${p.id} couldn't be let go at Stripe; trying again later.`, err);
    return true;
  }
}

/**
 * Holds Stripe didn't confirm letting go, tried again by the timer when their next try is due (release_retry_at,
 * nextReleaseTry), for a week (a card's issuer lets one go by then).
 */
export async function retryReleases(paymentId?: string) {
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const due = await all<Payment>(
    `SELECT * FROM payments WHERE status = 'released' AND release_retry_at IS NOT NULL AND release_retry_at <= ? AND released_at > ?${paymentId ? " AND id = ?" : ""}
      ORDER BY release_retry_at LIMIT 20`,
    nowIso(), week, ...(paymentId ? [paymentId] : []),
  );
  for (const p of due) {
    if (timeUp()) break;
    const again = await cancelHold(p);
    // Past a week, the issuer has let it go by itself, so it isn't tried again.
    const next = again ? nextReleaseTry(p.released_at!) : null;
    const last = !!next && Date.parse(next) - Date.parse(p.released_at!) > 7 * 86_400_000;
    await run("UPDATE payments SET release_retry_at = ? WHERE id = ?", last ? null : next, p.id);
    if (again) await tellTeamReleaseFailed(p, await releaseTries(p), last ? null : next);
  }
  // Past a week: the issuer has let it go by itself.
  await run(
    `UPDATE payments SET release_retry_at = NULL WHERE status = 'released' AND release_retry_at IS NOT NULL AND released_at <= ?${paymentId ? " AND id = ?" : ""}`,
    week, ...(paymentId ? [paymentId] : []),
  );
}

/** Which try this was for a hold being let go, counted from our team's emails about it (each failed try sends one). */
async function releaseTries(p: Payment) {
  const sent = await one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM email_log WHERE subject LIKE ? AND body LIKE ? AND created_at >= ?",
    "A card hold couldn’t be released%", `%payment ${p.id} %`, p.released_at!,
  );
  return Number(sent?.n ?? 0) + 1;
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
/**
 * Gives `cents` of a payment back at Stripe. Stripe's id for the refund (re_…), kept with it as its transaction number
 * (the user, 2026-12-15: "make sure every transaction has the order number/transaction number recorded"); null in
 * test mode, where no money moves.
 */
/** Why our team can't refund a tutorial bought in the iPhone app. */
export const APPLE_REFUND_WORDS =
  "This was bought in the iPhone app, so only Apple can refund it: ask the learner to request a refund at reportaproblem.apple.com. If Apple refunds it, it leaves their library and the artist isn’t paid for it.";

async function refundAtStripe(p: Payment, cents: number, key: string, again = false, byApple = false): Promise<string | null> {
  // Bought in the iPhone app: Apple refunds it itself, and tells us (app-tutorials.appleRefunded); nothing else can.
  if (p.provider === "apple") {
    if (!byApple) throw new Error(APPLE_REFUND_WORDS);
    return null;
  }
  if (p.provider === "stripe" && p.provider_ref?.startsWith("pi:")) {
    if (!stripe) throw new Error("Stripe isn't set up here.");
    const intentId = p.provider_ref.slice(3);
    if (again) {
      const made = (await stripe.refunds.list({ payment_intent: intentId, limit: 100 })).data.find((r) => r.metadata?.key === key);
      if (made && made.status !== "failed" && made.status !== "canceled") return made.id;
    }
    const r = await stripe.refunds.create({ payment_intent: intentId, amount: cents, metadata: { key, payment_id: p.id } }, { idempotencyKey: key });
    if (r.status === "failed" || r.status === "canceled") throw new Error(`Stripe’s refund ${r.status}${r.failure_reason ? `: ${r.failure_reason}` : ""}.`);
    return r.id;
  }
  if (p.provider === "paypal") throw new Error("A PayPal payment from before 2026-12-12: refund it in PayPal.");
  // Test mode: a payment whose reference says so fails, so the retries can be tried (scripts and e2e tests only).
  if (p.provider === "test" && p.provider_ref === "test-refund-fails") throw new Error("The refund was declined (test payment).");
  return null;
}

/** The email a learner gets once their refund has gone through (refundPayment): what it was for, and what came back. */
export type RefundMail = "learner_cancelled" | "no_show" | "missed_both";

/** Minutes between tries of a refund Stripe didn't take: each run of the timer (every 5 minutes). */
const REFUND_RETRY_MINUTES = 4;
/** After this many failed tries our team is emailed (and reminded daily after that: lib/team-reminders.ts). */
export const REFUND_ALERT_TRIES = 3;
/**
 * SQL, true when the learner's bank disputed the payment `paymentCol` names in a way that stops Stripe refunding it
 * (logic audit 2026-12-18): a dispute still open, or one the bank decided by taking the money back. Not an inquiry
 * (warning_*): Stripe still takes refunds then. A refund owed on it waits (retryRefunds).
 */
export const REFUND_BLOCKED_SQL = (paymentCol: string) =>
  `EXISTS (SELECT 1 FROM disputes d WHERE d.payment_id = ${paymentCol} AND (d.outcome = 'lost' OR (d.outcome IS NULL AND d.status IN ('needs_response', 'under_review'))))`;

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
  opts: { amountCents?: number; memo?: string; fault?: RefundFault; mail?: RefundMail; byApple?: boolean } = {},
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
  let stripeRef: string | null = null;
  if (cents > 0) {
    try {
      stripeRef = await refundAtStripe(p, cents, `refund-${p.id}-${p.refunded_cents}-${cents}`, owed.attempts > 0, opts.byApple);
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
    // All of the artist's share goes back, and with it the GST/HST on our fees taken from it (giveBackFeeTax).
    const at = earning && earning > now ? earning : now;
    const reversed = artistCents > 0 ? artistCents + (p.transfer_ref ? 0 : await giveBackFeeTax(p, at)) : 0;
    if (reversed > 0) {
      await run(
        "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at) VALUES (?, ?, ?, 'reversal', ?, ?, ?)",
        newId(), p.expert_id, p.id, -reversed, opts.memo ?? `Refund: ${reason}`, at,
      );
    }
    // A booking that ends with nothing to send: marked done so it never waits for a payout.
    if (await shareLeft(p.id) <= 0) await run("UPDATE payments SET transfer_ref = COALESCE(transfer_ref, 'none') WHERE id = ?", p.id);
    // Kept as a record even when nothing went back (a late cancel of a free session, say). All of the artist's share goes
    // back, so all of a registered artist's own GST/HST does too.
    if (cents > 0) {
      const artistTax = Math.min(cents, await refundArtistTax(p, artistCents, artistCents));
      // A session's refund that leaves Blurbule a fee (a learner's cancellation, or nobody joining): the fee has our tax
      // in it at the rates the learner paid, as booking-rules worked the refund out (keptFeeTax).
      const kept = p.kind === "live" ? p.total_cents - p.refunded_cents - cents : 0;
      const fee = kept > 0 ? await keptFeeTax(p, kept) : null;
      const taxBack = fee ? fee.back : await refundTax(p, cents, artistTax);
      await run(
        "INSERT INTO refunds (id, payment_id, amount_cents, artist_cents, reason, fault, created_at, tax_cents, provider_ref, artist_tax_cents, ptax_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        newId(), p.id, cents, reversed, reason, opts.fault ?? null, now, taxBack, stripeRef, artistTax, fee ? fee.ptaxBack : await refundPtax(p, taxBack),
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
 * Blurbule's GST/HST part of a refund of `cents` of a payment, `artistTax` of it being a registered artist's own
 * (refundArtistTax): the same share of what's left of its tax as of what's left of the payment before theirs
 * (sales-tax.taxInRefund; for a first refund, the payment's own share), and all that's left of the tax when the last of
 * the payment goes back. Read inside the refund's transaction, before it's recorded.
 */
async function refundTax(p: Payment, cents: number, artistTax = 0) {
  if (!(p.tax_cents > 0)) return 0;
  const before = (await one<{ t: number; a: number; c: number }>(
    "SELECT COALESCE(SUM(tax_cents), 0) AS t, COALESCE(SUM(artist_tax_cents), 0) AS a, COALESCE(SUM(amount_cents), 0) AS c FROM refunds WHERE payment_id = ?",
    p.id,
  ))!;
  const left = Math.max(0, p.tax_cents - Number(before.t));
  const refunded = Number(before.c);
  if (refunded + cents >= p.total_cents) return left;
  // What's left of the payment, less what's left of a registered artist's own GST/HST: after a refund that kept a fee,
  // that's the fee with our tax on it (keptFeeTax), so a refund of some of it gives back the same part of that tax.
  const leftTotal = p.total_cents - refunded - Math.max(0, p.tax_artist_cents - Number(before.a));
  return Math.min(left, taxInRefund(left, cents - artistTax, leftTotal));
}

/**
 * Our tax that goes back with a session's refund leaving Blurbule `keptCents` of the payment (refundPayment: a
 * cancellation fee, or the fees kept when nobody joined, with our tax on them at the rates the learner paid,
 * sales-tax.taxInKept; the user, 2026-12-20): all we charged, less the tax in what's kept and what earlier refunds gave
 * back. Less than none when the fee's tax is more than we charged on our own fees (an artist who charges their own
 * GST/HST, whose all goes back, or one in Canada too small to charge it): the tax reports count it as ours then. The
 * province's own (QST) apart, the same way. Read inside the refund's transaction, before it's recorded.
 */
async function keptFeeTax(p: Payment, keptCents: number) {
  const before = (await one<{ t: number; pt: number }>(
    "SELECT COALESCE(SUM(tax_cents), 0) AS t, COALESCE(SUM(ptax_cents), 0) AS pt FROM refunds WHERE payment_id = ?",
    p.id,
  ))!;
  const k = taxInKept(p, keptCents);
  return {
    back: p.tax_cents - k.gst - k.ptax - Number(before.t),
    ptaxBack: Number(p.ptax_cents ?? 0) - k.ptax - Number(before.pt),
  };
}

/**
 * The provincial part (QST, PST or RST) of `taxBack`, the sales tax a refund gives back (refundTax): the same part of it
 * as of the payment's tax, and all that's left of it with the last of the tax (sales-tax.ptaxInRefund). Read inside the
 * refund's transaction, before it's recorded.
 */
async function refundPtax(p: Payment, taxBack: number) {
  if (!(Number(p.ptax_cents) > 0) || taxBack <= 0) return 0;
  const back = (await one<{ t: number; pt: number }>(
    "SELECT COALESCE(SUM(tax_cents), 0) AS t, COALESCE(SUM(ptax_cents), 0) AS pt FROM refunds WHERE payment_id = ?",
    p.id,
  ))!;
  return ptaxInRefund(
    { taxCents: p.tax_cents, ptaxCents: Number(p.ptax_cents), ptaxBackCents: Number(back.pt), taxLeftCents: Math.max(0, p.tax_cents - Number(back.t)) },
    taxBack,
  );
}

/**
 * What of a registered artist's own GST/HST goes back with a refund taking `artistCents` of the `shareLeftCents` left of
 * their share (sales-tax.artistTaxInRefund): all that's left of it with all of their share, else the same part. Read
 * inside the refund's transaction, before it's recorded.
 */
async function refundArtistTax(p: Payment, artistCents: number, shareLeftCents: number) {
  if (!(p.tax_artist_cents > 0) || artistCents <= 0) return 0;
  const back = Number((await one<{ c: number }>("SELECT COALESCE(SUM(artist_tax_cents), 0) AS c FROM refunds WHERE payment_id = ?", p.id))!.c);
  return artistTaxInRefund(Math.max(0, p.tax_artist_cents - back), artistCents, shareLeftCents);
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
 * it fails. The ones waiting longest go first, so a few that keep failing (an old PayPal payment, say) can't hold the
 * rest back (logic audit 2026-12-18). Not one whose learner's bank disputed the payment (REFUND_BLOCKED_SQL): it
 * waits, and is tried again if the bank decides for Blurbule.
 */
export async function retryRefunds(paymentId?: string) {
  const due = await all<{ payment_id: string; amount_cents: number | null; reason: string; memo: string | null; fault: RefundFault | null; mail: RefundMail | null }>(
    `SELECT payment_id, amount_cents, reason, memo, fault, mail FROM refund_retries rr WHERE done_at IS NULL AND next_at <= ?${paymentId ? " AND payment_id = ?" : ""}
        AND NOT ${REFUND_BLOCKED_SQL("rr.payment_id")}
      ORDER BY next_at, created_at LIMIT 20`,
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

/**
 * A refund as Stripe tells of it (the webhook: refund.created, refund.updated, refund.failed, charge.refund.updated),
 * checked against the site's records (logic audit 2026-12-18, #14). One made outside the site (in Stripe's dashboard)
 * isn't on the payment: the sale still stands here, so its artist would still be paid. One Stripe took and then failed
 * (a closed or replaced card, say) left the money with Blurbule while the site says it went back. Either way our team
 * is emailed once, with the payment's case file; nothing on the site changes by itself, as who pays for a refund is
 * theirs to choose each time (the user, 2026-12-12).
 */
export async function checkStripeRefund(r: Stripe.Refund) {
  const failed = r.status === "failed" || r.status === "canceled";
  // The site's own: made through refundAtStripe (its key in the metadata), or written down with Stripe's number.
  if (!failed && (r.metadata?.key || await one("SELECT 1 FROM refunds WHERE provider_ref = ?", r.id))) return;
  const intentId = typeof r.payment_intent === "string" ? r.payment_intent : r.payment_intent?.id;
  const p = intentId ? await one<Payment>("SELECT * FROM payments WHERE provider_ref = ? ORDER BY created_at LIMIT 1", `pi:${intentId}`) : undefined;
  const id = await claimReminder({ kind: "team", refId: p?.id ?? r.id, userId: "team", step: `${failed ? "refund-failed" : "refund-outside"}:${r.id}` });
  if (!id) return;
  const what = p ? await describePayment(p) : `a card payment the site can’t match (Stripe’s ${intentId ?? r.id})`;
  await mailTeamAlert(
    failed ? `A refund failed after Stripe took it: ${formatUsd(r.amount)}` : `A refund was made outside the site: ${formatUsd(r.amount)}`,
    failed
      ? [
          `Stripe took a refund of ${formatUsd(r.amount)} on ${what}, then it ${r.status === "canceled" ? "was cancelled" : "failed"}${r.failure_reason ? ` (${r.failure_reason.replace(/_/g, " ")})` : ""}. The money is back in Blurbule’s Stripe balance, but the site still shows it refunded, and the learner was told it was.`,
          "Reach the learner for another way to pay it back.",
        ]
      : [
          `A refund of ${formatUsd(r.amount)} on ${what} was made outside the site, in Stripe’s dashboard most likely (Stripe’s number: ${r.id}). The site doesn’t show it: the sale still stands here, so its artist would still be paid, and the learner keeps what they bought.`,
          "Don’t refund it again from the site, as that would send the money back a second time. Decide who pays for it, and stop the artist’s payment for it if it’s theirs to pay.",
        ],
    p ? `/admin/cases/${p.id}` : "/admin/cases",
    "orders",
    { ref: p?.id, reminder: id },
  ).catch(() => false);
  await forgetUnsent(id);
}

/**
 * Stripe's early fraud warning (radar.early_fraud_warning.created): the bank of the card that paid says the payment may
 * be fraud, often days before it becomes a bank dispute. Our team is emailed at once, while refunding still costs only
 * the card processing fee rather than the bank's dispute fees (money audit 2026-12-19); the site decides nothing by
 * itself (the user, 2026-12-13: "the site should not make decisions by itself - anything urgent we should be sent
 * reminders!"). Once a warning per payment. Not one Stripe says needs nothing: refunded in full or disputed already.
 */
export async function noticeFraudWarning(w: Stripe.Radar.EarlyFraudWarning) {
  if (!w.actionable) return;
  const intentId = typeof w.payment_intent === "string" ? w.payment_intent : w.payment_intent?.id;
  const p = intentId ? await one<Payment>("SELECT * FROM payments WHERE provider_ref = ? ORDER BY created_at LIMIT 1", `pi:${intentId}`) : undefined;
  const id = await claimReminder({ kind: "team", refId: p?.id ?? w.id, userId: "team", step: `fraud-warning:${w.id}` });
  if (!id) return;
  const what = p ? await describePayment(p) : `a card payment the site can’t match (Stripe’s ${intentId ?? (typeof w.charge === "string" ? w.charge : w.charge.id)})`;
  const paid = !!p?.transfer_ref && p.transfer_ref !== "none";
  await mailTeamAlert(
    `A payment may be fraud${p ? `: ${formatUsd(p.total_cents)}` : ""}`,
    [
      `The bank of the card that paid for ${what} has told Stripe the payment may be fraud (${w.fraud_type.replace(/_/g, " ")}). Warnings like this often become bank disputes, which cost Blurbule ${formatUsd(DISPUTE_FEE_CENTS)}, or ${formatUsd(DISPUTE_FEE_CENTS * 2)} when one is answered and lost.`,
      "Refunding it now costs only the card processing fee, and a refunded payment can’t be disputed. Open the case to decide: refund it from the site, and choose who pays.",
      // A learner's purchase has an artist's share; an artist's own payment (settle, spots, check) doesn't.
      ...(p?.kind === "video" || p?.kind === "live" ? [paid ? "Its artist has been paid for it already." : "Its artist hasn’t been paid for it yet: a refund now means they won’t be."] : []),
    ],
    p ? `/admin/cases/${p.id}` : "/admin/cases",
    "orders",
    { ref: p?.id, reminder: id },
  ).catch(() => false);
  await forgetUnsent(id);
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
  input: {
    amountCents: number; artistCents: number; reason: string; adminId: string | null; removeAccess: boolean; artistFault?: boolean; artistNote?: string; fault?: RefundFault;
    /** A paragraph for the learner's refund email, saying why. */
    learnerNote?: string;
    /** Many refunds at once (legal-removal.ts): no notice to the artist for each, and their card charged once, after them all. */
    batch?: boolean;
  },
): Promise<{ ok: true; cents: number } | { error: string }> {
  let p = await getPayment(paymentId);
  if (!p || p.status !== "paid" || p.kind === "settle") return { error: "This payment can’t be refunded: it isn’t a completed sale." };
  // Bought in the iPhone app: Apple took the money, and only Apple can give it back (lib/app-tutorials.ts).
  if (p.provider === "apple") return { error: APPLE_REFUND_WORDS };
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
  // Before they're paid, only what's left of their share can be kept back; after, they can owe up to what they were sent:
  // their share, less the GST/HST on our fees taken from it (applyArtistFeeTax) and what earlier refunds took back.
  const most = sent
    ? Math.max(
        0,
        p.expert_net_cents + p.tax_artist_cents - (p.expert_tax_cents ?? 0) -
          (await one<{ c: number }>("SELECT COALESCE(SUM(artist_cents), 0) AS c FROM refunds WHERE payment_id = ?", p.id))!.c,
      )
    : await artistShareLeft(p);
  const artistCents = Math.min(Math.max(0, Math.round(input.artistCents)), cents, most);
  const reason = input.reason.trim().slice(0, 300);
  if (!reason) return { error: "Say why, for the records." };
  let stripeRef: string | null = null;
  try {
    // Keyed on what was refunded when this started, not on the amount: two refunds begun from the same point (two windows
    // open, say) are one at Stripe, which refuses a second of another amount, so none goes back without being written
    // down (logic audit 2026-12-18, #13).
    if (p.provider !== "test") stripeRef = await refundAtStripe(p, cents, `staff-refund-${p.id}-${p.refunded_cents}`);
  } catch (err) {
    console.error(`[payments] Staff refund of payment ${p.id} failed.`, err);
    // Not "or refund it in Stripe's dashboard": a refund made there isn't on the site's records (logic audit 2026-12-18, #14).
    return { error: p.provider === "paypal" ? "This was paid with PayPal, before Blurbule stopped taking it: refund it in PayPal’s dashboard." : "Stripe didn’t accept the refund, so nothing changed. Refresh the page and try again in a few minutes." };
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
    // All of what's left of their share, before it was sent: the GST/HST on our fees taken from it goes back too
    // (giveBackFeeTax), and the reversal takes it with the rest, so they lose what they had of the sale and no more.
    const at = sent || !earning || earning < now ? now : earning;
    const reversed = artistCents + (!sent && artistCents > 0 && artistCents >= most ? await giveBackFeeTax(pay, at) : 0);
    if (reversed > 0) {
      await run(
        "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at) VALUES (?, ?, ?, 'reversal', ?, ?, ?)",
        newId(), p.expert_id, p.id, -reversed,
        sent ? `A learner was refunded for ${sale} after you were paid` : `A learner was refunded for ${sale}`,
        at,
      );
    }
    if (!sent && await shareLeft(p.id) <= 0) await run("UPDATE payments SET transfer_ref = COALESCE(transfer_ref, 'none') WHERE id = ?", p.id);
    // What the artist pays of it takes the same part of a registered artist's own GST/HST back with it.
    const artistTax = Math.min(cents, await refundArtistTax(pay, artistCents, most));
    const taxBack = await refundTax(pay, cents, artistTax);
    await run(
      "INSERT INTO refunds (id, payment_id, amount_cents, artist_cents, reason, admin_id, removed_access, fault, created_at, tax_cents, provider_ref, artist_tax_cents, ptax_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      newId(), p.id, cents, reversed, reason, input.adminId, input.removeAccess && p.kind === "video" ? 1 : 0, input.fault ?? (input.artistFault ? "artist" : null), now,
      taxBack, stripeRef, artistTax, await refundPtax(pay, taxBack),
    );
    if (input.removeAccess && p.kind === "video") await run("DELETE FROM purchases WHERE payment_id = ?", p.id);
    return true;
  });
  if (!recorded) return { error: "This payment changed while you were refunding it, so nothing more was recorded. Refresh the page to see where it stands." };
  // Their fault, and everything went back: the card fee on the sale is theirs to pay too.
  const fee = input.artistFault && full ? processingFee(p.total_cents) : 0;
  // With GST/HST on it for an artist who lives in Canada (chargeArtistFee).
  const feeGst = await feeTax(p.expert_id, fee);
  if (fee > 0) await chargeArtistFee(p.expert_id, { key: `refund-fee:${p.id}`, cents: fee, memo: `Card processing fee: a learner was refunded for ${sale}, and it was your fault`, paymentId: p.id, fee: "card" }, { collect: !input.batch });
  else if (sent && artistCents > 0 && !input.batch) await collectArtistDebt(p.expert_id).catch((err) => console.error(`[payments] Charging artist ${p.expert_id}'s card failed.`, err));
  await mailRefund(p.id, cents, input.learnerNote).catch((err) => console.error(`[payments] Couldn't send the refund email for payment ${p.id}.`, err));
  if ((artistCents > 0 || fee > 0) && !input.batch) {
    await notifyPayout(p.expert_id, {
      title: sent ? `You owe ${formatUsd(artistCents + fee + feeGst)} for a refund` : `${formatUsd(artistCents)} of a sale won’t be paid, after a refund`,
      body: sent
        ? `A learner was refunded for ${sale} after you were paid, so ${formatUsd(artistCents + fee + feeGst)} is charged to your card (or comes off your next payouts)${feeGst ? `, with ${formatUsd(feeGst)} in taxes on the card processing fee` : ""}.`
        : `A learner was refunded for ${sale}, so ${formatUsd(artistCents)} of your share isn’t sent${fee ? `, and the ${formatUsd(fee)} card processing fee${feeGst ? ` and ${formatUsd(feeGst)} in taxes on it are` : " is"} charged to your card` : ""}.${input.artistNote ? ` ${input.artistNote}` : ""}`,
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
