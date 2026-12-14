import "server-only";
import { DateTime } from "luxon";
import { all, one, run, tx, newId, nowIso, parseJson } from "./db";
import {
  SESSION_HOLD,
  capturePayment,
  chargeArtist,
  createPayment,
  getPayment,
  refundPayment,
  releasePayment,
  reportWindowEnd,
} from "./payments";
import { notifyBooking, notifyPayout } from "./notifications";
import { mailLearnerCancelled, mailMissedByBoth, mailNoShowRefund } from "./mails";
import { formatUsd } from "./money";
import { cap } from "./text";
import { logEvent } from "./events";
import { claimReminder, forgetUnsent } from "./reminders";
import { timeUp } from "./job-runs";

// Live session rules (decided by the business):
// - Each expert offers one session length at one flat price.
// - The artist confirms every time a learner asks for (the user, 2026-12-11): a new booking is a request, with the full
//   amount held on the learner's card, and the artist has CONFIRM_HOURS to confirm it (charged then) or not (the hold is
//   let go and the learner chooses another time). First come, first served: a time waiting for an answer is closed to
//   everyone else.
// - Once charged, the money stays with Blurbule until the session, and the artist is told about the booking.
// - Either side can cancel only more than CUTOFF_HOURS before the session (the user, 2026-12-12: "less than 24h
//   cancelation is not an option"), and pays a cancellation fee (cancelFee): CANCEL_PERCENT of the listed price plus what
//   the card payment cost; never the service fee. A learner who cancels gets the rest back and the artist isn't paid (the
//   artist is told, but never what the learner got back). An artist who cancels owes the fee, charged to their card,
//   and the learner gets everything back. Within CUTOFF_HOURS nobody can cancel or move it.
// - A learner who can't make it within CUTOFF_HOURS (the user, 2026-12-13): the session goes ahead as a recording for them
//   (cantMakeIt tells the artist). No refund and no fee; the artist records it and is paid in full, as for any session.
// - Moving (the user, 2026-12-12): whoever can't make it picks the new time from the other's free times over the next
//   BOOKING_WINDOW_DAYS, and it moves at once; both are told, and it can't move again. Every step ends CUTOFF_HOURS
//   before the session. The learner can't make it: they pick one of the artist's open times (rescheduleBooking). The
//   artist can't make it (askToMove): the learner has MOVE_ANSWER_HOURS to send the times they're free (sendFreeTimes),
//   then the artist has MOVE_ANSWER_HOURS to pick one (pickFreeTime). No times from the learner: the session stays as
//   booked, and the artist can keep it or cancel for the fee (lapseMove). Times sent but none picked in time: it counts
//   as the artist cancelling (endMovedSession). The artist can cancel for the fee instead, within the cancel rules. The
//   learner can't cancel while the move is under way: they send their times or keep the booked time, and it's up to the
//   artist to cancel if they can't make it (the user, 2026-12-13).
// - Both have JOIN_GRACE_MINUTES after the start to join. An artist who doesn't join owes the no-show fee (noShowFee),
//   the learner gets everything back, and the artist is hidden from learners until our team shows them again
//   (hideArtist); their other booked sessions go ahead, and buyers keep their tutorials. A learner who doesn't join
//   (the user, 2026-12-13): the artist carries on and records the session for them, and is paid in full; no refund.
//   Neither joins: the learner gets back what they paid less the card fee and their service fee (missedByBothRefund),
//   and nothing happens to the artist.
// - Reminders go to both 3 and 1 days before (REMINDER_DAYS; the 3-day one only when it was booked before then).
// - The learner has REPORT_HOURS after the session to report a problem (lib/problem-reports.ts). Then the artist's share
//   is sent by Wise (lib/payouts.ts).
// - Sessions are recorded with both people's consent; the learner keeps the replay.
// - In a session the artist does a complete look on their own face while the learner watches and asks questions (the
//   learner can't follow along: they don't know the products yet). It ends at the booked time.

import {
  CONFIRM_HOURS,
  CUTOFF_HOURS,
  CANCEL_PERCENT,
  NO_SHOW_FEE_PERCENT,
  cancelFee,
  noShowFee,
  learnerCancelRefund,
  MAX_RESCHEDULES,
  MAX_ARTIST_MOVES,
  MOVE_ANSWER_HOURS,
  MIN_NOTICE_HOURS,
  BOOKING_WINDOW_DAYS,
  PAYMENT_HOLD_MINUTES,
  JOIN_EARLY_MINUTES,
  JOIN_GRACE_MINUTES,
  REMINDER_DAYS,
  REPORT_HOURS,
  missedByBothRefund,
  moveCutoff,
  freeTimesDeadline,
  pickDeadline,
} from "./booking-rules";
export { CONFIRM_HOURS, CUTOFF_HOURS, CANCEL_PERCENT, NO_SHOW_FEE_PERCENT, MAX_RESCHEDULES, MAX_ARTIST_MOVES, MOVE_ANSWER_HOURS, MIN_NOTICE_HOURS, BOOKING_WINDOW_DAYS, PAYMENT_HOLD_MINUTES, JOIN_EARLY_MINUTES, JOIN_GRACE_MINUTES };
export { moveCutoff, freeTimesDeadline, pickDeadline };

export type Booking = {
  id: string;
  expert_id: string;
  user_id: string;
  /** The look booked live; null for sessions booked before looks were taught live (2026-12-12). */
  look_id: string | null;
  starts_at: string;
  ends_at: string;
  minutes: number;
  status:
    | "pending_payment" | "requested" | "confirmed" | "completed" | "cancelled_by_user" | "cancelled_by_user_late"
    | "cancelled_by_expert" | "cancelled_by_expert_late" | "no_show_user" | "no_show_expert" | "no_show_both" | "expired" | "not_confirmed"
    | "withdrawn";
  payment_id: string | null;
  recording_consent: number;
  user_joined_at: string | null;
  expert_joined_at: string | null;
  recording_file: string | null;
  reschedules: number;
  cancelled_at: string | null;
  /** From before 2026-12-12: when our team checked the recording and released the artist's pay. */
  recording_checked_at: string | null;
  /** When the learner's REPORT_HOURS after the session ended with no problem open, and the artist's pay was let go. */
  pay_released_at: string | null;
  reminded_3d_at: string | null;
  reminded_1d_at: string | null;
  /** How many times the artist has said they can't make it (MAX_ARTIST_MOVES). */
  artist_moves: number;
  /** The artist can't make it: the learner sends the times they're free, then the artist picks one. Cleared once done. */
  move_asked_at: string | null;
  /** The times (UTC ISO starts) the learner said they're free, and when they sent them: the artist's MOVE_ANSWER_HOURS. */
  free_times: string | null;
  free_times_at: string | null;
  /** The learner sent no free times in time (or said they aren't free): the session stayed as booked. */
  move_lapsed_at: string | null;
  /** When it moved to its new time. It can't be moved again after that (the user, 2026-12-12). */
  moved_at: string | null;
  /** The learner said they can't make it, within CUTOFF_HOURS: it goes ahead as a recording for them (cantMakeIt). */
  learner_away_at: string | null;
  learner_timezone: string | null;
  artist_timezone: string | null;
  /** The cancellation rules the learner agreed to when booking (lib/booking-rules.ts), and when. */
  policy_accepted_at: string | null;
  policy_version: string | null;
  /** A request: when the learner's card was held and the artist's CONFIRM_HOURS began. */
  requested_at: string | null;
  /** From the move flow before 2026-12-12 (a new time waiting for the artist): never set now. */
  proposed_starts_at: string | null;
  proposed_ends_at: string | null;
  proposed_at: string | null;
  created_at: string;
};

/**
 * A booking's status in words, from the point of view of whoever is reading: the learner reads "Cancelled by you",
 * the artist reads "Cancelled by the learner". Anyone else (an admin) gets both sides named.
 */
export function statusLabel(status: Booking["status"], viewer: "learner" | "artist" | "other" = "other"): string {
  const learner = viewer === "learner" ? "you" : "the learner";
  const artist = viewer === "artist" ? "you" : "the artist";
  switch (status) {
    case "pending_payment": return "Awaiting payment";
    case "requested": return viewer === "learner" ? "Waiting for the artist" : viewer === "artist" ? "Needs your answer" : "Waiting for the artist";
    case "not_confirmed": return viewer === "learner" ? "Not confirmed (not charged)" : viewer === "artist" ? "Not confirmed" : "Not confirmed (hold released)";
    case "withdrawn": return viewer === "learner" ? "Withdrawn (not charged)" : "Withdrawn by the learner";
    case "confirmed": return "Confirmed";
    case "completed": return "Completed";
    case "cancelled_by_user": return viewer === "artist" ? `Cancelled by ${learner}` : `Cancelled by ${learner} (part refunded)`;
    case "cancelled_by_user_late": return viewer === "artist" ? `Cancelled late by ${learner}` : `Cancelled late by ${learner} (part refunded)`;
    case "cancelled_by_expert": return viewer === "learner" ? `Cancelled by ${artist} (refunded)` : `Cancelled by ${artist}${viewer === "other" ? " (learner refunded)" : ""}`;
    case "cancelled_by_expert_late": return viewer === "learner" ? `Cancelled late by ${artist} (refunded)` : `Cancelled late by ${artist}${viewer === "other" ? " (learner refunded)" : ""}`;
    // The learner didn't join or couldn't make it (the user, 2026-12-13): the artist recorded it for them.
    case "no_show_user": return viewer === "learner" ? "Recorded for you" : viewer === "artist" ? "Recorded for the learner" : "Learner didn’t join (recorded for them)";
    case "no_show_expert": return `${cap(artist)} didn’t join (${viewer === "learner" ? "refunded" : "learner refunded"})`;
    case "no_show_both": return viewer === "learner" ? "Neither of you joined (part refunded)" : viewer === "artist" ? "Neither of you joined" : "Neither joined (learner part refunded)";
    case "expired": return "Not paid in time";
  }
}

/** statusLabel, or while a move is under way (the artist can't make it), who's waiting for whom. */
export function bookingLabel(b: Pick<Booking, "status" | "move_asked_at" | "free_times_at">, viewer: "learner" | "artist" | "other" = "other") {
  // The artist couldn't make it and didn't pick one of the learner's times: it counts as the artist cancelling.
  if (b.status === "cancelled_by_expert" && b.move_asked_at) {
    return viewer === "learner" ? "Off: no new time picked (refunded)" : viewer === "artist" ? "Off: no new time picked" : "Artist couldn’t make it, no new time picked (learner refunded)";
  }
  if (b.status === "confirmed" && b.move_asked_at && b.free_times_at) {
    return viewer === "artist" ? "Pick a new time" : viewer === "learner" ? "Waiting for a new time" : "Artist picking a new time";
  }
  if (b.status === "confirmed" && b.move_asked_at) {
    return viewer === "learner" ? "Send your free times" : viewer === "artist" ? "Waiting for free times" : "Artist can’t make it";
  }
  return statusLabel(b.status, viewer);
}


/**
 * The times an artist isn't free: booked sessions, requests waiting for their answer, and times held while a learner
 * checks out (first come, first served). `exceptId`: a booking whose own time doesn't count (it's the one being moved).
 */
async function blockingBookings(expertId: string, fromIso: string, toIso: string, exceptId = "") {
  const holdCutoff = DateTime.utc().minus({ minutes: PAYMENT_HOLD_MINUTES }).toISO();
  return await all<{ starts_at: string; ends_at: string }>(
    `SELECT starts_at, ends_at FROM bookings
      WHERE expert_id = ? AND id != ? AND starts_at < ? AND ends_at > ?
        AND (status IN ('confirmed','requested') OR (status = 'pending_payment' AND created_at > ?))`,
    expertId, exceptId, toIso, fromIso, holdCutoff,
  );
}

/**
 * Bookable start times (UTC ISO) for an expert over the coming weeks, for a session of `minutes`: each look taught live
 * has its own length (the user, 2026-12-12), and a session being moved keeps the length it was booked for.
 */
export async function openSlots(expertId: string, minutes: number): Promise<{ startsAt: string; endsAt: string }[]> {
  const expert = await one<{ timezone: string; live_enabled: number }>(
    `SELECT u.timezone, e.live_enabled FROM users u JOIN expert_profiles e ON e.user_id = u.id WHERE u.id = ?`,
    expertId,
  );
  if (!expert?.live_enabled || !(minutes > 0)) return [];
  const len = minutes;
  const earliest = DateTime.utc().plus({ hours: MIN_NOTICE_HOURS });
  const startDay = DateTime.now().setZone(expert.timezone).startOf("day");
  const lastDay = startDay.plus({ days: BOOKING_WINDOW_DAYS });
  // The dates the artist has said they're free, in their own time zone.
  const windows = await all<{ date: string; start_min: number; end_min: number }>(
    "SELECT date, start_min, end_min FROM available_hours WHERE expert_id = ? AND date >= ? AND date < ? ORDER BY date, start_min",
    expertId, startDay.toISODate(), lastDay.toISODate(),
  );
  if (!windows.length) return [];
  const busy = (await blockingBookings(expertId, startDay.toUTC().toISO()!, lastDay.toUTC().toISO()!)).map((b) => ({
    s: Date.parse(b.starts_at),
    e: Date.parse(b.ends_at),
  }));

  const slots: { startsAt: string; endsAt: string }[] = [];
  for (const w of windows) {
    const day = DateTime.fromISO(w.date, { zone: expert.timezone });
    for (let m = w.start_min; m + len <= w.end_min; m += len) {
      // Clock time on that date, so a daylight-saving change that day doesn't move the slot.
      const start = day.set({ hour: Math.floor(m / 60), minute: m % 60 });
      const end = start.plus({ minutes: len });
      if (start < earliest) continue;
      const s = start.toMillis();
      const e = end.toMillis();
      if (busy.some((b) => s < b.e && e > b.s)) continue;
      slots.push({ startsAt: start.toUTC().toISO()!, endsAt: end.toUTC().toISO()! });
    }
  }
  return slots.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export class BookingError extends Error {}

/**
 * A look learners can book live now (the user, 2026-12-12: sessions are booked for a look, at its own length and price):
 * on sale live, its artist taking live sessions and not hidden. Undefined otherwise.
 */
export async function liveLook(lookId: string) {
  return await one<{ id: string; expert_id: string; title: string; live_minutes: number; live_price_cents: number }>(
    `SELECT l.id, l.expert_id, l.title, l.live_minutes, l.live_price_cents
       FROM looks l JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE l.id = ? AND l.status = 'published' AND l.sell_live = 1 AND l.live_minutes > 0 AND l.live_price_cents > 0
        AND l.removed_at IS NULL AND l.held_at IS NULL AND l.hidden_at IS NULL AND l.left_at IS NULL
        AND e.live_enabled = 1 AND e.hidden_at IS NULL`,
    lookId,
  );
}

/** Where to choose another time for a booking: its look's booking page, or the artist's list for an older booking. */
export async function bookAgainHref(bookingId: string, expertId: string) {
  const look = (await one<{ look_id: string | null }>("SELECT look_id FROM bookings WHERE id = ?", bookingId))?.look_id;
  return `/experts/${expertId}/book${look ? `?look=${look}` : ""}`;
}

/** Holds a slot for PAYMENT_HOLD_MINUTES and creates the payment for it: a session of one look, at its length and price. */
export async function createBooking(input: { lookId: string; userId: string; startsAt: string; recordingConsent: boolean }) {
  if (!input.recordingConsent) throw new BookingError("Please agree to the session being recorded so you can keep the replay.");
  return await tx(async () => {
    // A hidden artist (hideArtist), or a look no longer taught live, takes no new bookings.
    const look = await liveLook(input.lookId);
    if (!look) throw new BookingError("This look isn’t being taught live right now.");
    if (look.expert_id === input.userId) throw new BookingError("That’s you! Live sessions are booked with other artists.");
    const slot = (await openSlots(look.expert_id, look.live_minutes)).find((s) => s.startsAt === input.startsAt);
    if (!slot) throw new BookingError("That time was just taken or is no longer available. Please pick another.");

    const bookingId = newId();
    await run(
      `INSERT INTO bookings (id, expert_id, user_id, look_id, starts_at, ends_at, minutes, status, recording_consent, artist_timezone)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_payment', 1, (SELECT timezone FROM users WHERE id = ?))`,
      bookingId, look.expert_id, input.userId, look.id, slot.startsAt, slot.endsAt, look.live_minutes, look.expert_id,
    );
    const payment = await createPayment({
      userId: input.userId,
      expertId: look.expert_id,
      kind: "live",
      refId: bookingId,
      priceCents: look.live_price_cents,
    });
    await run("UPDATE bookings SET payment_id = ? WHERE id = ?", payment.id, bookingId);
    return { bookingId, payment };
  });
}

export async function getBooking(id: string) {
  return await one<Booking>("SELECT * FROM bookings WHERE id = ?", id);
}

export const hasStarted = (b: Pick<Booking, "starts_at">) => Date.parse(b.starts_at) <= Date.now();
export const hasEnded = (b: Pick<Booking, "ends_at">) => Date.parse(b.ends_at) <= Date.now();

export function hoursUntil(iso: string) {
  return (Date.parse(iso) - Date.now()) / 3_600_000;
}

/** Whether a learner can still cancel or move a booking: only while it's more than CUTOFF_HOURS away. */
export const beforeCutoff = (b: Pick<Booking, "starts_at">) => hoursUntil(b.starts_at) > CUTOFF_HOURS;
const plusHours = (iso: string | null, hours: number) => (iso ? new Date(Date.parse(iso) + hours * 3_600_000).toISOString() : null);
// Moving a session (the user, 2026-12-12): whoever can't make it picks the new time from the other's free times over the
// next BOOKING_WINDOW_DAYS. Once it has moved, it can't move again, and every step ends CUTOFF_HOURS before the session
// (moveCutoff, freeTimesDeadline and pickDeadline, in lib/booking-rules.ts so the notices use the same deadlines).
/** The learner can't make it: they pick one of the artist's free times (openSlots), and it moves at once. */
export const canReschedule = (b: Booking) =>
  b.status === "confirmed" && !b.moved_at && !b.move_asked_at && beforeCutoff(b) && b.reschedules < MAX_RESCHEDULES;
/** The artist can't make it: they ask the learner for the times they're free. Once per booking. */
export const canAskToMove = (b: Booking) =>
  b.status === "confirmed" && !b.moved_at && !b.move_asked_at && b.artist_moves < MAX_ARTIST_MOVES && beforeCutoff(b);
/** Waiting for the learner to send the times they're free. */
export const awaitingFreeTimes = (b: Pick<Booking, "status" | "move_asked_at" | "free_times_at">) =>
  b.status === "confirmed" && !!b.move_asked_at && !b.free_times_at;
/** Waiting for the artist to pick one of the learner's times. */
export const awaitingPick = (b: Pick<Booking, "status" | "move_asked_at" | "free_times_at">) =>
  b.status === "confirmed" && !!b.move_asked_at && !!b.free_times_at;
/** The times the learner sent. */
export const freeTimesOf = (b: Pick<Booking, "free_times">) => parseJson<string[]>(b.free_times, []);
/** When the artist has to answer a request by: after that it's declined for them. */
export const requestDeadline = (b: Pick<Booking, "requested_at">) => plusHours(b.requested_at, CONFIRM_HOURS);

/** Earliest and latest start a learner can offer, in their own time zone, every FREE_TIME_STEP minutes. */
const FREE_TIME_FIRST = 7 * 60;
const FREE_TIME_LAST_END = 22 * 60;
const FREE_TIME_STEP = 30;

/**
 * The start times a learner can say they're free at, when the artist can't make it: every half hour from 7am, ending by
 * 10pm, in their own time zone, on the next BOOKING_WINDOW_DAYS dates, at least MIN_NOTICE_HOURS ahead, and never the
 * booked time itself. By date, for the form.
 */
export function freeTimeChoices(b: Pick<Booking, "starts_at" | "ends_at" | "minutes">, timezone: string) {
  const earliest = DateTime.utc().plus({ hours: MIN_NOTICE_HOURS });
  const today = DateTime.now().setZone(timezone).startOf("day");
  const booked = { s: Date.parse(b.starts_at), e: Date.parse(b.ends_at) };
  const days: { date: string; times: string[] }[] = [];
  for (let d = 0; d < BOOKING_WINDOW_DAYS; d++) {
    const day = today.plus({ days: d });
    const times: string[] = [];
    for (let m = FREE_TIME_FIRST; m + b.minutes <= FREE_TIME_LAST_END; m += FREE_TIME_STEP) {
      const start = day.set({ hour: Math.floor(m / 60), minute: m % 60 });
      if (start < earliest) continue;
      const s = start.toMillis();
      if (s < booked.e && s + b.minutes * 60_000 > booked.s) continue;
      times.push(start.toUTC().toISO()!);
    }
    if (times.length) days.push({ date: day.toISODate()!, times });
  }
  return days;
}

/** The learner's times for the artist to pick from, each marked free or not (another session of theirs then). */
export async function pickChoices(b: Booking) {
  const len = b.minutes * 60_000;
  return Promise.all(
    freeTimesOf(b)
      .filter((t) => Date.parse(t) > Date.now())
      .map(async (startsAt) => {
        const endsAt = new Date(Date.parse(startsAt) + len).toISOString();
        return { startsAt, free: (await blockingBookings(b.expert_id, startsAt, endsAt, b.id)).length === 0 };
      }),
  );
}

/**
 * What cancelling would mean, for whoever is cancelling. `refundCents`: what goes back to the learner. `feeCents`: the
 * cancellation fee (what a learner doesn't get back, or what an artist owes).
 */
export type CancelPreview = { allowed: boolean; refundCents?: number; feeCents?: number; message: string; recordInstead?: boolean };

/**
 * The learner can tell the artist they can't make it (the user, 2026-12-13): within CUTOFF_HOURS, when it's too late to
 * cancel or move, until JOIN_GRACE_MINUTES after the start, and only before they've joined. It goes ahead as a recording.
 */
export const canSayCantMakeIt = (b: Booking) =>
  b.status === "confirmed" &&
  !b.move_asked_at &&
  !b.learner_away_at &&
  !b.user_joined_at &&
  !beforeCutoff(b) &&
  Date.now() < Date.parse(b.starts_at) + JOIN_GRACE_MINUTES * 60_000;

/**
 * What cancelling would mean, in words for whoever is cancelling (the user, 2026-12-12): only more than CUTOFF_HOURS
 * before the session. `payment`: the session's, for its price and what the learner paid.
 */
export function cancelPreview(b: Booking, by: "user" | "expert", payment: { price_cents: number; total_cents: number } | null | undefined): CancelPreview {
  if (hasStarted(b)) return { allowed: false, message: "This session has already started, so it can’t be cancelled." };
  if (!beforeCutoff(b)) {
    return by === "expert"
      ? {
          allowed: false,
          message: `It starts in less than ${CUTOFF_HOURS} hours, so it can’t be cancelled now. If you don’t join, the learner gets everything back and you owe the no-show fee.`,
        }
      : {
          // Too late to cancel (the user, 2026-12-13): the artist records the session for the learner instead.
          allowed: false,
          recordInstead: true,
          message: `It starts in less than ${CUTOFF_HOURS} hours, so it’s too late to cancel. If you can’t make it, the session goes ahead as a recording you can watch any time, and there’s no refund.`,
        };
  }
  const p = payment ?? { price_cents: 0, total_cents: 0 };
  const fee = cancelFee(p);
  const parts = `${CANCEL_PERCENT}% of the ${formatUsd(p.price_cents)} session price (${formatUsd(fee.share)}) and the ${formatUsd(fee.card)} the card payment cost`;
  if (by === "expert") {
    return {
      allowed: true,
      refundCents: p.total_cents,
      feeCents: fee.total,
      message: `The learner gets everything back, and you’ll owe a ${formatUsd(fee.total)} cancellation fee: ${parts}. It’s charged to your saved card.`,
    };
  }
  const refundCents = learnerCancelRefund(p);
  return {
    allowed: true,
    refundCents,
    feeCents: p.total_cents - refundCents,
    // The fee as a percentage, not dollars (the user, 2026-12-12: processing fees can change); the receipt shows the refund.
    message: `You’ll get back what you paid, less the cancellation fee: ${CANCEL_PERCENT}% of the session price, plus processing fees and any applicable taxes.`,
  };
}

export async function cancelBooking(bookingId: string, actorId: string) {
  const b = await getBooking(bookingId);
  if (!b || (b.status !== "confirmed" && b.status !== "requested")) throw new BookingError("Only confirmed upcoming sessions can be cancelled.");
  const by = actorId === b.expert_id ? "expert" : actorId === b.user_id ? "user" : null;
  if (!by) throw new BookingError("Not your session.");
  // A request the artist hasn't answered: the learner can take it back, and the hold on their card is let go.
  if (b.status === "requested") {
    if (by === "expert") throw new BookingError("Use Decline to turn down a request.");
    const withdrawn = Number(
      (await run("UPDATE bookings SET status = 'withdrawn', cancelled_at = ? WHERE id = ? AND status = 'requested'", nowIso(), b.id)).changes,
    );
    if (!withdrawn) throw new BookingError("The artist has just answered this request. Refresh the page to see it.");
    await logEvent("booking", b.id, "withdrawn", actorId);
    if (b.payment_id) await releasePayment(b.payment_id);
    await notifyBooking("booking_cancelled", b.id, b.expert_id);
    return "withdrawn" as const;
  }
  // The artist can't make it: the learner sends the times they're free or keeps the booked time, and it's up to the artist
  // to cancel if they can't make it (the user, 2026-12-13). The learner can't cancel while the move is under way.
  if (b.move_asked_at && by === "user") {
    // Their time to send free times has just run out: the booked time stands, once the sweep catches up.
    if (!b.free_times_at && Date.parse(freeTimesDeadline(b)!) <= Date.now()) throw new BookingError("This session has just changed. Refresh the page to see it.");
    throw new BookingError(
      awaitingPick(b)
        ? "You’ve sent your free times, and your artist is picking one. If none suits them, the session is off and you get everything back."
        : "Your artist can’t make this time. Send the times you’re free, or keep the booked time: if your artist can’t make it, it’s up to them to cancel, and you get everything back.",
    );
  }
  const payment = b.payment_id ? await getPayment(b.payment_id) : undefined;
  const preview = cancelPreview(b, by, payment);
  if (!preview.allowed) throw new BookingError(preview.message);
  const status = by === "user" ? "cancelled_by_user" : "cancelled_by_expert";
  // A new time still waiting for the artist goes with it, and so does an artist's ask to move it.
  const done =
    Number(
      (await run(
        `UPDATE bookings SET status = ?, cancelled_at = ?, proposed_starts_at = NULL, proposed_ends_at = NULL, proposed_at = NULL, move_asked_at = NULL
          WHERE id = ? AND status = 'confirmed'`,
        status,
        nowIso(),
        b.id,
      )).changes,
    ) > 0;
  if (!done) throw new BookingError("Only confirmed upcoming sessions can be cancelled.");
  await logEvent("booking", b.id, "cancelled", actorId, { by: by === "user" ? "learner" : "artist", starts_at: b.starts_at, refund_cents: preview.refundCents ?? null, fee_cents: preview.feeCents ?? null });
  const learner = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.user_id))?.name ?? "a learner";
  if (by === "user") {
    // The artist isn't paid; their earnings line never says what the learner got back.
    if (b.payment_id) {
      await refundPayment(b.payment_id, `Learner cancelled more than ${CUTOFF_HOURS}h ahead`, {
        amountCents: preview.refundCents,
        memo: `${learner} cancelled more than ${CUTOFF_HOURS} hours before`,
        fault: "learner",
      });
    }
    // The artist hears about it, and the learner gets it in writing with what comes back.
    await notifyBooking("booking_cancelled", b.id, b.expert_id);
    void mailLearnerCancelled(b.id);
    return status;
  }
  // The artist cancelled: the learner gets everything back, and the artist owes the cancellation fee.
  if (b.payment_id && payment) {
    await refundPayment(b.payment_id, `Artist cancelled more than ${CUTOFF_HOURS}h ahead`, {
      memo: `You cancelled your session with ${learner}`,
      fault: "artist",
    });
    await chargeArtist(b.expert_id, {
      key: `cancel:${b.id}`,
      cents: preview.feeCents ?? 0,
      memo: `Cancellation fee: you cancelled your session with ${learner} (${CANCEL_PERCENT}% of the price, and the card payment’s cost)`,
      paymentId: b.payment_id,
    });
  }
  await notifyBooking("booking_cancelled", b.id, b.user_id);
  return status;
}

/**
 * The learner can't make a session that starts within CUTOFF_HOURS (the user, 2026-12-13): it's too late to cancel, so
 * it goes ahead as a recording for them. The artist is told to record it at the booked time. No refund and no fee, and
 * the artist is paid in full, as for any session. The learner can still join if they make it after all. Once.
 */
export async function cantMakeIt(bookingId: string, userId: string) {
  const b = await getBooking(bookingId);
  if (!b || b.user_id !== userId) throw new BookingError("Not your session.");
  if (b.learner_away_at) return;
  if (b.status === "confirmed" && !b.move_asked_at && beforeCutoff(b)) {
    throw new BookingError(`It’s more than ${CUTOFF_HOURS} hours away, so you can still move or cancel it. Refresh the page to see how.`);
  }
  if (!canSayCantMakeIt(b)) throw new BookingError("This session has just changed. Refresh the page to see it.");
  const marked = Number(
    (await run(
      "UPDATE bookings SET learner_away_at = ? WHERE id = ? AND status = 'confirmed' AND learner_away_at IS NULL AND user_joined_at IS NULL",
      nowIso(), b.id,
    )).changes,
  );
  if (!marked) throw new BookingError("This session has just changed. Refresh the page to see it.");
  await logEvent("booking", b.id, "learner_cant_make_it", userId, { starts_at: b.starts_at });
  await notifyBooking("learner_away", b.id, b.expert_id);
}

/**
 * The artist confirms a request: the learner's card is charged and the session is booked (payments.capturePayment).
 * It's claimed first, so a withdraw or the deadline at the same moment can't also act on it. If the card can't be
 * charged, the request is off instead, and the learner is asked to choose another time.
 */
export async function answerRequest(bookingId: string, artistId: string) {
  const b = await getBooking(bookingId);
  if (!b || b.expert_id !== artistId) throw new BookingError("Not your session.");
  if (b.status !== "requested") throw new BookingError(answeredAlready(b));
  if (Date.parse(requestDeadline(b)!) <= Date.now()) {
    await refuseRequest(b);
    throw new BookingError(`The ${CONFIRM_HOURS} hours to confirm it have passed, so it was declined for you.`);
  }
  const claimed = Number((await run("UPDATE bookings SET status = 'confirmed' WHERE id = ? AND status = 'requested'", b.id)).changes);
  if (!claimed) throw new BookingError(answeredAlready(await getBooking(b.id) ?? b));
  if (!b.payment_id || !(await capturePayment(b.payment_id))) {
    await run("UPDATE bookings SET status = 'not_confirmed', cancelled_at = ? WHERE id = ? AND status = 'confirmed'", nowIso(), b.id);
    if (b.payment_id) await releasePayment(b.payment_id);
    await logEvent("booking", b.id, "card_failed", artistId);
    await notifyBooking("booking_not_confirmed", b.id, b.user_id);
    throw new BookingError("The learner’s card couldn’t be charged, so the session isn’t booked. They’ve been asked to choose another time.");
  }
  await logEvent("booking", b.id, "confirmed", artistId, { starts_at: b.starts_at });
  // The receipt email says it's confirmed, so the notice isn't emailed too.
  await notifyBooking("booking_confirmed", b.id, b.user_id, { mail: false });
}

/** The artist turns a request down: nothing is charged, and the learner is asked to choose another time. */
export async function declineRequest(bookingId: string, artistId: string) {
  const b = await getBooking(bookingId);
  if (!b || b.expert_id !== artistId) throw new BookingError("Not your session.");
  if (b.status !== "requested" || !(await refuseRequest(b, artistId))) throw new BookingError(answeredAlready(await getBooking(b.id) ?? b));
}

const answeredAlready = (b: Booking) =>
  b.status === "withdrawn" ? "The learner withdrew this request." : b.status === "not_confirmed" ? "This request was declined." : "This request has already been answered.";

/**
 * A request that won't go ahead (declined, or not answered within CONFIRM_HOURS): the hold on the card is let go and the
 * learner is asked to choose another time. Once: false when it was already answered.
 */
async function refuseRequest(b: Booking, artistId: string | null = null) {
  const off = Number((await run("UPDATE bookings SET status = 'not_confirmed', cancelled_at = ? WHERE id = ? AND status = 'requested'", nowIso(), b.id)).changes);
  if (!off) return false;
  await logEvent("booking", b.id, artistId ? "declined" : "not_answered", artistId);
  if (b.payment_id) await releasePayment(b.payment_id);
  await notifyBooking("booking_not_confirmed", b.id, b.user_id);
  return true;
}

/**
 * The learner can't make it (the user, 2026-12-12): they pick one of the artist's free times over the next
 * BOOKING_WINDOW_DAYS (openSlots), and the session moves there at once. Both are told, and it can't move again.
 */
export async function rescheduleBooking(bookingId: string, userId: string, startsAt: string) {
  const b = await getBooking(bookingId);
  if (!b || b.user_id !== userId) throw new BookingError("Not your session.");
  if (b.status !== "confirmed") throw new BookingError("Only confirmed upcoming sessions can be moved.");
  if (b.moved_at) throw new BookingError("This session has already been moved once, so it can’t be moved again.");
  if (b.move_asked_at) throw new BookingError("Your artist can’t make this time and is sorting out a new one with you.");
  if (!beforeCutoff(b)) throw new BookingError(`It starts in less than ${CUTOFF_HOURS} hours, so it can’t be moved now.`);
  const moved = await tx(async () => {
    const slot = (await openSlots(b.expert_id, b.minutes)).find((s) => s.startsAt === startsAt);
    if (!slot) throw new BookingError("That time was just taken or is no longer available. Please pick another.");
    return Number(
      (await run(
        `UPDATE bookings SET starts_at = ?, ends_at = ?, moved_at = ?, reschedules = reschedules + 1, reminded_3d_at = NULL, reminded_1d_at = NULL
          WHERE id = ? AND status = 'confirmed' AND moved_at IS NULL AND move_asked_at IS NULL`,
        slot.startsAt, slot.endsAt, nowIso(), b.id,
      )).changes,
    );
  });
  if (!moved) throw new BookingError("This session has just changed. Refresh the page to see it.");
  await logEvent("booking", b.id, "moved_by_learner", userId, { from: b.starts_at, to: startsAt });
  await notifyBooking("booking_moved", b.id, b.expert_id);
  await notifyBooking("move_confirmed", b.id, b.user_id);
}

/**
 * The artist can't make it (the user, 2026-12-12): the learner is asked for the times they're free over the next
 * BOOKING_WINDOW_DAYS, within MOVE_ANSWER_HOURS (and before the cutoff). The booked time stands until a new one is picked
 * or someone cancels. Once per booking.
 */
export async function askToMove(bookingId: string, artistId: string) {
  const b = await getBooking(bookingId);
  if (!b || b.expert_id !== artistId) throw new BookingError("Not your session.");
  if (b.status !== "confirmed") throw new BookingError("Only confirmed upcoming sessions can be moved.");
  if (b.moved_at) throw new BookingError("This session has already been moved once, so it can’t be moved again.");
  if (b.move_asked_at) throw new BookingError("You’ve already said you can’t make it. The learner is sending the times they’re free.");
  if (b.artist_moves >= MAX_ARTIST_MOVES) throw new BookingError("You’ve already asked to move this session once, so it can’t be asked again.");
  if (!beforeCutoff(b)) throw new BookingError(`It starts in less than ${CUTOFF_HOURS} hours, so it can’t be moved now.`);
  const asked = Number(
    (await run(
      "UPDATE bookings SET move_asked_at = ?, artist_moves = artist_moves + 1 WHERE id = ? AND status = 'confirmed' AND move_asked_at IS NULL AND moved_at IS NULL",
      nowIso(), b.id,
    )).changes,
  );
  if (asked) {
    await logEvent("booking", b.id, "move_asked", artistId, { starts_at: b.starts_at });
    await notifyBooking("booking_move_asked", b.id, b.user_id);
  }
}

/** The learner sends the times they're free (from freeTimeChoices), and the artist has MOVE_ANSWER_HOURS to pick one. */
export async function sendFreeTimes(bookingId: string, userId: string, times: string[]) {
  const b = await getBooking(bookingId);
  if (!b || b.user_id !== userId) throw new BookingError("Not your session.");
  if (!awaitingFreeTimes(b)) throw new BookingError("This session isn’t waiting for your free times any more. Refresh the page to see it.");
  if (Date.parse(freeTimesDeadline(b)!) <= Date.now()) throw new BookingError("The time to send your free times has passed, so the session stays as booked.");
  const timezone = (await one<{ timezone: string }>("SELECT timezone FROM users WHERE id = ?", userId))?.timezone ?? "UTC";
  const allowed = new Set(freeTimeChoices(b, timezone).flatMap((d) => d.times));
  const picked = [...new Set(times)].filter((t) => allowed.has(t)).sort();
  if (!picked.length) throw new BookingError("Choose at least one time you’re free.");
  const sent = Number(
    (await run(
      "UPDATE bookings SET free_times = ?, free_times_at = ? WHERE id = ? AND status = 'confirmed' AND move_asked_at IS NOT NULL AND free_times_at IS NULL",
      JSON.stringify(picked), nowIso(), b.id,
    )).changes,
  );
  if (!sent) throw new BookingError("This session has just changed. Refresh the page to see it.");
  await logEvent("booking", b.id, "free_times_sent", userId, { times: picked, timezone });
  await notifyBooking("move_requested", b.id, b.expert_id);
}

/** The learner isn't free in the next BOOKING_WINDOW_DAYS: the session stays as booked, and the artist is told. */
export async function notFreeForMove(bookingId: string, userId: string) {
  const b = await getBooking(bookingId);
  if (!b || b.user_id !== userId) throw new BookingError("Not your session.");
  if (!awaitingFreeTimes(b) || !(await lapseMove(b, false, userId))) throw new BookingError("This session has just changed. Refresh the page to see it.");
}

/**
 * No free times from the learner (they said so, or MOVE_ANSWER_HOURS passed): the session stays as booked. The artist is
 * told they can keep it or cancel for the cancellation fee, until the cutoff (the user, 2026-12-12). Once.
 */
async function lapseMove(b: Booking, timedOut: boolean, actorId: string | null = null) {
  const lapsed = Number(
    (await run(
      "UPDATE bookings SET move_lapsed_at = ?, move_asked_at = NULL WHERE id = ? AND status = 'confirmed' AND move_asked_at IS NOT NULL AND free_times_at IS NULL",
      nowIso(), b.id,
    )).changes,
  );
  if (!lapsed) return false;
  await logEvent("booking", b.id, timedOut ? "free_times_deadline_passed" : "learner_not_free", actorId, { starts_at: b.starts_at });
  await notifyBooking("move_not_confirmed", b.id, b.expert_id);
  if (timedOut) await notifyBooking("move_not_confirmed", b.id, b.user_id);
  return true;
}

/**
 * The artist picks one of the learner's times: the session moves there at once, the learner is told, and it can't move
 * again. None suits them: they cancel instead, for the cancellation fee (cancelBooking).
 */
export async function pickFreeTime(bookingId: string, artistId: string, startsAt: string) {
  const b = await getBooking(bookingId);
  if (!b || b.expert_id !== artistId) throw new BookingError("Not your session.");
  if (!awaitingPick(b)) throw new BookingError("There are no times waiting for you to pick from. Refresh the page to see the session.");
  if (Date.parse(pickDeadline(b)!) <= Date.now()) {
    await endMovedSession(b);
    throw new BookingError("The time to pick a new time has passed, so the session is off and counts as you cancelling.");
  }
  const choice = (await pickChoices(b)).find((c) => c.startsAt === startsAt);
  if (!choice) throw new BookingError("Pick one of the times the learner sent.");
  if (!choice.free) throw new BookingError("You have another session then. Pick another time, or cancel.");
  const endsAt = new Date(Date.parse(startsAt) + b.minutes * 60_000).toISOString();
  const moved = Number(
    (await run(
      `UPDATE bookings SET starts_at = ?, ends_at = ?, moved_at = ?, move_asked_at = NULL, reminded_3d_at = NULL, reminded_1d_at = NULL
        WHERE id = ? AND status = 'confirmed' AND move_asked_at IS NOT NULL AND free_times_at IS NOT NULL`,
      startsAt, endsAt, nowIso(), b.id,
    )).changes,
  );
  if (!moved) throw new BookingError("This session has just changed. Refresh the page to see it.");
  await logEvent("booking", b.id, "moved_by_artist", artistId, { from: b.starts_at, to: startsAt, offered: freeTimesOf(b) });
  await notifyBooking("booking_time_chosen", b.id, b.user_id);
}

/**
 * The learner sent their free times and the artist didn't pick one in MOVE_ANSWER_HOURS (the user, 2026-12-12): it counts
 * as the artist cancelling. The learner gets everything back, the artist isn't paid, and owes the cancellation fee. Once:
 * false when it had already ended or changed.
 */
async function endMovedSession(b: Booking) {
  const ended = Number(
    (await run(
      `UPDATE bookings SET status = 'cancelled_by_expert', cancelled_at = ?, proposed_starts_at = NULL, proposed_ends_at = NULL, proposed_at = NULL
        WHERE id = ? AND status = 'confirmed' AND move_asked_at IS NOT NULL AND free_times_at IS NOT NULL`,
      nowIso(), b.id,
    )).changes,
  );
  if (!ended) return false;
  await logEvent("booking", b.id, "pick_deadline_passed", null, { starts_at: b.starts_at, offered: freeTimesOf(b) });
  const p = b.payment_id ? await getPayment(b.payment_id) : undefined;
  const learner = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.user_id))?.name ?? "a learner";
  if (b.payment_id && p) {
    await refundPayment(b.payment_id, "No new time chosen after the artist asked to move", {
      memo: "No new time was chosen after you moved it, so the learner was refunded",
      fault: "artist",
    });
    await chargeArtist(b.expert_id, {
      key: `not-rebooked:${b.id}`,
      cents: cancelFee(p).total,
      memo: `Cancellation fee: no new time was chosen for the session you moved with ${learner} (${CANCEL_PERCENT}% of the price, and the card payment’s cost)`,
      paymentId: b.payment_id,
    });
  }
  await notifyBooking("booking_cancelled", b.id, b.expert_id);
  await notifyBooking("booking_cancelled", b.id, b.user_id);
  return true;
}

/** Hides an artist from learners after they missed a session: no matches, profile, sales or new bookings. Once. */
export async function hideArtist(expertId: string, bookingId: string) {
  await run("UPDATE expert_profiles SET hidden_at = ?, hidden_booking_id = ? WHERE user_id = ? AND hidden_at IS NULL", nowIso(), bookingId, expertId);
}

/**
 * Our team looked into a missed session, or a report (lib/moderation.ts), and lets learners see the artist again. What
 * they owe for a missed session still comes off.
 */
export async function showArtistAgain(expertId: string) {
  // Never one who deleted their artist profile (lib/profile-delete.ts): they stay hidden until they start teaching again.
  await run("UPDATE expert_profiles SET hidden_at = NULL, hidden_booking_id = NULL, hidden_note = NULL WHERE user_id = ? AND left_at IS NULL", expertId);
}

/**
 * Closes out sessions whose time has passed. Runs lazily whenever a sessions page loads,
 * so no background job is needed locally.
 */
export async function settleBookings() {
  const now = nowIso();
  const holdCutoff = DateTime.utc().minus({ minutes: PAYMENT_HOLD_MINUTES }).toISO();
  await run(
    `UPDATE payments SET status='expired' WHERE status='pending' AND kind='live'
       AND ref_id IN (SELECT id FROM bookings WHERE status='pending_payment' AND created_at <= ?)`,
    holdCutoff,
  );
  await run("UPDATE bookings SET status='expired' WHERE status='pending_payment' AND created_at <= ?", holdCutoff);

  // Requests the artist didn't answer in CONFIRM_HOURS: declined for them, the hold let go, the learner asked to choose again.
  const answerBy = new Date(Date.now() - CONFIRM_HOURS * 3_600_000).toISOString();
  for (const b of await all<Booking>("SELECT * FROM bookings WHERE status='requested' AND requested_at <= ?", answerBy)) {
    if (timeUp()) break;
    await refuseRequest(b);
  }

  // Moves under way (the artist can't make it). No free times from the learner in time: the session stays as booked
  // (lapseMove). Times sent, but the artist didn't pick one in time: it counts as the artist cancelling (endMovedSession).
  for (const b of await all<Booking>("SELECT * FROM bookings WHERE status='confirmed' AND move_asked_at IS NOT NULL")) {
    if (timeUp()) break;
    if (!b.free_times_at && Date.parse(freeTimesDeadline(b)!) <= Date.now()) await lapseMove(b, true);
    else if (b.free_times_at && Date.parse(pickDeadline(b)!) <= Date.now()) await endMovedSession(b);
  }

  // Both have JOIN_GRACE_MINUTES after the start to join (the user, 2026-12-12). An artist who isn't there by then has
  // missed it (markNoShow). A learner who isn't, or said they couldn't make it, gets it as a recording (the user,
  // 2026-12-13): the artist carries on, and it's settled when it ends, below. While the learner is choosing a new time,
  // the booked time is off: those wait for the learner instead.
  const graceOver = new Date(Date.now() - JOIN_GRACE_MINUTES * 60_000).toISOString();
  for (const b of await all<Booking>("SELECT * FROM bookings WHERE status='confirmed' AND move_asked_at IS NULL AND starts_at <= ? AND expert_joined_at IS NULL", graceOver)) {
    if (timeUp()) break;
    await markNoShow(b);
  }
  // Sessions now over: both were there (completed), or the artist recorded it for a learner who wasn't ('no_show_user').
  for (const b of await all<Booking>("SELECT * FROM bookings WHERE status='confirmed' AND move_asked_at IS NULL AND ends_at <= ?", now)) {
    if (timeUp()) break;
    if (!b.expert_joined_at) {
      await markNoShow(b);
      continue;
    }
    const recorded = !b.user_joined_at;
    const done = Number((await run("UPDATE bookings SET status = ? WHERE id = ? AND status = 'confirmed'", recorded ? "no_show_user" : "completed", b.id)).changes) > 0;
    if (!done) continue;
    await logEvent("booking", b.id, recorded ? "recorded_for_learner" : "completed", null, {
      learner_joined: b.user_joined_at,
      artist_joined: b.expert_joined_at,
      ...(recorded ? { learner_said_away: b.learner_away_at } : {}),
    });
    // Paid in full either way, once the learner's REPORT_HOURS are up (the user, 2026-12-13: no refund, no fee).
    if (b.payment_id) await startReportWindow(b);
    const learner = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.user_id))?.name ?? "the learner";
    await notifyPayout(b.expert_id, {
      title: recorded ? `${learner} didn’t join, so it was recorded for them` : "How did your session go?",
      body: recorded
        ? `Thanks for carrying on. Tick what you did in the session, and send it. You’re paid in full once it’s in, and ${learner}’s ${REPORT_HOURS} hours to report a problem are up.`
        : `Tick what you did in your session with ${learner}, and send it. You’re paid for the session once it’s in, and the learner’s ${REPORT_HOURS} hours to report a problem are up.`,
      path: `/sessions/${b.id}#after-h`,
    }).catch((err) => console.error("[bookings] Couldn't ask for the after-session checklist.", err));
    // The learner's checklist (lib/learner-checks.ts; the user, 2026-12-12): REPORT_HOURS to tell us what was missing. A
    // learner who wasn't there hears the recording is waiting for them, with the same checklist.
    if (recorded) {
      await notifyBooking("session_missed", b.id, b.user_id).catch((err) => console.error("[bookings] Couldn't tell the learner about their recording.", err));
    } else if (b.payment_id) {
      const artist = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id))?.name ?? "the artist";
      await notifyPayout(b.user_id, {
        title: `How was your session with ${artist}?`,
        body: `Tick its checklist within ${REPORT_HOURS} hours, so we know it had everything. If something was missing, tell us there, and ${artist} isn’t paid for the session until our team has looked into it.`,
        path: `/payments/${b.payment_id}#check`,
      }).catch((err) => console.error("[bookings] Couldn't send the learner's checklist.", err));
    }
  }
  // Sessions from before 2026-12-12 whose pay waited for our team to check the recording: the 72 hours instead.
  for (const b of await all<Booking>(
    `SELECT b.* FROM bookings b JOIN ledger l ON l.payment_id = b.payment_id AND l.type = 'earning' AND l.available_at = ?
      WHERE b.status IN ('completed','no_show_user') AND b.recording_checked_at IS NULL`,
    SESSION_HOLD,
  )) {
    if (timeUp()) break;
    await startReportWindow(b);
  }
  await sendReminders();
}

/**
 * The learner's REPORT_HOURS to report a problem start when the session ends: the artist's share is theirs, and sent,
 * after that (lib/payouts.ts).
 */
async function startReportWindow(b: Booking) {
  if (!b.payment_id) return;
  const at = reportWindowEnd(b.ends_at < nowIso() ? b.ends_at : nowIso());
  await run("UPDATE ledger SET available_at = ? WHERE payment_id = ? AND available_at = ?", at, b.payment_id, SESSION_HOLD);
}

/**
 * The artist didn't join within JOIN_GRACE_MINUTES (the user, 2026-12-12). When the learner was there, or had said they
 * couldn't make it (so the artist was to record it for them): the learner gets everything back, and the artist owes the
 * no-show fee (noShowFee) and is hidden from learners until our team has looked into it. When neither joined:
 * missedByBoth. Marked once.
 */
async function markNoShow(b: Booking) {
  if (b.expert_joined_at) return;
  if (!b.user_joined_at && !b.learner_away_at) return missedByBoth(b);
  const marked = Number((await run("UPDATE bookings SET status='no_show_expert' WHERE id=? AND status='confirmed'", b.id)).changes) > 0;
  if (!marked) return;
  await logEvent("booking", b.id, "artist_no_show", null, { learner_joined: b.user_joined_at, learner_said_away: b.learner_away_at });
  const p = b.payment_id ? await getPayment(b.payment_id) : undefined;
  if (b.payment_id && p) {
    await refundPayment(b.payment_id, "Artist didn’t join the session", { memo: "You didn’t join, so the learner was refunded", fault: "artist" });
    const learner = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.user_id))?.name ?? "a learner";
    await chargeArtist(b.expert_id, {
      key: `no-show:${b.id}`,
      cents: noShowFee(p).total,
      memo: `No-show fee: you didn’t join your session with ${learner} (${NO_SHOW_FEE_PERCENT}% of the price, and the card payment’s cost)`,
      paymentId: b.payment_id,
    });
    void mailNoShowRefund(b.id);
  }
  await hideArtist(b.expert_id, b.id);
  await notifyBooking("session_missed", b.id, b.expert_id);
}

/**
 * Neither of them joined (the user, 2026-12-13): the learner gets back what they paid less the card payment's cost and
 * their service fee (missedByBothRefund), the artist isn't paid, and nothing else happens to the artist: no fee, and they
 * stay visible. Both are told; the artist never hears what the learner got back. Marked once.
 */
async function missedByBoth(b: Booking) {
  const marked = Number((await run("UPDATE bookings SET status='no_show_both' WHERE id=? AND status='confirmed'", b.id)).changes) > 0;
  if (!marked) return;
  await logEvent("booking", b.id, "neither_joined", null, { starts_at: b.starts_at });
  const p = b.payment_id ? await getPayment(b.payment_id) : undefined;
  if (b.payment_id && p) {
    await refundPayment(b.payment_id, "Neither the learner nor the artist joined", {
      amountCents: missedByBothRefund(p),
      memo: "Neither of you joined, so you weren’t paid for this session",
      fault: "learner",
    });
    void mailMissedByBoth(b.id);
  }
  // The email says what comes back, so the learner's notice isn't emailed too.
  await notifyBooking("session_missed", b.id, b.user_id, { mail: !(b.payment_id && p) });
  await notifyBooking("session_missed", b.id, b.expert_id);
}

/**
 * Reminders to both, REMINDER_DAYS before a session (the user, 2026-12-12): by email and push. The first only when the
 * session was booked before then, so nobody gets a "3 days to go" for a session two days away.
 */
async function sendReminders() {
  const [first, second] = REMINDER_DAYS;
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const due = await all<Booking & { which: string }>(
    `SELECT *, 'first' AS which FROM bookings
      WHERE status = 'confirmed' AND move_asked_at IS NULL AND reminded_3d_at IS NULL AND starts_at > ? AND starts_at <= ?
        AND COALESCE(requested_at, created_at) <= strftime('%Y-%m-%dT%H:%M:%fZ', starts_at, ?)
     UNION ALL
     SELECT *, 'second' AS which FROM bookings
      WHERE status = 'confirmed' AND move_asked_at IS NULL AND reminded_1d_at IS NULL AND starts_at > ? AND starts_at <= ?`,
    iso(now + second * 86_400_000), iso(now + first * 86_400_000), `-${first} days`,
    iso(now), iso(now + second * 86_400_000),
  );
  for (const b of due) {
    if (timeUp()) break;
    const column = b.which === "first" ? "reminded_3d_at" : "reminded_1d_at";
    // Claimed first, so two page loads at once send one reminder.
    if (!Number((await run(`UPDATE bookings SET ${column} = ? WHERE id = ? AND ${column} IS NULL`, nowIso(), b.id)).changes)) continue;
    // A session booked inside the first reminder's window never gets it: marked as sent with the second.
    if (b.which === "second") await run("UPDATE bookings SET reminded_3d_at = COALESCE(reminded_3d_at, ?) WHERE id = ?", nowIso(), b.id);
    // Kept as evidence (lib/reminders.ts), one for each of them, for this time: a session moved later is reminded again.
    const step = `${b.which === "first" ? `${first}d` : `${second}d`}:${b.starts_at}`;
    for (const to of [b.user_id, b.expert_id]) {
      const reminder = await claimReminder({ kind: "session", refId: b.id, userId: to, step, deadline: b.starts_at });
      await notifyBooking("session_reminder", b.id, to, { reminder: reminder ?? undefined });
      await forgetUnsent(reminder);
    }
  }
}

/**
 * The next reminder a session will get, by the rules sendReminders follows, for our team's pages: how many days before
 * it is and when it goes (with the scheduled jobs, every 5 minutes). None for a session that isn't on (cancelled, not confirmed
 * yet, or waiting for a new time) or that has had both.
 */
export function nextSessionReminder(
  b: Pick<Booking, "status" | "move_asked_at" | "starts_at" | "requested_at" | "created_at" | "reminded_3d_at" | "reminded_1d_at">,
  now = Date.now(),
): { days: number; at: string } | null {
  const start = Date.parse(b.starts_at);
  if (b.status !== "confirmed" || b.move_asked_at || start <= now) return null;
  const [first, second] = REMINDER_DAYS;
  const firstAt = start - first * 86_400_000;
  const secondAt = start - second * 86_400_000;
  // The first only when it was booked before then, and not once the second is due, as sendReminders has it.
  if (now < secondAt && !b.reminded_3d_at && Date.parse(b.requested_at ?? b.created_at) <= firstAt) {
    return { days: first, at: new Date(Math.max(firstAt, now)).toISOString() };
  }
  if (!b.reminded_1d_at) return { days: second, at: new Date(Math.max(secondAt, now)).toISOString() };
  return null;
}

/** When the JOIN_GRACE_MINUTES to join a session end. */
export const graceEnds = (b: Pick<Booking, "starts_at">) => new Date(Date.parse(b.starts_at) + JOIN_GRACE_MINUTES * 60_000).toISOString();
/** Whether the JOIN_GRACE_MINUTES to join are over. */
export const pastGrace = (b: Pick<Booking, "starts_at">) => Date.parse(graceEnds(b)) <= Date.now();
/** When a learner asked now to send their free times would have to send them by (the artist sees it before asking). */
export const askTimesByNow = (b: Pick<Booking, "starts_at">) =>
  new Date(Math.min(Date.now() + MOVE_ANSWER_HOURS * 3_600_000, Date.parse(moveCutoff(b)))).toISOString();

/**
 * Whether the room is open to `role` (both when left out): from JOIN_EARLY_MINUTES before the start to the end. After
 * JOIN_GRACE_MINUTES from the start, only for whoever was there in time (the user, 2026-12-12: whoever isn't has missed
 * it): an artist carries on and records it for a learner who didn't come (the user, 2026-12-13), and a learner who was
 * there can come back after a dropped connection while the artist is.
 */
export function canJoin(b: Booking, role?: "learner" | "artist") {
  const now = Date.now();
  const start = Date.parse(b.starts_at);
  if (b.status !== "confirmed" || b.move_asked_at) return false;
  if (now < start - JOIN_EARLY_MINUTES * 60_000 || now > Date.parse(b.ends_at)) return false;
  if (now <= start + JOIN_GRACE_MINUTES * 60_000) return true;
  if (role === "artist") return !!b.expert_joined_at;
  return !!b.user_joined_at && !!b.expert_joined_at;
}
