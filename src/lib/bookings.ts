import "server-only";
import { DateTime } from "luxon";
import { all, one, run, tx, newId, nowIso, parseJson } from "./db";
import {
  SESSION_HOLD,
  capturePayment,
  chargeArtistFee,
  createPayment,
  getPayment,
  refundPayment,
  releasePayment,
  reportWindowEnd,
} from "./payments";
import { notifyBooking, notifyPayout } from "./notifications";
import { cap } from "./text";
import { logEvent } from "./events";
import { claimReminder, forgetUnsent } from "./reminders";
import { timeUp } from "./job-runs";
import { CARD_WORKS, TAX_GIVEN } from "./card-sql";
import { artistLeftSale, confirmingStale, declineUnbookable, NOT_CONFIRMING } from "./off-sale";
import { formatInZone } from "./zones";
import { snapshotLook } from "./snapshots";
import { formatUsd } from "./money";

// Live session rules (decided by the business):
// - Each expert offers one session length at one flat price.
// - The artist confirms every time a learner asks for (the user, 2026-12-11): a new booking is a request, with the full
//   amount held on the learner's card, and the artist has CONFIRM_HOURS to confirm it (charged then) or not (the hold is
//   let go and the learner chooses another time). First come, first served: a time waiting for an answer is closed to
//   everyone else.
// - Once charged, the money stays with Blurbule until the session, and the artist is told about the booking.
// - Cancelling a confirmed session (lib/booking-rules.ts; the user, 2026-12-16: "allow learners and artists to cancel
//   within 24h"). A learner more than CUTOFF_HOURS before pays the cancellation fee (learnerCancelFee: their own platform
//   fee and what the card payment cost, with the taxes on them; the user, 2026-12-19) and gets the rest back; the artist isn't
//   paid (they're told, but never what the learner got back). A learner within CUTOFF_HOURS chooses (the user,
//   2026-12-19): cancel for the late cancellation fee (learnerLateCancelFee: CANCEL_PERCENT of the price and what the
//   card payment cost, with the taxes on them, not the platform fee), which Blurbule keeps, the artist not paid; or
//   have it recorded (cantMakeIt): no refund, and the artist records it and is paid in full, as for any session. An
//   artist who cancels: the learner gets everything back, and the artist pays, on their card, what that cost Blurbule
//   more than CUTOFF_HOURS before (artistCancelFee: the card payment's cost), or the late cancellation fee within it
//   (artistLateCancelFee: CANCEL_PERCENT of the price and the card payment's cost), with applicable taxes. Nobody can move
//   it within CUTOFF_HOURS.
// - Moving (the user, 2026-12-12): whoever can't make it picks the new time from the other's free times over the next
//   BOOKING_WINDOW_DAYS, and it moves at once; both are told, and it can't move again. Every step ends CUTOFF_HOURS
//   before the session. The learner can't make it: they pick one of the artist's open times (rescheduleBooking). The
//   artist can't make it (askToMove): the learner has MOVE_ANSWER_HOURS to send the times they're free (sendFreeTimes),
//   then the artist has MOVE_ANSWER_HOURS to pick one (pickFreeTime). No times from the learner: the session stays as
//   booked, and the artist can keep it or cancel for the fee (lapseMove). Times sent but none picked in time: it counts
//   as the artist cancelling more than CUTOFF_HOURS before (endMovedSession). The artist can cancel instead. The
//   learner can't cancel while the move is under way: they send their times or keep the booked time, and it's up to the
//   artist to cancel if they can't make it (the user, 2026-12-13).
// - Both have JOIN_GRACE_MINUTES after the start to join. An artist who doesn't join owes the no-show fee, the same as
//   cancelling within CUTOFF_HOURS (noShowFee; the user, 2026-12-18: "artist no show is treated like they canceled within
//   24h"), the learner gets everything back, and the artist is hidden from learners until our team shows them again
//   (hideArtist); their other booked sessions go ahead, and buyers keep their tutorials. A learner who doesn't join
//   (the user, 2026-12-13): the artist carries on and records the session for them, and is paid in full; no refund.
//   Neither joins: the learner gets back what they paid less the card fee and their platform fee (missedByBothRefund),
//   and nothing happens to the artist. The same when the learner didn't join and no recording was saved at all (the
//   user, late 2026-12-15): the artist isn't paid and owes nothing (missedByBoth "not_recorded", notRecorded).
// - Reminders go to both 3 and 1 days before (REMINDER_DAYS; the 3-day one only when it was booked before then).
// - The learner has REPORT_HOURS after the session to report a problem (lib/problem-reports.ts). Then the artist's share
//   is sent by Wise (lib/payouts.ts).
// - Sessions are recorded with both people's consent; the learner keeps the replay.
// - In a session the artist does a complete look on their own face while the learner watches and asks questions (the
//   learner can't follow along: they don't know the products yet). If the look takes longer than booked, the artist
//   finishes it, unpaid for the extra time, and nobody is charged more (the user, 2026-12-15): the room stays open while
//   the artist is in it (inOvertime), and it's settled once they've left. GAP_MINUTES are kept free after every session.

import {
  CONFIRM_HOURS,
  CUTOFF_HOURS,
  CANCEL_PERCENT,
  LEARNER_SERVICE_PERCENT,
  ARTIST_SERVICE_PERCENT,
  artistCancelFee,
  artistLateCancelFee,
  noShowFee,
  learnerCancelRefund,
  learnerLateCancelRefund,
  MAX_RESCHEDULES,
  MAX_ARTIST_MOVES,
  MOVE_ANSWER_HOURS,
  MIN_NOTICE_HOURS,
  BOOKING_WINDOW_DAYS,
  PAYMENT_HOLD_MINUTES,
  JOIN_EARLY_MINUTES,
  JOIN_GRACE_MINUTES,
  REJOIN_MINUTES,
  GAP_MINUTES,
  REMINDER_DAYS,
  REPORT_HOURS,
  missedByBothRefund,
  moveCutoff,
  freeTimesDeadline,
  pickDeadline,
} from "./booking-rules";
export { CONFIRM_HOURS, CUTOFF_HOURS, CANCEL_PERCENT, LEARNER_SERVICE_PERCENT, ARTIST_SERVICE_PERCENT, MAX_RESCHEDULES, MAX_ARTIST_MOVES, MOVE_ANSWER_HOURS, MIN_NOTICE_HOURS, BOOKING_WINDOW_DAYS, PAYMENT_HOLD_MINUTES, JOIN_EARLY_MINUTES, JOIN_GRACE_MINUTES, REJOIN_MINUTES, GAP_MINUTES };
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
  /** Declined for the artist because the look ("look") or the artist ("artist") left sale (lib/off-sale.ts). */
  declined_reason: string | null;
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
  /** The artist is confirming it this minute: the learner's card is being charged (answerRequest). */
  confirming_at: string | null;
  /** The last time the artist's and the learner's browsers checked in from the room (notePresence). */
  expert_seen_at: string | null;
  user_seen_at: string | null;
  /**
   * Someone pressed Leave and ended it for both (endByLeaving; the user, 2026-12-19: "the call is open when one person
   * joins and ends when either deliberately leaves"): when, and who ('artist' or 'learner').
   */
  ended_at: string | null;
  ended_by: string | null;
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
  /** The look as the learner booked it (lib/snapshots.ts): what the artist teaches, even if they've changed it since. */
  snapshot_id: string | null;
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
export function bookingLabel(
  b: Pick<Booking, "status" | "move_asked_at" | "free_times_at"> & { expert_joined_at?: string | null; learner_away_at?: string | null },
  viewer: "learner" | "artist" | "other" = "other",
) {
  // The learner can't make it and asked for a recording within CUTOFF_HOURS, instead of cancelling (cantMakeIt; the
  // owner, 2026-12-16 and 2026-12-19): it goes ahead as a recording for them.
  if (b.status === "confirmed" && b.learner_away_at && !b.move_asked_at) {
    return viewer === "learner" ? "To be recorded for you" : viewer === "artist" ? "Learner can’t make it: record it for them" : "Learner can’t make it (to be recorded for them)";
  }
  // The learner wasn't there (the artist was), or had asked for a recording within CUTOFF_HOURS, and nothing was
  // recorded for them: it counts as neither joining (notRecorded).
  if (b.status === "no_show_both" && (b.expert_joined_at || b.learner_away_at)) {
    return viewer === "learner"
      ? "Not recorded (part refunded)"
      : viewer === "artist"
        ? "Nothing recorded for the learner"
        : `Learner ${b.learner_away_at ? "couldn’t make it" : "didn’t join"}, nothing recorded (learner part refunded)`;
  }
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
 * The times someone isn't free: booked sessions, requests waiting for an answer, and times held while a learner checks
 * out (first come, first served), each with GAP_MINUTES kept free after it (the user, 2026-12-15), and before it too, so
 * a session that runs over can't run into it. Their sessions either way (2026-12-15): an artist who also learns isn't
 * free while they're booked to learn, and a learner can't have two sessions at once. Those touching `fromIso`–`toIso`.
 * `exceptId`: a booking whose own time doesn't count (it's the one being moved).
 */
async function blockingBookings(personId: string, fromIso: string, toIso: string, exceptId = "") {
  const holdCutoff = DateTime.utc().minus({ minutes: PAYMENT_HOLD_MINUTES }).toISO();
  const gap = GAP_MINUTES * 60_000;
  return (
    await all<{ starts_at: string; ends_at: string }>(
      `SELECT starts_at, ends_at FROM bookings
        WHERE (expert_id = ? OR user_id = ?) AND id != ? AND starts_at < ? AND ends_at > ?
          AND (status IN ('confirmed','requested') OR (status = 'pending_payment' AND created_at > ?))`,
      personId, personId, exceptId, new Date(Date.parse(toIso) + gap).toISOString(), new Date(Date.parse(fromIso) - gap).toISOString(), holdCutoff,
    )
  ).map((b) => ({ s: Date.parse(b.starts_at) - gap, e: Date.parse(b.ends_at) + gap }));
}

/** Whether someone has another session around `startsAt`–`endsAt` (blockingBookings), as a learner or as an artist. */
const hasSessionThen = async (personId: string, startsAt: string, endsAt: string, exceptId = "") =>
  (await blockingBookings(personId, startsAt, endsAt, exceptId)).length > 0;

/**
 * Lets go of an artist's times held at checkout for longer than PAYMENT_HOLD_MINUTES, as the sweep does (settleBookings),
 * before another session is put on one of them: a lapsed hold can't be paid for after someone else took its time.
 */
async function expireLapsedHolds(expertId: string) {
  const holdCutoff = DateTime.utc().minus({ minutes: PAYMENT_HOLD_MINUTES }).toISO();
  await run(
    `UPDATE payments SET status = 'expired' WHERE status = 'pending' AND kind = 'live'
       AND ref_id IN (SELECT id FROM bookings WHERE expert_id = ? AND status = 'pending_payment' AND created_at <= ?)`,
    expertId, holdCutoff,
  );
  await run("UPDATE bookings SET status = 'expired' WHERE expert_id = ? AND status = 'pending_payment' AND created_at <= ?", expertId, holdCutoff);
}

/**
 * A time held at checkout whose PAYMENT_HOLD_MINUTES are up is let go now, with its payment, so it can't be paid for
 * (the checkout page and the test card ask first). True when the booking's hold has lapsed and it's no longer payable.
 */
export async function expireLapsedHold(bookingId: string) {
  const holdCutoff = DateTime.utc().minus({ minutes: PAYMENT_HOLD_MINUTES }).toISO();
  const b = await one<{ status: string; created_at: string }>("SELECT status, created_at FROM bookings WHERE id = ?", bookingId);
  if (!b || b.status !== "pending_payment" || b.created_at > holdCutoff!) return false;
  await run("UPDATE payments SET status = 'expired' WHERE status = 'pending' AND kind = 'live' AND ref_id = ?", bookingId);
  await run("UPDATE bookings SET status = 'expired' WHERE id = ? AND status = 'pending_payment'", bookingId);
  return true;
}

/**
 * Bookable start times (UTC ISO) for an expert over the coming weeks, for a session of `minutes`: each look taught live
 * has its own length (the user, 2026-12-12), and a session being moved keeps the length it was booked for. `forUserId`:
 * the learner they're for, whose own sessions' times aren't offered (`exceptId`: theirs being moved).
 */
export async function openSlots(expertId: string, minutes: number, forUserId?: string, exceptId = ""): Promise<{ startsAt: string; endsAt: string }[]> {
  const expert = await one<{ timezone: string; live_enabled: number }>(
    `SELECT u.timezone, e.live_enabled FROM users u JOIN expert_profiles e ON e.user_id = u.id WHERE u.id = ?`,
    expertId,
  );
  if (!expert?.live_enabled || !(minutes > 0)) return [];
  const len = minutes;
  const earliest = DateTime.utc().plus({ hours: MIN_NOTICE_HOURS });
  // A day either side of the dates in the artist's zone: each block of hours is read in the zone it was set in (it's
  // kept with it, 2026-12-15, so confirming a new zone as a learner never moves the hours an artist offers).
  const fromDay = DateTime.now().setZone(expert.timezone).startOf("day").minus({ days: 2 });
  const toDay = fromDay.plus({ days: BOOKING_WINDOW_DAYS + 4 });
  // The dates the artist has said they're free, in the time zone they set them in.
  const windows = await all<{ date: string; start_min: number; end_min: number; timezone: string | null }>(
    "SELECT date, start_min, end_min, timezone FROM available_hours WHERE expert_id = ? AND date >= ? AND date < ? ORDER BY date, start_min",
    expertId, fromDay.toISODate(), toDay.toISODate(),
  );
  if (!windows.length) return [];
  const busy = await blockingBookings(expertId, fromDay.toUTC().toISO()!, toDay.toUTC().toISO()!);
  if (forUserId) busy.push(...(await blockingBookings(forUserId, fromDay.toUTC().toISO()!, toDay.toUTC().toISO()!, exceptId)));

  const slots: { startsAt: string; endsAt: string }[] = [];
  for (const w of windows) {
    const zone = w.timezone || expert.timezone;
    // The dates learners can book, counted in the block's own zone: from today there, for BOOKING_WINDOW_DAYS.
    const firstDay = DateTime.now().setZone(zone).startOf("day");
    if (w.date < firstDay.toISODate()! || w.date >= firstDay.plus({ days: BOOKING_WINDOW_DAYS }).toISODate()!) continue;
    const day = DateTime.fromISO(w.date, { zone });
    // One after another with GAP_MINUTES between them, so booked sessions never stop the next time from being booked.
    for (let m = w.start_min; m + len <= w.end_min; m += len + GAP_MINUTES) {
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
  // Blocks set in two zones can offer the same time twice.
  return [...new Map(slots.map((t) => [t.startsAt, t])).values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export class BookingError extends Error {}

/**
 * A learner's cancel whose refund changed after the page showed it (our team refunded some of it meanwhile, say): nothing
 * is cancelled, and the page shows the new amount and asks again (the user, 2026-12-19, #13).
 */
export class RefundChanged extends BookingError {
  constructor(readonly preview: CancelPreview) {
    super(
      `What you’d get back has changed since this page opened: ${(preview.refundCents ?? 0) > 0 ? `it’s now ${formatUsd(preview.refundCents ?? 0)}` : "there’s nothing more to refund now"}. Nothing was cancelled. If you still want to cancel, press Yes, cancel again.`,
    );
  }
}

/** A learner choosing a time when they have another session (blockingBookings). */
const YOU_ARE_BUSY = `You have another session then, or within ${GAP_MINUTES} minutes of it. Pick another time.`;

/**
 * A look learners can book live now (the user, 2026-12-12: sessions are booked for a look, at its own length and price):
 * on sale live, its artist taking live sessions, not hidden, and with a card that works (the user, 2026-12-15: expired
 * or removed, new bookings pause until they save a new one; sessions already booked go ahead, and can still be moved).
 * Undefined otherwise.
 */
export async function liveLook(lookId: string) {
  return await one<{
    id: string; expert_id: string; title: string; kind: string | null; live_minutes: number; live_price_cents: number; photo_before: string | null; photo_front: string | null;
  }>(
    `SELECT l.id, l.expert_id, l.title, l.kind, l.live_minutes, l.live_price_cents, l.photo_before, l.photo_front
       FROM looks l JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE l.id = ? AND l.status = 'published' AND l.sell_live = 1 AND l.live_minutes > 0 AND l.live_price_cents > 0
        AND l.removed_at IS NULL AND l.held_at IS NULL AND l.hidden_at IS NULL AND l.left_at IS NULL AND l.deleted_at IS NULL
        AND e.live_enabled = 1 AND e.hidden_at IS NULL AND ${CARD_WORKS("e")} AND ${TAX_GIVEN("e")}
        AND NOT EXISTS (SELECT 1 FROM users su WHERE su.id = l.expert_id AND su.suspended_at IS NOT NULL)`,
    lookId,
  );
}

/**
 * Where to choose another time for a booking: its look's booking page while it's taught live, else the artist's list of
 * looks they teach live (which says so when there are none).
 */
export async function bookAgainHref(bookingId: string, expertId: string) {
  const look = (await one<{ look_id: string | null }>("SELECT look_id FROM bookings WHERE id = ?", bookingId))?.look_id;
  return `/experts/${expertId}/book${look && (await liveLook(look)) ? `?look=${look}` : ""}`;
}

/** Holds a slot for PAYMENT_HOLD_MINUTES and creates the payment for it: a session of one look, at its length and price. */
export async function createBooking(input: { lookId: string; userId: string; startsAt: string; recordingConsent: boolean }) {
  if (!input.recordingConsent) throw new BookingError("Please agree to the session being recorded so you can keep the replay.");
  return await tx(async () => {
    // A hidden artist (hideArtist), or a look no longer taught live, takes no new bookings.
    const look = await liveLook(input.lookId);
    if (!look) throw new BookingError("This look isn’t being taught live right now.");
    if (look.expert_id === input.userId) throw new BookingError("That’s you! Live sessions are booked with other artists.");
    await expireLapsedHolds(look.expert_id);
    const slot = (await openSlots(look.expert_id, look.live_minutes)).find((s) => s.startsAt === input.startsAt);
    if (!slot) throw new BookingError("That time was just taken or is no longer available. Please pick another.");
    // Never two sessions at once (2026-12-15): as a learner, or as an artist for someone who teaches too.
    if (await hasSessionThen(input.userId, slot.startsAt, slot.endsAt)) throw new BookingError(YOU_ARE_BUSY);

    const bookingId = newId();
    // The look as it is now is what they book, and what the artist teaches them, whatever changes after (lib/snapshots.ts).
    const snapshotId = await snapshotLook(look.id);
    await run(
      `INSERT INTO bookings (id, expert_id, user_id, look_id, starts_at, ends_at, minutes, status, recording_consent, artist_timezone, snapshot_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_payment', 1, (SELECT timezone FROM users WHERE id = ?), ?)`,
      bookingId, look.expert_id, input.userId, look.id, slot.startsAt, slot.endsAt, look.live_minutes, look.expert_id, snapshotId,
    );
    const payment = await createPayment({
      userId: input.userId,
      expertId: look.expert_id,
      kind: "live",
      refId: bookingId,
      priceCents: look.live_price_cents,
      snapshotId,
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

/** Whether a booking can still be moved, or cancelled by the early rules (lib/booking-rules.ts): more than CUTOFF_HOURS away. */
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

/**
 * The learner's times for the artist to pick from, each marked free or not: another session of the artist's then, or
 * one the learner has booked since they sent them (2026-12-15: never two sessions at once).
 */
export async function pickChoices(b: Booking) {
  const len = b.minutes * 60_000;
  return Promise.all(
    freeTimesOf(b)
      .filter((t) => Date.parse(t) > Date.now())
      .map(async (startsAt) => {
        const endsAt = new Date(Date.parse(startsAt) + len).toISOString();
        return { startsAt, free: !(await hasSessionThen(b.expert_id, startsAt, endsAt, b.id)) && !(await hasSessionThen(b.user_id, startsAt, endsAt, b.id)) };
      }),
  );
}

/**
 * What cancelling would mean, for whoever is cancelling. `refundCents`: what goes back to the learner. `feeCents`: the
 * cancellation fee (what a learner doesn't get back, or what an artist owes).
 */
export type CancelPreview = { allowed: boolean; refundCents?: number; feeCents?: number; message: string; late?: boolean };

/**
 * The learner can't make it within CUTOFF_HOURS and has it recorded instead of cancelling (the user, 2026-12-13,
 * 2026-12-16 and 2026-12-19): until JOIN_GRACE_MINUTES after the start, and only before they've joined. No refund: it
 * goes ahead as a recording for them (cantMakeIt).
 */
export const canSayCantMakeIt = (b: Booking) =>
  b.status === "confirmed" &&
  !b.move_asked_at &&
  !b.learner_away_at &&
  !b.user_joined_at &&
  !beforeCutoff(b) &&
  Date.now() < Date.parse(b.starts_at) + JOIN_GRACE_MINUTES * 60_000;

/**
 * The learner cancels within CUTOFF_HOURS, for the late cancellation fee (the user, 2026-12-19): until the start, and
 * only before they've joined or had it recorded instead (canSayCantMakeIt).
 */
export const canCancelLate = (b: Booking) =>
  b.status === "confirmed" && !b.move_asked_at && !b.learner_away_at && !b.user_joined_at && !beforeCutoff(b) && !hasStarted(b);

/** What having it recorded instead of cancelling means (cantMakeIt), in the learner's confirmation. */
export const recordInsteadMessage = (artist: string) =>
  `There’s no refund. ${artist} is told, and records the look for you at the booked time: the recording stays in your library to watch any time. Made it after all? You can still join.`;

/**
 * What cancelling would mean, in words for whoever is cancelling (lib/booking-rules.ts). Fees by percentage, never in
 * dollars (the user, 2026-12-15): what's really charged shows under What you owe on the Payouts page once it is. A
 * learner's own refund is the exception: the exact dollars they get back (the user, 2026-12-19, #13), less what our team
 * has refunded them already (#3), so a goodwill refund isn't given twice. `payment`: the session's, for its price, what
 * the learner paid and what's been refunded. `late`: within CUTOFF_HOURS.
 */
export function cancelPreview(
  b: Booking,
  by: "user" | "expert",
  payment: { price_cents: number; total_cents: number; tax_cents?: number; tax_artist_cents?: number; user_fee_cents: number; expert_fee_cents: number; refunded_cents?: number } | null | undefined,
): CancelPreview {
  if (hasStarted(b)) return { allowed: false, message: "This session has already started, so it can’t be cancelled." };
  const p = payment ?? { price_cents: 0, total_cents: 0, user_fee_cents: 0, expert_fee_cents: 0 };
  const where = "It’s charged to your card on file, or comes off your next payouts if the card can’t be charged.";
  const late = !beforeCutoff(b);
  if (late && by === "expert") {
    // Allowed, but discouraged (the user, 2026-12-16).
    return {
      allowed: true,
      late: true,
      refundCents: p.total_cents,
      feeCents: artistLateCancelFee(p).total,
      message: `It starts in less than ${CUTOFF_HOURS} hours, and the learner has planned around it, so please only cancel if you really must. They get everything back, and you pay a late cancellation fee: ${CANCEL_PERCENT}% of the price you set for the session, plus the card processing fee, any applicable taxes and the cost of charging your card. ${where}`,
    };
  }
  if (by === "expert") {
    return {
      allowed: true,
      refundCents: p.total_cents,
      feeCents: artistCancelFee(p).total,
      message: `The learner gets everything back, and you pay what refunding them costs us: the card processing fee, plus any applicable taxes and the cost of charging your card. ${where}`,
    };
  }
  // Within CUTOFF_HOURS (the user, 2026-12-19): for the late cancellation fee, unless they've joined or had it recorded
  // instead (canCancelLate), which then stands.
  if (late && !canCancelLate(b)) {
    return {
      allowed: false,
      late: true,
      message: b.learner_away_at
        ? "You’ve asked for it to be recorded for you, so it can’t be cancelled now."
        : b.user_joined_at
          ? "You’ve joined this session, so it can’t be cancelled now."
          : "This session can’t be cancelled now.",
    };
  }
  // What a cancel gives back in all, less what our team has refunded already: the learner ends up with the same either way.
  const full = late ? learnerLateCancelRefund(p) : learnerCancelRefund(p);
  const earlier = Math.max(0, p.refunded_cents ?? 0);
  const refundCents = Math.max(0, full - earlier);
  // The fee in words (the user, 2026-12-12: processing fees can change); what comes back in dollars (#13). Within
  // CUTOFF_HOURS, CANCEL_PERCENT of the price instead of the platform fee (the user, 2026-12-19: "they lose 20% of the
  // session price, card processing fee and taxes, they are not charged the platform fee").
  const fee = `${late ? `${CANCEL_PERCENT}% of the session price` : `the ${LEARNER_SERVICE_PERCENT}% platform fee`}, the card processing fee and any applicable taxes on them`;
  const name = late ? "late cancellation fee" : "cancellation fee";
  const why = late ? `It starts in less than ${CUTOFF_HOURS} hours, so there’s a late cancellation fee. ` : "";
  return {
    allowed: true,
    late,
    refundCents,
    feeCents: p.total_cents - full,
    message:
      p.total_cents <= 0
        ? "Nothing was paid for this session, so there’s nothing to refund."
        : refundCents <= 0
          ? `${why}Our team has already refunded you ${formatUsd(earlier)}, so there’s nothing more to get back: cancelling gives back what you paid, less the ${name} (${fee}).`
          : `${why}You’ll get back ${formatUsd(refundCents)}: what you paid, less the ${name} (${fee})${earlier > 0 ? ` and the ${formatUsd(earlier)} our team already refunded you` : ""}.`,
  };
}

// NOT_CONFIRMING (SQL, true for a booking no artist is confirming this minute) and its parameter confirmingStale() are in
// lib/off-sale.ts, so a request leaving sale respects the same lock (logic audit 2026-12-18, #12).

/**
 * One step of settling a booking that's already decided (a refund, a fee, hiding the artist, a notice): it goes ahead if
 * one before it failed, and a failure is logged rather than stopping the rest.
 */
async function step(what: string, bookingId: string, work: () => Promise<unknown>) {
  try {
    await work();
  } catch (err) {
    console.error(`[bookings] ${what} failed for booking ${bookingId}.`, err);
  }
}

/**
 * `intent`: what the page the person pressed it on offered (CancelSessionForm). A withdraw from a page shown before the
 * artist confirmed isn't turned into a paid cancellation: it's refused, saying so. `expectedRefundCents`: the refund the
 * learner's page showed them (cancelPreview); a different one now is refused (RefundChanged), never made unseen.
 */
export async function cancelBooking(
  bookingId: string,
  actorId: string,
  intent: "withdraw" | "cancel" = "cancel",
  offered?: "early" | "late",
  expectedRefundCents?: number,
) {
  const b = await getBooking(bookingId);
  if (intent === "withdraw" && b?.status === "confirmed" && actorId === b.user_id) {
    throw new BookingError("Your artist has just confirmed this session, so it’s booked and your card has been charged. Refresh the page to see your options.");
  }
  if (!b || (b.status !== "confirmed" && b.status !== "requested")) throw new BookingError("Only confirmed upcoming sessions can be cancelled.");
  const by = actorId === b.expert_id ? "expert" : actorId === b.user_id ? "user" : null;
  if (!by) throw new BookingError("Not your session.");
  // A request the artist hasn't answered: the learner can take it back, and the hold on their card is let go. Not while
  // the artist is confirming it (answerRequest): their card is being charged that minute.
  if (b.status === "requested") {
    if (by === "expert") throw new BookingError("Use Decline to turn down a request.");
    const withdrawn = Number(
      (await run(
        `UPDATE bookings SET status = 'withdrawn', cancelled_at = ? WHERE id = ? AND status = 'requested' AND ${NOT_CONFIRMING}`,
        nowIso(), b.id, confirmingStale(),
      )).changes,
    );
    if (!withdrawn) {
      const now = await getBooking(b.id);
      throw new BookingError(
        now?.status === "requested"
          ? "Your artist is confirming this session right now. Refresh the page in a minute to see it."
          : now?.status === "confirmed"
            ? "Your artist has just confirmed this session, so it’s booked and your card has been charged. Refresh the page to see your options."
            : "The artist has just answered this request. Refresh the page to see it.",
      );
    }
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
  // What the page offered (`offered`: more or less than CUTOFF_HOURS before) still has to hold when it's pressed: a cancel
  // shown earlier and pressed after the mark is refused, never done on rules its person wasn't shown (cancel-policy
  // audit, 2026-12-18): it would now cost the late cancellation fee, for a learner as for an artist.
  if (offered === "early" && preview.late) {
    throw new BookingError(
      by === "user"
        ? `It now starts in less than ${CUTOFF_HOURS} hours, so the rules have changed: cancelling now costs a late cancellation fee. Nothing was cancelled. Refresh the page to see your options.`
        : `It now starts in less than ${CUTOFF_HOURS} hours, so cancelling costs a late cancellation fee. Nothing was cancelled. Refresh the page to see it.`,
    );
  }
  if (offered === "late" && !preview.late) throw new BookingError("This session has just changed. Nothing was cancelled. Refresh the page to see it.");
  if (!preview.allowed) throw new BookingError(preview.message);
  if (by === "user" && expectedRefundCents !== undefined && preview.refundCents !== expectedRefundCents) throw new RefundChanged(preview);
  const status = by === "user" ? (preview.late ? "cancelled_by_user_late" : "cancelled_by_user") : preview.late ? "cancelled_by_expert_late" : "cancelled_by_expert";
  // A new time still waiting for the artist goes with it, and so does an artist's ask to move it.
  const done =
    Number(
      (await run(
        `UPDATE bookings SET status = ?, cancelled_at = ?, proposed_starts_at = NULL, proposed_ends_at = NULL, proposed_at = NULL, move_asked_at = NULL
          WHERE id = ? AND status = 'confirmed'${by === "user" ? " AND learner_away_at IS NULL AND user_joined_at IS NULL" : ""}`,
        status,
        nowIso(),
        b.id,
      )).changes,
    ) > 0;
  if (!done) throw new BookingError("Only confirmed upcoming sessions can be cancelled.");
  await logEvent("booking", b.id, "cancelled", actorId, {
    by: by === "user" ? "learner" : "artist",
    starts_at: b.starts_at,
    late: !!preview.late,
    refund_cents: preview.refundCents ?? null,
    fee_cents: preview.feeCents ?? null,
  });
  const learner = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.user_id))?.name ?? "a learner";
  // The cancellation stands: each step after it goes ahead if one before it fails (a refund Stripe doesn't take is
  // tried again by itself: payments.refundPayment).
  if (by === "user") {
    // The artist isn't paid; their earnings line never says what the learner got back. The learner gets it in writing,
    // with what came back, once the refund has gone through.
    if (b.payment_id) {
      const paymentId = b.payment_id;
      await step("refund", b.id, () =>
        refundPayment(paymentId, preview.late ? `Learner cancelled within ${CUTOFF_HOURS}h` : `Learner cancelled more than ${CUTOFF_HOURS}h ahead`, {
          amountCents: preview.refundCents,
          memo: preview.late ? `${learner} cancelled within ${CUTOFF_HOURS} hours of the start` : `${learner} cancelled more than ${CUTOFF_HOURS} hours before`,
          fault: "learner",
          mail: "learner_cancelled",
        }),
      );
    }
    await step("telling the artist", b.id, () => notifyBooking("booking_cancelled", b.id, b.expert_id));
    return status;
  }
  // The artist cancelled: the learner gets everything back, and the artist owes what that cost, or the late fee.
  if (b.payment_id && payment) {
    const paymentId = b.payment_id;
    await step("refund", b.id, () =>
      refundPayment(paymentId, preview.late ? `Artist cancelled within ${CUTOFF_HOURS}h` : `Artist cancelled more than ${CUTOFF_HOURS}h ahead`, {
        memo: `You cancelled your session with ${learner}`,
        fault: "artist",
      }),
    );
    await step("cancellation fee", b.id, () =>
      chargeArtistFee(b.expert_id, {
        key: `cancel:${b.id}`,
        cents: preview.feeCents ?? 0,
        memo: preview.late
          ? `Late cancellation fee: you cancelled your session with ${learner} within ${CUTOFF_HOURS} hours of it (${CANCEL_PERCENT}% of the price and the card processing fee)`
          : `Cancellation: you cancelled your session with ${learner}, who was refunded in full (the card processing fee)`,
        paymentId,
        // Its GST/HST line names what it is: the late fee, or (more than CUTOFF_HOURS ahead) the card payment's cost.
        fee: preview.late ? "cancellation" : "card",
      }),
    );
  }
  await step("telling the learner", b.id, () => notifyBooking("booking_cancelled", b.id, b.user_id));
  return status;
}

/**
 * The learner can't make a session that starts within CUTOFF_HOURS and has it recorded instead of cancelling (the user,
 * 2026-12-13, 2026-12-16 and 2026-12-19): it goes ahead as a recording for them. The artist is told to record it at the booked time. No refund and no fee, and the artist is paid
 * in full, as for any session; if nothing is recorded, it's as if neither joined (missedByBoth "not_recorded"; the user,
 * 2026-12-16). The learner can still join if they make it after all. Once.
 */
export async function cantMakeIt(bookingId: string, userId: string) {
  const b = await getBooking(bookingId);
  if (!b || b.user_id !== userId) throw new BookingError("Not your session.");
  if (b.learner_away_at) return;
  if (b.status === "confirmed" && !b.move_asked_at && beforeCutoff(b)) {
    throw new BookingError(`It’s more than ${CUTOFF_HOURS} hours away, so you can still move it, or cancel it and get part of your payment back. Refresh the page to see how.`);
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
  // A suspended artist can't sell (the user, 2026-12-12): their requests are declined when it starts (lib/off-sale.ts).
  if (await one("SELECT 1 FROM users WHERE id = ? AND suspended_at IS NOT NULL", artistId)) {
    throw new BookingError("Your account is suspended, so you can’t confirm sessions for now. Reply to our email if you’d like to tell us your side.");
  }
  // Confirming books it, so it needs what booking a new session does (liveLook; the user, 2026-12-15): a card that works
  // and their tax information. Until both are in, it waits, and if its time to confirm runs out it's declined for them,
  // the amount reserved on the learner's card released, as for any request (refuseRequest; logic audit 2026-12-18).
  const ready = await one<{ card_ok: number; saved: number; tax_ok: number }>(
    `SELECT ${CARD_WORKS("e")} AS card_ok, e.card_pm_id IS NOT NULL AS saved, ${TAX_GIVEN("e")} AS tax_ok FROM expert_profiles e WHERE e.user_id = ?`,
    artistId,
  );
  if (!ready?.card_ok) {
    throw new BookingError(
      ready?.saved
        ? "Your card on file has expired. Save a new one on the Payouts page, then confirm this session."
        : "Save a card on the Payouts page, then confirm this session.",
    );
  }
  if (!ready.tax_ok) throw new BookingError("Fill in your tax information on your Payouts page, then confirm this session.");
  // Never two sessions at once (2026-12-15), for either of them.
  const clash = await confirmedClash(b);
  if (clash === "artist") {
    throw new BookingError(`You have another session then, or within ${GAP_MINUTES} minutes of it, so you can’t confirm this one. Decline it, and the learner can choose another time.`);
  }
  if (clash === "learner") {
    throw new BookingError("The learner has another session booked then, so this one can’t be confirmed. Decline it, and they can choose another time.");
  }
  // Claimed while the card is charged: still a request, so nothing says it's booked before it's paid, and a withdraw or
  // the deadline at the same moment leaves it alone (NOT_CONFIRMING). Booked by markPaid once the card is charged.
  const claimed = Number(
    (await run(`UPDATE bookings SET confirming_at = ? WHERE id = ? AND status = 'requested' AND ${NOT_CONFIRMING}`, nowIso(), b.id, confirmingStale())).changes,
  );
  if (!claimed) {
    const now = await getBooking(b.id) ?? b;
    throw new BookingError(now.status === "requested" ? "It’s being confirmed already. Refresh the page in a minute to see it." : answeredAlready(now));
  }
  const charged = b.payment_id ? await capturePayment(b.payment_id) : "failed";
  // Ended meanwhile (declined or withdrawn after the claim had lapsed): its charge went back, the learner was told, and
  // nothing is booked (logic audit 2026-12-18, #12).
  if (charged === "gone") throw new BookingError(answeredAlready(await getBooking(b.id) ?? b));
  if (charged === "unknown") {
    // Stripe's answer was lost and it can't say what happened: nothing changes here, and it can be tried again.
    await run("UPDATE bookings SET confirming_at = NULL WHERE id = ? AND status = 'requested'", b.id);
    throw new BookingError("We couldn’t reach the card company to charge the learner’s card. Nothing has changed: try again in a minute.");
  }
  if (charged === "failed") {
    await run("UPDATE bookings SET status = 'not_confirmed', cancelled_at = ?, confirming_at = NULL WHERE id = ? AND status = 'requested'", nowIso(), b.id);
    if (b.payment_id) await releasePayment(b.payment_id);
    await logEvent("booking", b.id, "card_failed", artistId);
    // The artist did confirm: the learner hears it was their card, not a no from the artist.
    const artist = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id))?.name ?? "Your artist";
    await notifyPayout(b.user_id, {
      title: "Your card couldn’t be charged for your session",
      body: `${artist} confirmed your session, but your card was declined when we charged it, so it isn’t booked. Nothing was charged, and the amount reserved on your card has been released. You can book a time again with another card.`,
      path: `/sessions/${b.id}`,
      ref: b.id,
    }).catch((err) => console.error("[bookings] Couldn't tell the learner their card was declined.", err));
    throw new BookingError("The learner’s card couldn’t be charged, so the session isn’t booked. They’ve been asked to book again with another card.");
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

/** Which of the two has another confirmed session around this one's time (GAP_MINUTES either side): null when neither. */
async function confirmedClash(b: Booking): Promise<"artist" | "learner" | null> {
  const gap = GAP_MINUTES * 60_000;
  const rows = await all<{ expert_id: string; user_id: string }>(
    `SELECT expert_id, user_id FROM bookings
      WHERE id != ? AND status = 'confirmed' AND starts_at < ? AND ends_at > ? AND (expert_id IN (?, ?) OR user_id IN (?, ?))`,
    b.id, new Date(Date.parse(b.ends_at) + gap).toISOString(), new Date(Date.parse(b.starts_at) - gap).toISOString(),
    b.expert_id, b.user_id, b.expert_id, b.user_id,
  );
  if (rows.some((r) => r.expert_id === b.expert_id || r.user_id === b.expert_id)) return "artist";
  return rows.length ? "learner" : null;
}

const answeredAlready = (b: Booking) =>
  b.status === "withdrawn" ? "The learner withdrew this request." : b.status === "not_confirmed" ? "This request was declined." : "This request has already been answered.";

/**
 * A request that won't go ahead (declined, or not answered within CONFIRM_HOURS): the hold on the card is let go and the
 * learner is asked to choose another time. Once: false when it was already answered.
 */
async function refuseRequest(b: Booking, artistId: string | null = null) {
  const off = Number(
    (await run(
      `UPDATE bookings SET status = 'not_confirmed', cancelled_at = ? WHERE id = ? AND status = 'requested' AND ${NOT_CONFIRMING}`,
      nowIso(), b.id, confirmingStale(),
    )).changes,
  );
  if (!off) return false;
  await logEvent("booking", b.id, artistId ? "declined" : "not_answered", artistId);
  if (b.payment_id) await releasePayment(b.payment_id);
  await notifyBooking("booking_not_confirmed", b.id, b.user_id);
  // Not answered in time: the artist hears it was declined for them (2026-12-15).
  if (!artistId) await notifyBooking("booking_not_confirmed", b.id, b.expert_id).catch((err) => console.error("[bookings] Couldn't tell the artist their request lapsed.", err));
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
    await expireLapsedHolds(b.expert_id);
    const slot = (await openSlots(b.expert_id, b.minutes)).find((s) => s.startsAt === startsAt);
    if (!slot) throw new BookingError("That time was just taken or is no longer available. Please pick another.");
    if (await hasSessionThen(userId, slot.startsAt, slot.endsAt, b.id)) throw new BookingError(YOU_ARE_BUSY);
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
  if (b.artist_moves >= MAX_ARTIST_MOVES) throw new BookingError("You’ve already asked to move this session once, so you can’t ask again.");
  if (!beforeCutoff(b)) throw new BookingError(`It starts in less than ${CUTOFF_HOURS} hours, so it can’t be moved now.`);
  const asked = Number(
    (await run(
      "UPDATE bookings SET move_asked_at = ?, artist_moves = artist_moves + 1 WHERE id = ? AND status = 'confirmed' AND move_asked_at IS NULL AND moved_at IS NULL",
      nowIso(), b.id,
    )).changes,
  );
  // Changed meanwhile (cancelled, moved, or asked already in another tab): said, never a silent "done".
  if (!asked) throw new BookingError("This session has just changed. Refresh the page to see it.");
  await logEvent("booking", b.id, "move_asked", artistId, { starts_at: b.starts_at });
  await notifyBooking("booking_move_asked", b.id, b.user_id);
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
  // Not a time they have another session (2026-12-15: never two sessions at once).
  for (const t of picked) {
    if (await hasSessionThen(userId, t, new Date(Date.parse(t) + b.minutes * 60_000).toISOString(), b.id)) {
      const at = formatInZone(t, timezone, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      throw new BookingError(`You have another session around ${at}. Untick that time and send them again.`);
    }
  }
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
  if (!choice.free) throw new BookingError("One of you has another session then. Pick another time, or cancel.");
  const endsAt = new Date(Date.parse(startsAt) + b.minutes * 60_000).toISOString();
  await expireLapsedHolds(b.expert_id);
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
 * as the artist cancelling, and as it ends by CUTOFF_HOURS before the session, by the early rules (the user, 2026-12-16):
 * the learner gets everything back, the artist isn't paid, and owes what that cost (artistCancelFee). Once: false when it
 * had already ended or changed.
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
    const paymentId = b.payment_id;
    await step("refund", b.id, () =>
      refundPayment(paymentId, "No new time chosen after the artist asked to move", {
        memo: "No new time was chosen after you asked to move it, so the learner was refunded",
        fault: "artist",
      }),
    );
    await step("cancellation fee", b.id, () =>
      chargeArtistFee(b.expert_id, {
        key: `not-rebooked:${b.id}`,
        cents: artistCancelFee(p).total,
        memo: `Cancellation: no new time was chosen after you asked to move your session with ${learner}, who was refunded in full (the card processing fee)`,
        paymentId,
        fee: "card",
      }),
    );
  }
  await step("telling the artist", b.id, () => notifyBooking("booking_cancelled", b.id, b.expert_id));
  await step("telling the learner", b.id, () => notifyBooking("booking_cancelled", b.id, b.user_id));
  return true;
}

/**
 * Hides an artist from learners after they missed a session: no matches, profile, sales or new bookings. Once. Requests
 * waiting for their answer are declined, and checkouts closed (lib/off-sale.ts); their booked sessions go ahead.
 */
export async function hideArtist(expertId: string, bookingId: string) {
  const hid = Number((await run("UPDATE expert_profiles SET hidden_at = ?, hidden_booking_id = ? WHERE user_id = ? AND hidden_at IS NULL", nowIso(), bookingId, expertId)).changes);
  if (hid) {
    await artistLeftSale(expertId, { tellArtist: true });
    return;
  }
  // Already hidden by a suspension (sessions booked before it still go ahead): the missed session becomes the reason, so
  // lifting the suspension leaves them hidden until our team shows them again, as after any missed session. The mirror of
  // showArtistAgain (logic audit, 2026-12-18).
  await tx(async () => {
    const wasSuspension = Number((await run("UPDATE users SET suspend_hid = 0 WHERE id = ? AND suspend_hid = 1", expertId)).changes);
    if (wasSuspension) await run("UPDATE expert_profiles SET hidden_booking_id = ?, hidden_note = NULL WHERE user_id = ? AND hidden_at IS NOT NULL", bookingId, expertId);
  });
}

/**
 * Our team looked into a missed session, or a report (lib/moderation.ts), and lets learners see the artist again. What
 * they owe for a missed session still comes off. False when they stay hidden because their account is suspended (the
 * user, 2026-12-12: suspended accounts can't sell): hidden for the suspension alone from now on, so lifting it shows them
 * (admin-moderate.unsuspendAccount).
 */
export async function showArtistAgain(expertId: string): Promise<boolean> {
  const suspended = await one<{ note: string | null }>("SELECT suspended_note AS note FROM users WHERE id = ? AND suspended_at IS NOT NULL", expertId);
  if (suspended) {
    await tx(async () => {
      await run(
        "UPDATE expert_profiles SET hidden_at = COALESCE(hidden_at, ?), hidden_booking_id = NULL, hidden_note = ? WHERE user_id = ? AND left_at IS NULL",
        nowIso(), `Account suspended: ${suspended.note ?? ""}`.trim(), expertId,
      );
      await run("UPDATE users SET suspend_hid = 1 WHERE id = ?", expertId);
    });
    return false;
  }
  // Never one who deleted their artist profile (lib/profile-delete.ts): they stay hidden until they start teaching again.
  await run("UPDATE expert_profiles SET hidden_at = NULL, hidden_booking_id = NULL, hidden_note = NULL WHERE user_id = ? AND left_at IS NULL", expertId);
  return true;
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
    await step("declining a request not answered in time", b.id, () => refuseRequest(b));
  }
  // Requests for a look or an artist that left sale (lib/off-sale.ts): declined, any that came in as it left included.
  await declineUnbookable(timeUp);

  // Moves under way (the artist can't make it). No free times from the learner in time: the session stays as booked
  // (lapseMove). Times sent, but the artist didn't pick one in time: it counts as the artist cancelling (endMovedSession).
  for (const b of await all<Booking>("SELECT * FROM bookings WHERE status='confirmed' AND move_asked_at IS NOT NULL")) {
    if (timeUp()) break;
    if (!b.free_times_at && Date.parse(freeTimesDeadline(b)!) <= Date.now()) await step("a move nobody answered", b.id, () => lapseMove(b, true));
    else if (b.free_times_at && Date.parse(pickDeadline(b)!) <= Date.now()) await step("a move the artist didn't pick a time for", b.id, () => endMovedSession(b));
  }

  // Both have JOIN_GRACE_MINUTES after the start to join (the user, 2026-12-12). An artist who isn't there by then has
  // missed it (markNoShow). A learner who isn't, or said they couldn't make it, gets it as a recording (the user,
  // 2026-12-13): the artist carries on, and it's settled when it ends, below. While the learner is choosing a new time,
  // the booked time is off: those wait for the learner instead.
  const graceOver = new Date(Date.now() - JOIN_GRACE_MINUTES * 60_000).toISOString();
  for (const b of await all<Booking>("SELECT * FROM bookings WHERE status='confirmed' AND move_asked_at IS NULL AND starts_at <= ? AND expert_joined_at IS NULL", graceOver)) {
    if (timeUp()) break;
    await step("a session the artist didn't join", b.id, () => markNoShow(b));
  }
  // Sessions now over: both were there (completed), or the artist recorded it for a learner who wasn't ('no_show_user').
  // One running over is over once the artist has left the room (inOvertime; the user, 2026-12-15), and any is over at
  // once when someone pressed Leave and ended it (endByLeaving; the user, 2026-12-19), before its booked end too.
  for (const b of await all<Booking>("SELECT * FROM bookings WHERE status='confirmed' AND move_asked_at IS NULL AND (ends_at <= ? OR ended_at IS NOT NULL)", now)) {
    if (timeUp()) break;
    if (!b.expert_joined_at) {
      await step("a session the artist didn't join", b.id, () => markNoShow(b));
      continue;
    }
    if (inOvertime(b)) continue;
    // A learner who wasn't there gets it as a recording; with none saved at all, it's as if neither joined (the user,
    // late 2026-12-15: "if Learner doesn't join within 15 minutes and artist doesnt record the look, treat it as
    // neither joins").
    if (!b.user_joined_at) {
      const recording = await recordingState(b);
      // Cloudflare is still saving it: settled at a later run, once it has.
      if (recording === "saving") continue;
      if (recording === "none") {
        await step("a session nothing was recorded of", b.id, () => missedByBoth(b, "not_recorded"));
        continue;
      }
    }
    const recorded = !b.user_joined_at;
    // Only if the artist still hasn't been back in the room for REJOIN_MINUTES (inOvertime, on what's there now): one
    // who came back while this run was getting to it carries on (logic audit 2026-12-18). Ended by leaving: over at once.
    const done = Number((await run(
      "UPDATE bookings SET status = ? WHERE id = ? AND status = 'confirmed' AND (ended_at IS NOT NULL OR expert_seen_at IS NULL OR expert_seen_at < ?)",
      recorded ? "no_show_user" : "completed", b.id, new Date(Date.now() - REJOIN_MINUTES * 60_000).toISOString(),
    )).changes) > 0;
    if (!done) continue;
    await step("closing the call", b.id, () => closeCall(b.id));
    const ranOver = Math.round((Date.parse(sessionEnd(b)) - Date.parse(b.ends_at)) / 60_000);
    await logEvent("booking", b.id, recorded ? "recorded_for_learner" : "completed", null, {
      learner_joined: b.user_joined_at,
      artist_joined: b.expert_joined_at,
      ...(ranOver > 0 ? { ended_at: sessionEnd(b), ran_over_minutes: ranOver } : {}),
      ...(b.ended_at ? { ended_by_leaving: b.ended_by, ended_at: b.ended_at } : {}),
      // The last time each was in the room: for a report that the session was cut short.
      artist_last_seen: b.expert_seen_at,
      learner_last_seen: b.user_seen_at,
      ...(recorded ? { learner_said_away: b.learner_away_at } : {}),
    });
    // Paid in full either way, once the learner's REPORT_HOURS are up (the user, 2026-12-13: no refund, no fee).
    if (b.payment_id) await step("starting the learner's time to report a problem", b.id, () => startReportWindow(b));
    const learner = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.user_id))?.name ?? "the learner";
    await notifyPayout(b.expert_id, {
      title: recorded ? `${learner} didn’t join, so it was recorded for them` : "How did your session go?",
      body: recorded
        ? `Thanks for carrying on. Tick what you did in the session, and send it. You’re paid in full once it’s in and ${learner} has sent their checklist, or ${REPORT_HOURS} hours after the session if they don’t.`
        : `Tick what you did in your session with ${learner}, and send it. You’re paid for the session once it’s in and ${learner} has sent their checklist, or ${REPORT_HOURS} hours after the session if they don’t.`,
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
        body: `Tick its checklist within ${REPORT_HOURS} hours, so we know it had everything. If something was missing, tell us there, and ${artist} isn’t paid for the session until our team has looked into it. Once it’s sent, you can’t report a problem with it later.`,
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
    await step("starting the learner's time to report a problem", b.id, () => startReportWindow(b));
  }
  await sendReminders();
}

/**
 * The learner's REPORT_HOURS to report a problem start when the session ends, running over included: the artist's
 * share is theirs, and sent, after that (lib/payouts.ts).
 */
async function startReportWindow(b: Booking) {
  if (!b.payment_id) return;
  // From when it really ended: later than booked when the look took longer (sessionEnd). Read again now that it's closed
  // (notePresence stops then), so the pay waits exactly as long as the learner's time to report a problem
  // (problem-reports.reportDeadline), a last check-in from the room as it closed included (logic audit 2026-12-18).
  const ended = sessionEnd((await one<Pick<Booking, "ends_at" | "expert_seen_at" | "ended_at">>("SELECT ends_at, expert_seen_at, ended_at FROM bookings WHERE id = ?", b.id)) ?? b);
  const at = reportWindowEnd(ended < nowIso() ? ended : nowIso());
  await run("UPDATE ledger SET available_at = ? WHERE payment_id = ? AND available_at = ?", at, b.payment_id, SESSION_HOLD);
}

/**
 * The artist didn't join within JOIN_GRACE_MINUTES (the user, 2026-12-12). When the learner was there: the learner gets
 * everything back, and the artist owes the no-show fee (noShowFee) and is hidden from learners until our team has looked
 * into it. When the learner wasn't there either, even if they'd said they couldn't make it (the user, 2026-12-15: treated
 * as neither joining): missedByBoth. Marked once, and only while the artist still hasn't joined. Each step after that
 * goes ahead if one before it fails.
 */
async function markNoShow(b: Booking) {
  if (b.expert_joined_at) return;
  if (!b.user_joined_at) return missedByBoth(b);
  const marked =
    Number((await run("UPDATE bookings SET status='no_show_expert' WHERE id=? AND status='confirmed' AND expert_joined_at IS NULL", b.id)).changes) > 0;
  if (!marked) return;
  await step("noting it", b.id, () => logEvent("booking", b.id, "artist_no_show", null, { learner_joined: b.user_joined_at, learner_said_away: b.learner_away_at }));
  await step("closing the call", b.id, () => closeCall(b.id));
  const p = b.payment_id ? await getPayment(b.payment_id) : undefined;
  if (b.payment_id && p) {
    const paymentId = b.payment_id;
    // The learner's email says what came back, once it has gone through.
    await step("refund", b.id, () =>
      refundPayment(paymentId, "Artist didn’t join the session", { memo: "You didn’t join, so the learner was refunded", fault: "artist", mail: "no_show" }),
    );
    const learner = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.user_id))?.name ?? "a learner";
    await step("no-show fee", b.id, () =>
      chargeArtistFee(b.expert_id, {
        key: `no-show:${b.id}`,
        cents: noShowFee(p).total,
        memo: `No-show fee: you didn’t join your session with ${learner} (${CANCEL_PERCENT}% of the price and the card processing fee, as for a late cancellation)`,
        paymentId,
        fee: "no-show",
      }),
    );
  }
  await step("hiding the artist", b.id, () => hideArtist(b.expert_id, b.id));
  await step("telling the artist", b.id, () => notifyBooking("session_missed", b.id, b.expert_id));
  // On the learner's Notifications page too; the refund email says the rest (or this does, with nothing paid).
  await step("telling the learner", b.id, () => notifyBooking("session_missed", b.id, b.user_id, { mail: !(b.payment_id && p) }));
}

/**
 * Whether anything of a session that's over was recorded: "saved", "none", or "saving" while Cloudflare, which records it
 * in its cloud (lib/call-recordings.ts), is still saving it. A recording kept in our storage counts too (the artist's
 * browser recorded sessions before 2026-12-18). Cloudflare not answering counts as still saving, for a while.
 */
async function recordingState(b: Booking): Promise<"saved" | "none" | "saving"> {
  const { sessionRecordingState } = await import("./call-recordings");
  const cloud = await sessionRecordingState(b.id, sessionEnd(b)).catch((err) => {
    console.error(`[bookings] Couldn't ask Cloudflare about session ${b.id}'s recording.`, err);
    return "saving" as const;
  });
  if (cloud === "saved") return "saved";
  if (await one("SELECT 1 FROM recordings r JOIN files f ON f.id = r.file_id WHERE r.booking_id = ? AND f.size > 0", b.id)) return "saved";
  return cloud;
}

/** The session is settled: its recording stops and its meeting on Cloudflare closes (lib/call-recordings.ts). */
async function closeCall(bookingId: string) {
  await (await import("./call-recordings")).closeSessionCall(bookingId);
}

/** A session that ended as if neither joined, though the artist was there: the learner wasn't, and nothing was recorded. */
export const notRecorded = (b: Pick<Booking, "status" | "expert_joined_at"> & { learner_away_at?: string | null }) =>
  b.status === "no_show_both" && (!!b.expert_joined_at || !!b.learner_away_at);

/**
 * Neither of them joined, or the artist didn't and the learner had said they couldn't make it (the user, 2026-12-13 and
 * 2026-12-15): the learner gets back what they paid less the card payment's cost and their platform fee
 * (missedByBothRefund), the artist isn't paid, and nothing else happens to the artist: no fee, and they stay visible.
 * The same when the artist came but the learner didn't, and nothing was recorded for them (`why` "not_recorded"; the
 * user, late 2026-12-15): it's marked the same way, and says so (notRecorded). Both are told; only the learner hears
 * about the refund. Marked once, and only while the learner hasn't joined (nor the artist, when neither did). Each step
 * after that goes ahead if one before it fails.
 */
async function missedByBoth(b: Booking, why: "neither" | "not_recorded" = "neither") {
  const marked =
    Number(
      (await run(
        `UPDATE bookings SET status='no_show_both' WHERE id=? AND status='confirmed' AND user_joined_at IS NULL AND expert_joined_at IS ${why === "neither" ? "NULL" : "NOT NULL"}`,
        b.id,
      )).changes,
    ) > 0;
  if (!marked) return;
  await step("noting it", b.id, () =>
    logEvent("booking", b.id, why === "neither" ? "neither_joined" : "not_recorded", null, {
      starts_at: b.starts_at,
      learner_said_away: b.learner_away_at,
      ...(why === "not_recorded" ? { artist_joined: b.expert_joined_at, artist_last_seen: b.expert_seen_at } : {}),
    }),
  );
  await step("closing the call", b.id, () => closeCall(b.id));
  const p = b.payment_id ? await getPayment(b.payment_id) : undefined;
  if (b.payment_id && p) {
    const paymentId = b.payment_id;
    await step("refund", b.id, () =>
      refundPayment(paymentId, why === "neither" ? "Neither the learner nor the artist joined" : "The learner didn’t join, and nothing was recorded for them", {
        // Less what our team refunded before (the user, 2026-12-19, #3): it comes to the same in all.
        amountCents: Math.max(0, missedByBothRefund(p) - p.refunded_cents),
        memo:
          why === "neither"
            ? "Neither of you joined, so you weren’t paid for this session"
            : "The learner didn’t join and nothing was recorded for them, so you weren’t paid for this session",
        fault: "learner",
        mail: "missed_both",
      }),
    );
  }
  // The email says what comes back, so the learner's notice isn't emailed too.
  await step("telling the learner", b.id, () => notifyBooking("session_missed", b.id, b.user_id, { mail: !(b.payment_id && p) }));
  await step("telling the artist", b.id, () => notifyBooking("session_missed", b.id, b.expert_id));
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
    // A learner who asked for a recording within the cutoff (learner_away_at) gets no reminder to join, only the artist's.
    for (const to of b.learner_away_at ? [b.expert_id] : [b.user_id, b.expert_id]) {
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

/** The last time the artist was in the room, in ms (0 if they haven't been). The artist does the look, so it's their being there that keeps a session going. */
const artistLastSeen = (b: Pick<Booking, "expert_seen_at">) => (b.expert_seen_at ? Date.parse(b.expert_seen_at) : 0);

/**
 * Past its booked end, still going while the look is finished (the user, 2026-12-15, no limit): the artist came, and is
 * still in the room, or left less than REJOIN_MINUTES ago (a dropped call can come back).
 */
export function inOvertime(
  b: Pick<Booking, "status" | "ends_at" | "expert_joined_at" | "expert_seen_at"> & { ended_at?: string | null },
  now = Date.now(),
) {
  return b.status === "confirmed" && !b.ended_at && now > Date.parse(b.ends_at) && !!b.expert_joined_at && now - artistLastSeen(b) <= REJOIN_MINUTES * 60_000;
}

/**
 * When the session really ended: when someone pressed Leave and ended it (endByLeaving), earlier or later than booked;
 * otherwise its booked end, or later if it ran over (the last time the artist was in the room).
 */
export const sessionEnd = (b: Pick<Booking, "ends_at" | "expert_seen_at"> & { ended_at?: string | null }) =>
  b.ended_at ?? new Date(Math.max(Date.parse(b.ends_at), artistLastSeen(b))).toISOString();

/** Whether it's under way or still to come: before its booked end, or running over (inOvertime), and nobody ended it. */
export const stillOn = (b: Booking) => b.status === "confirmed" && !b.ended_at && (!hasEnded(b) || inOvertime(b));

/** Whether the session is over for the room: someone ended it by leaving, or it's past its booked end and not running over. */
export const isOver = (b: Booking) => !!b.ended_at || (hasEnded(b) && !inOvertime(b));

/**
 * Whether pressing Leave now ends the session for both of them (the user, 2026-12-19: "the call is open when one person
 * joins and ends when either deliberately leaves"): once it has started, and the other person has been in the room too,
 * or the minutes to join are over (a learner who isn't there by then can't come in: the artist records it for them).
 * Before that, leaving is only stepping out, and they can come back in. A dropped connection is never leaving.
 */
export function leaveEnds(b: Booking, now = Date.now()) {
  if (b.status !== "confirmed" || b.ended_at || b.move_asked_at || now < Date.parse(b.starts_at)) return false;
  return (!!b.user_joined_at && !!b.expert_joined_at) || now > Date.parse(graceEnds(b));
}

/**
 * Someone pressed Leave and chose to end the session (leaveEnds): it's over for both of them from now. The recording
 * stops and the meeting closes on Cloudflare (closeCall), so the other person's room ends too, and the session is
 * settled at the next run of the jobs (settleBookings), from this time. Returns whether it's ended.
 */
export async function endByLeaving(b: Booking, by: "artist" | "learner") {
  if (!leaveEnds(b)) return false;
  const at = nowIso();
  const done = Number((await run("UPDATE bookings SET ended_at = ?, ended_by = ? WHERE id = ? AND status = 'confirmed' AND ended_at IS NULL", at, by, b.id)).changes) > 0;
  if (!done) return !!(await getBooking(b.id))?.ended_at;
  await logEvent("booking", b.id, "ended_by_leaving", by === "artist" ? b.expert_id : b.user_id, { by, booked_end: b.ends_at });
  await step("closing the call", b.id, () => closeCall(b.id));
  return true;
}

/**
 * Whether the room is open to `role` (both when left out): from JOIN_EARLY_MINUTES before the start until the look is
 * finished, past the booked end if it runs over (inOvertime). After JOIN_GRACE_MINUTES from the start, only for
 * whoever was there in time (the user, 2026-12-12: whoever isn't has missed it): an artist carries on and records it for
 * a learner who didn't come (the user, 2026-12-13), and a learner who was there can come back after a dropped
 * connection while the artist is.
 */
export function canJoin(b: Booking, role?: "learner" | "artist") {
  const now = Date.now();
  const start = Date.parse(b.starts_at);
  if (b.status !== "confirmed" || b.move_asked_at || b.ended_at) return false;
  if (now < start - JOIN_EARLY_MINUTES * 60_000) return false;
  if (now > Date.parse(b.ends_at) && !inOvertime(b, now)) return false;
  if (now <= start + JOIN_GRACE_MINUTES * 60_000) return true;
  if (role === "artist") return !!b.expert_joined_at;
  return !!b.user_joined_at && !!b.expert_joined_at;
}

/** How recently someone checked in from the room to count as being in it: the rooms check in every few seconds. */
const IN_ROOM_MS = 45_000;

/**
 * Someone came into the session's room: the other person, if they aren't there, is told (the user, 2026-12-17: "When one
 * is in the room, the other gets a 'Nia is in the room – join now' notice instead of a ringing call"). Once a session for
 * each of them, on their Notifications page, by push and by email. Not a learner who said they can't make it: it's
 * recorded for them anyway. `b` is the booking as it was before this person checked in.
 */
export async function noticeInRoom(b: Booking, joined: "expert" | "user") {
  if (joined === "expert" && b.learner_away_at) return;
  const to = joined === "expert" ? b.user_id : b.expert_id;
  const seen = joined === "expert" ? b.user_seen_at : b.expert_seen_at;
  if (seen && Date.now() - Date.parse(seen) < IN_ROOM_MS) return;
  // Told already (rejoining after a dropped call, say): no need to check again under the lock (`once`, which is what
  // keeps two quick joins from sending it twice).
  if (await one("SELECT 1 FROM notifications WHERE user_id = ? AND booking_id = ? AND kind = 'in_room'", to, b.id)) return;
  await notifyBooking("in_room", b.id, to, { once: true });
}

/**
 * Notes that the artist or learner is in the room: each room checks in every few seconds while it's open (the signal
 * route), and it's written at most every 15 seconds. It's how the site knows a session running over is still going.
 */
export async function notePresence(bookingId: string, role: "expert" | "user") {
  const col = role === "expert" ? "expert_seen_at" : "user_seen_at";
  const now = nowIso();
  // Only while it's on: once it's closed (settleBookings), when it ended is fixed, and so is the learner's time to report.
  await run(`UPDATE bookings SET ${col} = ? WHERE id = ? AND status = 'confirmed' AND ended_at IS NULL AND (${col} IS NULL OR ${col} < ?)`, now, bookingId, new Date(Date.now() - 15_000).toISOString());
  // Joining counts from the start (2026-12-15): the room opens JOIN_EARLY_MINUTES before, and someone who came early
  // and is still there at the start has joined then. Only within the minutes to join, as for the room itself (canJoin).
  const joined = role === "expert" ? "expert_joined_at" : "user_joined_at";
  const graceFrom = new Date(Date.now() - JOIN_GRACE_MINUTES * 60_000).toISOString();
  const stamped = Number(
    (await run(`UPDATE bookings SET ${joined} = ? WHERE id = ? AND ${joined} IS NULL AND status = 'confirmed' AND ended_at IS NULL AND starts_at <= ? AND starts_at >= ?`, now, bookingId, now, graceFrom)).changes,
  );
  if (stamped) await logEvent("booking", bookingId, role === "expert" ? "artist_joined" : "learner_joined", null, { in_room_at_start: true });
}
