// The numbers behind the live-session rules (see the rules at the top of bookings.ts) and the payment rules. Kept free of
// imports other than the fee and tax rules, so emails and pages can quote them without pulling in the booking code.
import { EXPERT_FEE_RATE, LEARNER_FEE_RATE, atNewPrices, processingFee, withCardFee } from "./money";
import { taxOnFee, type PaidRates } from "./sales-tax";

/**
 * Anyone can move a booking only while it's more than this far off. Cancelling is allowed either side of it, by different
 * rules (below; the user, 2026-12-16: "allow learners and artists to cancel within 24h").
 */
export const CUTOFF_HOURS = 24;
/** How many times an artist can move one booking. */
export const MAX_ARTIST_MOVES = 1;
/**
 * Each step of moving a session when the artist can't make it (the user, 2026-12-12: 24 hours each): the learner sends
 * the times they're free, then the artist picks one. Never past CUTOFF_HOURS before the session.
 */
export const MOVE_ANSWER_HOURS = 24;
/**
 * Cancelling a confirmed session (the user, 2026-12-12, 2026-12-15 and 2026-12-16):
 * - A learner, more than CUTOFF_HOURS before: they pay a cancellation fee (learnerCancelFee: their own platform fee and
 *   what the card payment cost, Stripe's fee, which it doesn't give back, with the taxes on them) and get the rest back
 *   (the user, 2026-12-19:
 *   "if the learner cancels more than 24h before, they get everything back but lose the platform fee, card processing fee
 *   and associated taxes, rest is refunded"; it was CANCEL_PERCENT of the price as well). The artist isn't paid.
 * - A learner, within CUTOFF_HOURS, chooses (the user, 2026-12-19: "if they cancel 24h before they owe 20% session fee +
 *   others (just like an artist)"; they can still have it recorded instead, and "blurbule keeps" the 20%): cancel, and
 *   pay the late cancellation fee (learnerLateCancelFee: CANCEL_PERCENT of the price and the card payment's cost, with
 *   the taxes on them, not their platform fee), the artist not paid; or have it recorded, with no refund (below).
 * - An artist, more than CUTOFF_HOURS before: the learner gets everything back, and the artist pays what refunding them
 *   costs Blurbule (artistCancelFee: the card payment's cost; the user, 2026-12-16: "the artist should be charged any
 *   extra costs we incur plus taxes and fee for charging their card").
 * - An artist, within CUTOFF_HOURS (allowed, but discouraged): the learner gets everything back, and the artist pays the
 *   late cancellation fee (artistLateCancelFee: CANCEL_PERCENT of the price and the card payment's cost, no platform fee;
 *   the user, 2026-12-16: "charged 20% cancellation fee on the session price (+payment processing +applicable taxes)").
 * An artist who lives in Canada pays GST/HST on their fee (payments.chargeArtistFee), and their card is charged what
 * charging it costs on top (money.withCardFee).
 */
export const CANCEL_PERCENT = 20;
/**
 * What a learner who cancels more than CUTOFF_HOURS before, or misses a session neither joins, loses besides the card
 * payment's cost: a share of the artist's price (the user, 2026-12-24: "10% of the artist's price ($3) plus the card
 * fee"; it was the learner's own platform fee, 10% of the price then too), the same in the app and on the website.
 */
export const LEARNER_CANCEL_PERCENT = 10;
/**
 * The two learner cancellation fees as learners read them, as shares of the price they see, which has a third added to
 * the artist's price (money.ts; the user, 2026-12-24: "7.5% of the session's price wording"): 10% of the artist's price is
 * 7.5% of it, and 20% (CANCEL_PERCENT, within CUTOFF_HOURS) is 15%. Artists read theirs as shares of their own price.
 */
export const LEARNER_EARLY_FEE_WORDS = "7.5% of the session’s price";
export const LEARNER_LATE_FEE_WORDS = "15% of the session’s price";
/**
 * A learner's cancellation fees in words for one booking, by the prices it was paid at: a booking paid before 2026-12-24
 * keeps the rules it was booked under (CANCEL_POLICY_VERSION 2026-12-19b: their 10% platform fee early or when neither
 * joins, 20% of the price late), which learnerCancelFee and missedByBothRefund still apply to it. With no payment, today's.
 */
export function learnerFeeWords(p?: { user_fee_cents: number; price_cents: number } | null) {
  return !p || atNewPrices(p.user_fee_cents, p.price_cents)
    ? { early: LEARNER_EARLY_FEE_WORDS, late: LEARNER_LATE_FEE_WORDS, missed: LEARNER_EARLY_FEE_WORDS }
    : { early: "the 10% platform fee", late: `${CANCEL_PERCENT}% of the session price`, missed: "the platform fee" };
}
/** The platform fee each side pays, as a percentage of the price (money.ts): part of a learner's cancellation fee. */
export const LEARNER_SERVICE_PERCENT = Math.round(LEARNER_FEE_RATE * 100);
export const ARTIST_SERVICE_PERCENT = Math.round(EXPERT_FEE_RATE * 100);
/*
 * The no-show fee (the user, 2026-12-12: "the fee charged is refered to as a no-show fee"): an artist who doesn't join
 * a session the learner joins is treated as if they'd cancelled within CUTOFF_HOURS (the user, 2026-12-18: "artist no
 * show is treated like they canceled within 24h"; it was 50% of the price and their platform fee): the learner gets
 * everything back, and the artist owes noShowFee, the same as the late cancellation fee.
 *
 * A learner who can't make it within CUTOFF_HOURS of the start and has it recorded instead of cancelling (cantMakeIt), or
 * doesn't join within JOIN_GRACE_MINUTES (the user, 2026-12-13): the artist carries on and records the session, and the learner keeps the recording ("it just wouldn't be
 * a live session"). No refund and no cancellation fee; the artist is paid in full after the learner's REPORT_HOURS. If
 * no recording was saved at all, it's as if neither joined (the user, late 2026-12-15): missedByBothRefund.
 */
/**
 * A session's payment: its listed price and what the learner paid in all, with the GST/HST in that (none outside Canada):
 * Blurbule's, and a registered artist's own on top of their price (option B).
 */
type Priced = { price_cents: number; total_cents: number; tax_cents?: number; tax_artist_cents?: number } & PaidRates;
/** With the platform fees each side paid on it: the learner's on top of the price, the artist's taken from it. */
type WithFees = Priced & { user_fee_cents: number; expert_fee_cents: number };
/**
 * What goes back to a learner when Blurbule keeps a fee of `keepCents` (before tax) of what they paid: all the rest,
 * less our tax on the fee at the rates they paid (sales-tax.taxOnFee), the same for every learner whoever the artist is
 * (the user, 2026-12-20). A registered artist's own GST/HST all goes back: they aren't paid for a sale refunded this
 * way. payments.refundPayment records the tax the same way (sales-tax.taxInKept).
 */
const backWithTax = (p: Priced, keepCents: number) => Math.max(0, p.total_cents - keepCents - taxOnFee(p, keepCents).total);
/**
 * A fee: its share of the price, the payer's own platform fee, and the card payment's cost (total), and what an artist's
 * saved card is really charged for it (charged: what charging a card costs added, money.withCardFee), which they're
 * shown up front (the user, 2026-12-15: "Show the real amount up front"). Only `total` comes off their payouts when the
 * card can't be charged.
 */
const feeOf = (p: Priced, percent: number, serviceCents: number) => {
  const share = Math.round((p.price_cents * percent) / 100);
  const card = processingFee(p.total_cents);
  const total = share + serviceCents + card;
  return { share, service: serviceCents, card, total, charged: withCardFee(total) };
};
/**
 * What Blurbule keeps of the price when a learner cancels early or neither joins: LEARNER_CANCEL_PERCENT of the artist's
 * price, never more than what was added to it for the learner (all of it, on a payment made when that was 10%).
 */
const learnerKeep = (p: Priced & { user_fee_cents: number }) =>
  // 7.5% of the price they saw, which LEARNER_EARLY_FEE_WORDS says, to the cent; before 2026-12-24, their 10% platform fee.
  atNewPrices(p.user_fee_cents, p.price_cents)
    ? Math.min(p.user_fee_cents, Math.round(((p.price_cents + p.user_fee_cents) * 7.5) / 100))
    : p.user_fee_cents;
/**
 * What an artist who cancels more than CUTOFF_HOURS before owes, in cents: the card payment's cost, which Blurbule loses
 * refunding the learner in full. $2.38 on $50, charged as $2.79.
 */
export const artistCancelFee = (p: WithFees) => feeOf(p, 0, 0);
/** The late cancellation fee an artist owes, in cents, within CUTOFF_HOURS: 20% of the price and the card payment's cost. $12.38 on $50, charged as $13.17. */
export const artistLateCancelFee = (p: WithFees) => feeOf(p, CANCEL_PERCENT, 0);
/**
 * The no-show fee an artist owes when the learner joins and they don't, in cents: the same as the late cancellation fee
 * (the user, 2026-12-18: "artist no show is treated like they canceled within 24h"), 20% of the price and the card
 * payment's cost. $12.38 on $50, charged as $13.17.
 */
export const noShowFee = (p: WithFees) => artistLateCancelFee(p);
/**
 * The cancellation fee a learner pays more than CUTOFF_HOURS before, in cents: their 10% platform fee and the card
 * payment's cost, no share of the price (the user, 2026-12-19). $7.38 on $50, as when neither joins (missedByBothRefund).
 */
export const learnerCancelFee = (p: WithFees) => feeOf(p, 0, learnerKeep(p));
/** What a learner who cancels more than CUTOFF_HOURS before gets back: everything they paid, less their cancellation fee and the taxes on it. $48.81 of $56.19. */
export const learnerCancelRefund = (p: WithFees) => backWithTax(p, learnerCancelFee(p).total);
/**
 * The late cancellation fee a learner pays within CUTOFF_HOURS, in cents (the user, 2026-12-19: "if learner cancels
 * within 24h they lose 20% of the session price, card processing fee and taxes, they are not charged the platform fee"):
 * CANCEL_PERCENT of the price and the card payment's cost, as an artist's (artistLateCancelFee). Blurbule keeps it (the
 * user, 2026-12-19: "blurbule keeps it"); the artist isn't paid. $12.38 on $50.
 */
export const learnerLateCancelFee = (p: WithFees) => feeOf(p, CANCEL_PERCENT, 0);
/** What a learner who cancels within CUTOFF_HOURS gets back: what they paid, less the late cancellation fee and the taxes on it. $43.81 of $56.19. */
export const learnerLateCancelRefund = (p: WithFees) => backWithTax(p, learnerLateCancelFee(p).total);
/**
 * What a learner gets back when neither of them joins (the user, 2026-12-13): what they paid, less the card payment's
 * cost ("the fee it takes to send the money back") and the platform fee they paid. The artist isn't paid and owes
 * nothing. $48.81 of $56.19 on a $50 session.
 */
export const missedByBothRefund = (p: Priced & { user_fee_cents: number }) =>
  backWithTax(p, processingFee(p.total_cents) + learnerKeep(p));
/**
 * How long after a session starts both people have to join (the user, 2026-12-12: 15 minutes, was 10). An artist who
 * isn't there by then has missed it. A learner who isn't gets the session as a recording (the user, 2026-12-13): the
 * artist carries on until the look is finished, and the learner can't come in after this.
 */
export const JOIN_GRACE_MINUTES = 15;
/**
 * When a learner hasn't joined, the artist's room asks them to record the look for the learner instead, this many
 * minutes after the start (the user, 2026-12-19: "if learner doesnt show up, 14mins after the session start, the artist
 * gets a popup to record the look instead"): a minute before JOIN_GRACE_MINUTES is up.
 */
export const RECORD_PROMPT_MINUTES = 14;
/**
 * A session goes on until the look is finished (the user, 2026-12-15: "artists are obligated to finish the look even if
 * they run out of time they set for the session. and they wont be paid exra for extra time taken"): past its booked
 * end the call stays open while the artist is in it, with no limit (the user's choice), and for this long after they
 * leave, so a dropped call can come back. Then it's over. Nobody pays or is paid more for the extra time. The learner
 * can stay, and come back, while it's open; a learner left in the room on their own doesn't keep it open.
 */
export const REJOIN_MINUTES = 15;
/**
 * Kept free after every live session (the user, 2026-12-15): no session can start within this long after another of
 * the artist's ends, so one that runs over doesn't make them late for the next. Times are offered with it built in.
 */
export const GAP_MINUTES = 30;
/** Session lengths in words: "30 minutes", "1 hour", "1 hour 30 minutes", "4 hours". */
export function lengthWords(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = h ? `${h} hour${h > 1 ? "s" : ""}` : "";
  const mins = m ? `${m} minute${m > 1 ? "s" : ""}` : "";
  return [hours, mins].filter(Boolean).join(" ") || "0 minutes";
}
/** The same, short, for tables: "30 min", "1 h", "1 h 30 min". */
export function lengthShort(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ") || "0 min";
}
/** Reminders before a session, in days (the user, 2026-12-12): one 3 days before, one 1 day before. */
export const REMINDER_DAYS = [3, 1] as const;
/**
 * How long a learner has to report a problem with a tutorial they bought, or a live session they had (the user,
 * 2026-12-12): 72 hours after buying it, or after the session. With no report, the artist's share is sent then, and
 * can't be taken back.
 */
export const REPORT_HOURS = 72;
/**
 * How long an artist has to fix a tutorial our team agrees is incomplete, or not what its page described (the user,
 * 2026-12-12: 72 hours): upload a new video, then tell us it's ready, and our team checks it. Without that, the learner
 * is refunded, the artist isn't paid for the sale and owes the card payment's cost.
 */
export const FIX_HOURS = 72;
/**
 * How long an artist has to confirm a time a learner asked for (the user, 2026-12-11): a new booking, or a new time for
 * one. The learner's card is held, not charged, until they confirm; with no answer, the hold is let go and the learner
 * is asked to pick another time.
 */
export const CONFIRM_HOURS = 24;
/** How many times a learner can move one booking. */
export const MAX_RESCHEDULES = 1;
/** How far ahead a session has to start to be booked or moved to (the user, 2026-12-11: 48 hours, was 2). */
export const MIN_NOTICE_HOURS = 48;
/**
 * How far ahead learners can book, and artists set hours: this many dates, counting today (the user, 2026-12-12: "14
 * days from the current day", was 28).
 */
export const BOOKING_WINDOW_DAYS = 14;
export const PAYMENT_HOLD_MINUTES = 15;
export const JOIN_EARLY_MINUTES = 10;

const hoursAfter = (iso: string, hours: number) => new Date(Date.parse(iso) + hours * 3_600_000).toISOString();
const sooner = (x: string, y: string) => (x < y ? x : y);
/** When moving a session has to be done by: CUTOFF_HOURS before it (the user, 2026-12-12). */
export const moveCutoff = (b: { starts_at: string }) => hoursAfter(b.starts_at, -CUTOFF_HOURS);
/**
 * When the learner has to send their free times by, once the artist asks to move: MOVE_ANSWER_HOURS, and never past the
 * cutoff, so it can be much less when the artist asks close to it (the user, 2026-12-13: artists can ask until then).
 */
export const freeTimesDeadline = (b: { starts_at: string; move_asked_at: string | null }) =>
  b.move_asked_at ? sooner(hoursAfter(b.move_asked_at, MOVE_ANSWER_HOURS), moveCutoff(b)) : null;
/** When the artist has to pick one of the learner's times by: MOVE_ANSWER_HOURS, and never past the cutoff. */
export const pickDeadline = (b: { starts_at: string; free_times_at: string | null }) =>
  b.free_times_at ? sooner(hoursAfter(b.free_times_at, MOVE_ANSWER_HOURS), moveCutoff(b)) : null;
