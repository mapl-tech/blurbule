// The numbers behind the live-session rules (see the rules at the top of bookings.ts) and the payment rules. Kept free of
// imports other than the fee rules, so emails and pages can quote them without pulling in the booking code.
import { processingFee, withCardFee } from "./money";

/** Anyone can move a booking only while it's more than this far off; after that it can only be cancelled. */
export const CUTOFF_HOURS = 24;
/** How many times an artist can move one booking. */
export const MAX_ARTIST_MOVES = 1;
/**
 * Each step of moving a session when the artist can't make it (the user, 2026-12-12: 24 hours each): the learner sends
 * the times they're free, then the artist picks one. Never past CUTOFF_HOURS before the session.
 */
export const MOVE_ANSWER_HOURS = 24;
/**
 * Cancelling (the user, 2026-12-12): either side can cancel only more than CUTOFF_HOURS before the session ("less than
 * 24h cancelation is not an option"), and pays a cancellation fee: CANCEL_PERCENT of the session's listed price, plus
 * what the card payment cost (Stripe's fee, which isn't given back), never the service fee. A learner who cancels gets
 * the rest back and the artist isn't paid; an artist who cancels owes the fee, and the learner gets everything back.
 * Within CUTOFF_HOURS a learner who can't make it isn't refunded: the session goes ahead as a recording for them (below).
 */
export const CANCEL_PERCENT = 20;
/**
 * The no-show fee (the user, 2026-12-12: "the fee charged is refered to as a no-show fee"): an artist who doesn't join
 * owes NO_SHOW_FEE_PERCENT of the session's listed price, plus the card payment's cost, and the learner gets everything
 * back.
 *
 * A learner who can't make it within CUTOFF_HOURS of the start, or doesn't join within JOIN_GRACE_MINUTES (the user,
 * 2026-12-13): the artist carries on and records the session, and the learner keeps the recording ("it just wouldn't be
 * a live session"). No refund and no cancellation fee; the artist is paid in full after the learner's REPORT_HOURS.
 */
export const NO_SHOW_FEE_PERCENT = 50;
/** A session's payment: its listed price and what the learner paid in all, with the GST/HST in that (none outside Canada). */
type Priced = { price_cents: number; total_cents: number; tax_cents?: number };
/**
 * What goes back to a learner when `keepCents` of what they paid before tax is kept: the rest, and the GST/HST on it in
 * proportion (lib/sales-tax.ts; the same share of the tax as of the payment, so the tax part of any refund is
 * sales-tax.taxInRefund of it).
 */
const backWithTax = (p: Priced, keepCents: number) => {
  const tax = p.tax_cents ?? 0;
  const pre = p.total_cents - tax;
  const back = Math.max(0, pre - keepCents);
  return back + (pre > 0 && tax > 0 ? Math.round((tax * back) / pre) : 0);
};
/**
 * A fee an artist owes: its share of the price and the card payment's cost (total), and what their saved card is really
 * charged for it (charged: what charging a card costs added, money.withCardFee), which they're shown up front (the user,
 * 2026-12-15: "Show the real amount up front"). Only `total` comes off their payouts when the card can't be charged.
 */
const feeOf = (p: Priced, percent: number) => {
  const share = Math.round((p.price_cents * percent) / 100);
  const card = processingFee(p.total_cents);
  return { share, card, total: share + card, charged: withCardFee(share + card) };
};
/** The cancellation fee on a session, in cents: its share of the price, and the card payment's cost. $12.38 on $50, charged as $13.17. */
export const cancelFee = (p: Priced) => feeOf(p, CANCEL_PERCENT);
/** The no-show fee an artist owes when they don't join, in cents. $27.38 on $50, charged as $28.75. */
export const noShowFee = (p: Priced) => feeOf(p, NO_SHOW_FEE_PERCENT);
/** What a learner who cancels gets back: everything they paid, less the cancellation fee. $43.81 of $56.19. */
export const learnerCancelRefund = (p: Priced) => backWithTax(p, cancelFee(p).total);
/**
 * What a learner gets back when neither of them joins (the user, 2026-12-13): what they paid, less the card payment's
 * cost ("the fee it takes to send the money back") and the service fee they paid. The artist isn't paid and owes
 * nothing. $48.81 of $56.19 on a $50 session.
 */
export const missedByBothRefund = (p: Priced & { user_fee_cents: number }) =>
  backWithTax(p, processingFee(p.total_cents) + p.user_fee_cents);
/**
 * How long after a session starts both people have to join (the user, 2026-12-12: 15 minutes, was 10). An artist who
 * isn't there by then has missed it. A learner who isn't gets the session as a recording (the user, 2026-12-13): the
 * artist carries on until the look is finished, and the learner can't come in after this.
 */
export const JOIN_GRACE_MINUTES = 15;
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
