import "server-only";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import webpush from "web-push";
import { DateTime } from "luxon";
import { all, one, run, tx, newId, DATA_DIR } from "./db";
import { matchScore, SHORTLIST_THRESHOLD } from "./face";
import { getFaceProfile, toMatchProfile, type FaceProfileRow } from "./queries";
import { mailBookingNotice, mailLookReview, mailModerationNotice, mailPayoutNotice } from "./mails";
import {
  BOOKING_WINDOW_DAYS,
  CONFIRM_HOURS,
  CUTOFF_HOURS,
  JOIN_EARLY_MINUTES,
  JOIN_GRACE_MINUTES,
  MOVE_ANSWER_HOURS,
  REPORT_HOURS,
  CANCEL_PERCENT,
  learnerFeeWords,
  artistCancelFee,
  artistLateCancelFee,
  noShowFee,
  freeTimesDeadline,
  pickDeadline,
  lengthWords,
} from "./booking-rules";
import { cardTotal, formatUsd, withCardFee } from "./money";
import { taxIn } from "./sales-tax";
import { LISTED } from "./card-sql";
import { aPercent } from "./text";
import { formatInZone } from "./zones";
import { orderNumber } from "./order-number";

// Notifications: an entry on the person's Notifications page and, on devices where they turned it on, a push
// notification. Kinds: an artist who joined later has become a learner's match; a live session was requested, confirmed
// or not, cancelled or moved, or a new time asked for (told to the other side); our team verified an artist's video, or
// sent it back with a note; reminders before a session; and money: payouts sent to an artist, something they owe
// charged to their card, a problem report decided.

type Keys = { publicKey: string; privateKey: string };

/**
 * The VAPID keys that sign push messages: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY. On a computer running the site for
 * development, a pair is made once and kept in data/vapid.json when they're not set; a live site has no disk of its
 * own to keep them on (Netlify), so without both it sends no push messages and offers none: null. Changing them means
 * every device has to turn notifications on again.
 */
let keys: Keys | null | undefined;
export function vapidKeys(): Keys | null {
  if (keys !== undefined) return keys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else if (process.env.NODE_ENV === "production") {
    console.error("[push] Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY: until then no push notifications are offered or sent.");
    return (keys = null);
  } else {
    const file = join(DATA_DIR, "vapid.json");
    if (existsSync(file)) keys = JSON.parse(readFileSync(file, "utf8")) as Keys;
    else {
      keys = webpush.generateVAPIDKeys();
      mkdirSync(DATA_DIR, { recursive: true });
      writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
    }
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || `mailto:${process.env.CONTACT_EMAIL || "hello@blurbule.com"}`, keys.publicKey, keys.privateKey);
  return keys;
}

export const unreadCount = async (userId: string) =>
  (await one<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL", userId))!.n;

/** Sends one push message to every device the person turned notifications on for. Devices that have gone are forgotten. */
export async function sendPush(userId: string, message: { title: string; body: string; url: string }) {
  const subs = await all<{ endpoint: string; p256dh: string; auth: string }>("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?", userId);
  if (!subs.length || !vapidKeys()) return;
  await Promise.all(
    subs.map((s) =>
      webpush
        .sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(message), { TTL: 60 * 60 * 24 })
        .catch(async (err: { statusCode?: number }) => {
          if (err.statusCode === 404 || err.statusCode === 410) await run("DELETE FROM push_subscriptions WHERE endpoint = ?", s.endpoint);
        }),
    ),
  );
}

/**
 * Called when an artist publishes their first look, which is when they start appearing in matches: every learner they
 * now match is told, once. Learners who join afterwards simply see the artist in their matches.
 */
export async function notifyNewMatch(expertId: string) {
  const expertFace = await getFaceProfile(expertId, "artist");
  const artist = await one<{ name: string; hidden_at: string | null; listed: number }>(
    `SELECT u.display_name AS name, p.hidden_at, ${LISTED("p")} AS listed FROM users u LEFT JOIN expert_profiles p ON p.user_id = u.id WHERE u.id = ?`,
    expertId,
  );
  // A hidden artist (bookings.hideArtist) isn't anyone's match until our team shows them again, and one whose tax
  // information isn't in yet, or whose card doesn't work, until it is (queries.VISIBLE; saveTaxDetails and
  // artist-card.saveCard tell their matches then).
  if (!expertFace || !artist || artist.hidden_at || !Number(artist.listed)) return;
  const expert = toMatchProfile(expertFace);
  const learners = await all<FaceProfileRow>(
    // Every learner's face but the artist's own: someone who learns and teaches is never their own match.
    "SELECT f.* FROM face_profiles f JOIN users u ON u.id = f.user_id WHERE f.side = 'learner' AND u.learner_since IS NOT NULL AND u.id != ?",
    expertId,
  );
  for (const row of learners) {
    const { score } = matchScore(toMatchProfile(row), expert);
    if (score < SHORTLIST_THRESHOLD) continue;
    const added = (await run(
      "INSERT OR IGNORE INTO notifications (id, user_id, kind, expert_id, score) VALUES (?, ?, 'new_match', ?, ?)",
      newId(), row.user_id, expertId, score,
    )).changes;
    if (added) {
      await sendPush(row.user_id, {
        title: `Ping! ${artist.name} is a new Blurbule match`,
        body: `${aPercent(score)} match with your features. Come see their looks.`,
        url: `/experts/${expertId}`,
      });
    }
  }
}

export type BookingNotice =
  | "booking_new" | "booking_cancelled" | "booking_moved" | "booking_move_asked" | "booking_time_chosen" | "session_missed"
  | "booking_requested" | "booking_confirmed" | "booking_not_confirmed" | "move_requested" | "move_confirmed" | "move_not_confirmed"
  | "session_reminder" | "learner_away" | "in_room";

/** When a session is, in the reader's own time zone: "Tue, Dec 8, 10:00 AM EST". */
const when = (iso: string, timezone: string) =>
  formatInZone(iso, timezone, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

/**
 * The GST/HST charged on an artist's cancellation or no-show fee for a booking (aliased `b`), if any
 * (payments.chargeArtistFee): for the words of the notice that says they owe it.
 */
export const FEE_TAX_SQL = (b = "b") =>
  `(SELECT -SUM(ft.amount_cents) FROM ledger ft WHERE ft.type = 'charge'
     AND ft.charge_key IN ('gst-charge:cancel:' || ${b}.id, 'gst-charge:not-rebooked:' || ${b}.id, 'gst-charge:no-show:' || ${b}.id))`;

/** The province whose GST/HST that was, for the GST/HST on the card fee of charging it (feeWords). */
export const FEE_TAX_PROVINCE_SQL = (b = "b") =>
  `(SELECT MAX(ft.tax_province) FROM ledger ft WHERE ft.type = 'charge'
     AND ft.charge_key IN ('gst-charge:cancel:' || ${b}.id, 'gst-charge:not-rebooked:' || ${b}.id, 'gst-charge:no-show:' || ${b}.id))`;

/**
 * What an artist really owes (they cancelled, or didn't join), as their card is charged for it when the session's price
 * is known: "the $13.17 no-show fee: 20% of the price, …", with the GST/HST on it for an artist living in Canada
 * (fee_tax_cents). Else in percentages. A fee that only might be owed, in a notice explaining what would happen, is named
 * by its percentage alone, never in dollars (the user, 2026-12-15: "keep this simple, it shouldnt have exact numbers,
 * percentages and stuff are fine"). "cancellation": more than CUTOFF_HOURS before, what refunding the learner cost (the
 * card payment's cost); "late cancellation": within it (the user, 2026-12-16).
 */
function feeWords(
  name: "no-show" | "cancellation" | "late cancellation",
  b: { price_cents?: number | null; total_cents?: number | null; expert_fee_cents?: number | null; fee_tax_cents?: number | null; fee_tax_province?: string | null },
) {
  // The no-show fee is the late cancellation fee (the user, 2026-12-18: "artist no show is treated like they canceled
  // within 24h"; booking-rules.noShowFee).
  const parts = name === "cancellation" ? "the card processing fee" : `${CANCEL_PERCENT}% of the price, the card processing fee`;
  const what = name === "cancellation" ? "what refunding the learner cost" : `the ${name} fee`;
  if (!b.price_cents || !b.total_cents || b.expert_fee_cents == null) return `${what}: ${parts.replace(/, the card/, " and the card")}`;
  const fee = (name === "no-show" ? noShowFee : name === "late cancellation" ? artistLateCancelFee : artistCancelFee)({
    price_cents: b.price_cents, total_cents: b.total_cents, user_fee_cents: 0, expert_fee_cents: b.expert_fee_cents,
  });
  const feeTax = Number(b.fee_tax_cents ?? 0);
  // Charged with the card fee, and GST/HST on that card fee too where the fee had it (payments.settleCharge; the user, 2026-12-19).
  const charge = feeTax > 0 && b.fee_tax_province
    ? cardTotal(fee.total + feeTax, (cardFee) => taxIn(b.fee_tax_province!, cardFee))
    : { total: feeTax > 0 ? withCardFee(fee.total + feeTax) : fee.charged, tax: 0 };
  const tax = feeTax + charge.tax;
  const amount = formatUsd(charge.total);
  return name === "cancellation"
    // The tax as "taxes" (the user, 2026-12-18: "use applicable taxes, dont specifiy GST/HST on the site unless absolutely necessary").
    ? `${what}, ${amount}: ${parts}${tax > 0 ? `, ${formatUsd(tax)} in taxes,` : ""} and the cost of charging your card`
    : `the ${amount} ${name} fee: ${parts}${tax > 0 ? `, ${formatUsd(tax)} in taxes,` : ","} and the cost of charging your card`;
}

/**
 * The words for a booking notice, for whoever receives it. Used for the push message, the email and the Notifications
 * page, which reads the booking as it is now: so the move notices never name the time that was given up, and a new time
 * is named only while it waits for an answer.
 */
/** What's kept when neither joins, in words, by the prices the session was paid at (booking-rules.learnerFeeWords). */
const missedWords = (b: { price_cents?: number | null; user_fee_cents?: number | null }) =>
  learnerFeeWords(b.price_cents && b.user_fee_cents != null ? { price_cents: b.price_cents, user_fee_cents: b.user_fee_cents } : null).missed;

export function bookingNoticeText(
  kind: BookingNotice,
  b: {
    starts_at: string; minutes: number; status?: string; move_asked_at?: string | null; free_times_at?: string | null; proposed_starts_at?: string | null;
    /** The look it's booked for, named in request notices; null for sessions booked before looks were taught live. */
    look_title?: string | null;
    /** Why a request was declined without the artist's answer (lib/off-sale.ts): the look or the artist left sale. */
    declined_reason?: string | null;
    /** The learner said they aren't free at another time (rather than not answering) when the artist asked to move it. */
    said_not_free?: boolean | number | null;
    /** The session's price, what the learner paid and the artist's platform fee, when known: an artist's fee is then named in dollars. */
    price_cents?: number | null; total_cents?: number | null; expert_fee_cents?: number | null;
    /** What was added to the price for the learner: the learner's fees are named by the prices it was paid at. */
    user_fee_cents?: number | null;
    /** When the artist joined: a session marked as if neither joined, though they did, had nothing recorded (bookings.notRecorded). */
    expert_joined_at?: string | null;
    /** When the learner asked for a recording within CUTOFF_HOURS: it was to go ahead as one for them (bookings.cantMakeIt). */
    learner_away_at?: string | null;
    /** The GST/HST charged on the artist's fee for it (FEE_TAX_SQL), and its province (FEE_TAX_PROVINCE_SQL). */
    fee_tax_cents?: number | null;
    fee_tax_province?: string | null;
  },
  other: string,
  toArtist: boolean,
  timezone: string,
  /** When the notice was sent, for the Notifications page: a reminder still says "tomorrow" as it did then. */
  sentAt?: string,
) {
  const at = when(b.starts_at, timezone);
  const look = b.look_title ? `“${b.look_title}”` : null;
  // The real deadlines for a move (booking-rules): MOVE_ANSWER_HOURS, and never past the cutoff. Once the move is over
  // (the Notifications page reads the booking as it is now), the rule in hours instead.
  const timesBy = b.move_asked_at ? freeTimesDeadline({ starts_at: b.starts_at, move_asked_at: b.move_asked_at }) : null;
  const pickBy = b.move_asked_at && b.free_times_at ? pickDeadline({ starts_at: b.starts_at, free_times_at: b.free_times_at }) : null;
  switch (kind) {
    case "booking_requested":
      return { title: `${other} asked for a session`, body: `${look ? `${look}, ` : ""}${at}, ${lengthWords(b.minutes)}. Confirm it within ${CONFIRM_HOURS} hours, or it’s declined for you.` };
    case "booking_confirmed":
      return { title: `${other} confirmed your session`, body: `${look ? `${look}, ` : ""}${at}, ${lengthWords(b.minutes)}. Your card has been charged, and it’s under Sessions.` };
    case "booking_not_confirmed":
      // The artist is told only when it wasn't their answer: they didn't answer in time, or our team or the site took the
      // look or the artist off sale (lib/off-sale.ts). A title true of every case, so a list of titles never misleads.
      if (toArtist) {
        return {
          title: `${other}’s request was declined`,
          body:
            b.declined_reason === "look"
              ? `${look ?? "The look"} can’t be booked right now, so the request for ${at} was declined for you. Nothing was charged.`
              : b.declined_reason === "artist"
                ? `Learners can’t book you right now, so the request for ${at} was declined for you. Nothing was charged.`
                : `You didn’t answer the request for ${look ? `${look} on ` : ""}${at} within ${CONFIRM_HOURS} hours, so it was declined for you. Nothing was charged, and the time is open again.`,
        };
      }
      return {
        title: `Your request to ${other} wasn’t confirmed`,
        body:
          b.declined_reason === "look"
            ? `${look ?? "This look"} can’t be booked live right now. Your card wasn’t charged, and the amount reserved on it has been released.`
            : b.declined_reason === "artist"
              ? `${other} isn’t taking live sessions right now. Your card wasn’t charged, and the amount reserved on it has been released.`
              : `${look ? `${look}, ${at}. ` : ""}Your card wasn’t charged, and the amount reserved on it has been released. Choose another time from ${other}’s calendar.`,
      };
    // The artist can't make it (the user, 2026-12-12): the learner sent the times they're free.
    case "move_requested":
      return {
        title: `${other} sent their free times`,
        body: `Pick one ${pickBy ? `by ${when(pickBy, timezone)}` : `within ${MOVE_ANSWER_HOURS} hours`} and your session moves there. If none works, cancel it. If you don’t pick one in time, it counts as cancelling.`,
      };
    // The learner moved their session to one of the artist's free times.
    case "move_confirmed":
      return { title: "Your session has moved", body: `It’s now ${at}, and it can’t be moved again.` };
    // No free times from the learner, who said they aren't free or didn't answer in time: the booked time stands. The
    // artist can keep it or cancel it: until CUTOFF_HOURS before for what refunding the learner costs, after that for the
    // late cancellation fee (the user, 2026-12-16).
    case "move_not_confirmed": {
      const cancelBy = new Date(Date.parse(b.starts_at) - CUTOFF_HOURS * 3_600_000).toISOString();
      return toArtist
        ? {
            title: b.said_not_free ? `${other} isn’t free at another time` : `${other} didn’t send their free times`,
            body:
              Date.parse(cancelBy) > Date.now()
                ? `Your session stays at ${at}. Keep it, or cancel it: ${other} gets everything back, and you pay what that costs us (the card processing fee, plus any applicable taxes and the cost of charging your card) if you cancel by ${when(cancelBy, timezone)}. After that, cancelling costs a late cancellation fee of ${CANCEL_PERCENT}% of the price you set for the session, plus the card processing fee, any applicable taxes and the cost of charging your card.`
                : `Your session stays at ${at}, so please join it as booked. Cancelling now costs a late cancellation fee of ${CANCEL_PERCENT}% of the price you set for the session, plus the card processing fee, any applicable taxes and the cost of charging your card.`,
          }
        : { title: "No free times sent", body: `Your session with ${other} stays at ${at}.` };
    }
    case "booking_new":
      return { title: `New booking: ${other}`, body: `${at}, ${lengthWords(b.minutes)}. It’s paid for.` };
    case "booking_moved":
      return { title: `${other} moved their session`, body: `It’s now ${at}, and it can’t be moved again.` };
    case "booking_move_asked":
      return {
        title: `${other} can’t make your session`,
        body: `Send the times you’re free over the next ${BOOKING_WINDOW_DAYS} days ${timesBy ? `by ${when(timesBy, timezone)}` : `within ${MOVE_ANSWER_HOURS} hours`}, and ${other} picks one. Not free at another time? Keep it at ${at}. If ${other} can’t make it, it’s up to them to cancel, and you get everything back.`,
      };
    // The learner can't make it and asked for a recording within CUTOFF_HOURS (the user, 2026-12-13, 2026-12-16 and
    // 2026-12-19): it goes ahead as a recording for them.
    case "learner_away":
      return {
        title: `${other} can’t make it, so record it for them`,
        body: `They asked for the session as a recording: join at ${at}, press Start recording and do the look as planned, so ${other} can watch it. You’re paid in full, as for any session. If nothing is recorded, you aren’t paid, and you aren’t charged a fee. If ${other} joins after all and you don’t, you owe the no-show fee.`,
      };
    // One of them is in the session's room and the other isn't (the user, 2026-12-17: "When one is in the room, the other
    // gets a 'Nia is in the room – join now' notice instead of a ringing call").
    case "in_room":
      return { title: `${other} is in the room – join now`, body: `Your session on ${at} is open. Join it from the session’s page.` };
    case "booking_time_chosen":
      return { title: `${other} picked a new time`, body: `Your session is now ${at}, and it can’t be moved again.` };
    case "session_missed":
      // The learner didn't join (the user, 2026-12-13): the artist carried on and recorded it for them, paid in full.
      if (b.status === "no_show_user") {
        return toArtist
          ? {
              title: `${other} didn’t join, so it was recorded for them`,
              body: `You’re paid in full once you’ve sent your checklist and ${other} has sent theirs, or ${REPORT_HOURS} hours after the session if they don’t. Tick yours on the session’s page.`,
            }
          : {
              title: `${other} recorded your session for you`,
              body: `You weren’t there, so it went ahead as a recording. Watch it any time on the session’s page, and tick its checklist within ${REPORT_HOURS} hours so we know it had everything. Once it’s sent, you can’t report a problem with it later. There’s no refund, as the session went ahead.`,
            };
      }
      // The learner didn't join, or asked for a recording, and nothing was recorded for them (the user, late
      // 2026-12-15 and 2026-12-16): as if neither joined. The artist isn't paid or charged.
      if (b.status === "no_show_both" && (b.expert_joined_at || b.learner_away_at)) {
        return toArtist
          ? {
              title: `Nothing was recorded of your session with ${other}`,
              body: `${other} ${b.learner_away_at ? "couldn’t make it" : "didn’t join"}, and no recording of the session was saved, so you won’t be paid for it, and you won’t be charged a fee.`,
            }
          : {
              title: `Your session with ${other} wasn’t recorded`,
              body: `${b.learner_away_at ? "You couldn’t make it" : "You didn’t join"}, and nothing was recorded for you, so it counts as neither of you joining. What you paid is coming back to your card, less ${missedWords(b)}, the card processing fee and any applicable taxes on them.`,
            };
      }
      // Neither joined: the learner gets back what they paid less our costs; nothing happens to the artist. Only the
      // learner is told about their refund (the user, 2026-12-13: "only the learner should know").
      if (b.status === "no_show_both") {
        return toArtist
          ? {
              title: `Neither of you joined your session with ${other}`,
              body: "It didn’t go ahead, so you won’t be paid for it, and you won’t be charged a fee.",
            }
          : {
              title: `Neither of you joined your session with ${other}`,
              body: `It didn’t go ahead. What you paid is coming back to your card, less ${missedWords(b)}, the card processing fee and any applicable taxes on them.`,
            };
      }
      // The artist didn't join: the learner gets everything back.
      return toArtist
        ? {
            title: `You didn’t join your session with ${other}`,
            body: `${other} gets everything back, so the session won’t be paid. Not joining counts as cancelling within ${CUTOFF_HOURS} hours, so you owe ${feeWords("no-show", b)}, charged to your card. Your profile is hidden from learners until our team has looked into it.`,
          }
        : { title: `${other} didn’t join your session`, body: "We’re sorry. You’ll get a full refund of everything you paid." };
    case "session_reminder": {
      // In calendar days where they are, so a session booked within a day of it, later that same day, is "today".
      const sent = DateTime.fromMillis(sentAt ? Date.parse(sentAt) : Date.now(), { zone: timezone }).startOf("day");
      const days = Math.round(DateTime.fromISO(b.starts_at, { zone: timezone }).startOf("day").diff(sent, "days").days);
      const soon = !Number.isFinite(days) ? "coming up" : days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
      return {
        title: `Your session with ${other} is ${soon}`,
        // Either way it goes ahead (the user, 2026-12-13): a learner who isn't there in time gets it as a recording.
        body: toArtist
          ? b.learner_away_at
            ? `${at}, ${lengthWords(b.minutes)}. ${other} can’t make it, so it goes ahead as a recording: the room opens ${JOIN_EARLY_MINUTES} minutes before, join within ${JOIN_GRACE_MINUTES} minutes of the start, press Start recording and do the look as planned.`
            : `${at}, ${lengthWords(b.minutes)}. The room opens ${JOIN_EARLY_MINUTES} minutes before, and you have ${JOIN_GRACE_MINUTES} minutes from the start to join. Press Start recording when you begin the look. If ${other} doesn’t come, record it for them all the same.`
          : `${at}, ${lengthWords(b.minutes)}. The room opens ${JOIN_EARLY_MINUTES} minutes before. Join within ${JOIN_GRACE_MINUTES} minutes of the start, or it goes ahead as a recording for you.`,
      };
    }
    case "booking_cancelled":
      // A request the learner took back before the artist answered.
      if (b.status === "withdrawn") {
        return { title: `${other} withdrew their request`, body: look ? `Their request for ${look} on ${at} is off, and the time is open again.` : `The time on ${at} is open again.` };
      }
      // The artist couldn't make it and didn't pick one of the learner's times: it counts as the artist cancelling.
      if (b.status === "cancelled_by_expert" && b.move_asked_at) {
        return toArtist
          ? { title: `Your session with ${other} is off`, body: `You didn’t pick one of ${other}’s times, so it counts as cancelling: ${other} gets everything back, the session won’t be paid, and you owe ${feeWords("cancellation", b)}, charged to your card.` }
          : { title: `Your session with ${other} is off`, body: `${other} didn’t pick a new time, so you’ll get a full refund of everything you paid.` };
      }
      if (b.status === "cancelled_by_expert" || b.status === "cancelled_by_expert_late") {
        return { title: `${other} cancelled your session`, body: `The session on ${at} is off. You’ll get a full refund of everything you paid.` };
      }
      return toArtist
        ? { title: `${other} cancelled`, body: `The session on ${at} is off, and the time is open again.` }
        : { title: `${other} cancelled your session`, body: `The session on ${at} is off. You’ll get a full refund of everything you paid.` };
  }
}

/** SQL, true for a booking (aliased `b`) whose learner said they aren't free at another time when the artist asked to move it. */
export const SAID_NOT_FREE_SQL = (b = "b") =>
  `EXISTS (SELECT 1 FROM events ev WHERE ev.subject = 'booking' AND ev.subject_id = ${b}.id AND ev.kind = 'learner_not_free')`;

/**
 * Tells one side of a live session what happened: the artist about requests to answer, cancels, new times asked for and
 * a session they missed; the learner when the artist confirms a time or doesn't, asks to move a session, or when one is
 * off because no new time was chosen. `mail: false` when an email already says it (the receipt, for a confirmed session).
 */
/**
 * `reminder`: the reminder it is (lib/reminders.ts), kept with its email's copy. `once`: only if they haven't had this
 * notice about this session yet.
 */
export async function notifyBooking(kind: BookingNotice, bookingId: string, toUserId: string, opts: { mail?: boolean; reminder?: string; once?: boolean } = {}) {
  const b = await one<{
    starts_at: string; minutes: number; status: string; expert_id: string; user_id: string; move_asked_at: string | null; free_times_at: string | null;
    proposed_starts_at: string | null; look_title: string | null; declined_reason: string | null; said_not_free: number;
    price_cents: number | null; total_cents: number | null; expert_fee_cents: number | null; user_fee_cents: number | null; fee_tax_cents: number | null; fee_tax_province: string | null;
    expert_joined_at: string | null; learner_away_at: string | null; payment_id: string | null;
  }>(
    `SELECT b.starts_at, b.minutes, b.status, b.expert_id, b.user_id, b.move_asked_at, b.free_times_at, b.proposed_starts_at, b.declined_reason, b.expert_joined_at, b.learner_away_at, b.payment_id,
            COALESCE((SELECT s.title FROM look_snapshots s WHERE s.id = b.snapshot_id), (SELECT l.title FROM looks l WHERE l.id = b.look_id)) AS look_title, ${SAID_NOT_FREE_SQL("b")} AS said_not_free,
            p.price_cents, p.total_cents, p.expert_fee_cents, p.user_fee_cents, ${FEE_TAX_SQL("b")} AS fee_tax_cents, ${FEE_TAX_PROVINCE_SQL("b")} AS fee_tax_province
       FROM bookings b LEFT JOIN payments p ON p.id = b.payment_id WHERE b.id = ?`,
    bookingId,
  );
  if (!b) return;
  const toArtist = toUserId === b.expert_id;
  const reader = await one<{ timezone: string }>("SELECT timezone FROM users WHERE id = ?", toUserId);
  const other = await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", toArtist ? b.user_id : b.expert_id);
  if (!reader || !other) return;
  const add = () => run("INSERT INTO notifications (id, user_id, kind, booking_id) VALUES (?, ?, ?, ?)", newId(), toUserId, kind, bookingId);
  if (opts.once) {
    // Checked and noted under the database's lock (tx), so two at once (two quick joins) send it once (logic audit
    // 2026-12-18): nothing stops a second row otherwise.
    const first = await tx(async () => {
      if (await one("SELECT 1 FROM notifications WHERE user_id = ? AND booking_id = ? AND kind = ?", toUserId, bookingId, kind)) return false;
      await add();
      return true;
    });
    if (!first) return;
  } else await add();
  const text = bookingNoticeText(kind, b, other.name, toArtist, reader.timezone);
  // By push on devices where they turned it on, and by email, so it reaches them either way. The learner's email carries
  // their payment's order number: reserved, charged or released (the user, 2026-12-15; logic audit, 2026-12-18).
  const order = !toArtist && b.payment_id ? orderNumber(b.payment_id) : undefined;
  await Promise.all([
    sendPush(toUserId, { ...text, url: `/sessions/${bookingId}` }),
    opts.mail === false ? null : mailBookingNotice(toUserId, text, `/sessions/${bookingId}`, { ref: bookingId, reminder: opts.reminder, order }),
  ]);
}

/**
 * A payout notice for an artist, with its own words and link: money sent to them, a deduction taken through Stripe, or
 * Stripe needing something before it can pay them. On their Notifications page, by push and by email.
 */
/**
 * `ref`: the sale or session it's about (a payment or booking id), kept with the email so its case file shows it was sent.
 * `reminder`: the reminder it is (lib/reminders.ts), kept with the email's copy as evidence.
 */
export async function notifyPayout(userId: string, notice: { title: string; body: string; path: string; ref?: string | null; reminder?: string }) {
  await run("INSERT INTO notifications (id, user_id, kind, title, body, path) VALUES (?, ?, 'payout', ?, ?, ?)", newId(), userId, notice.title, notice.body, notice.path);
  await Promise.all([sendPush(userId, { title: notice.title, body: notice.body, url: notice.path }), mailPayoutNotice(userId, notice)]);
}

/** A notice with its own words and link, on the Notifications page and by push, but not by email: an email says it already. */
export async function notifyQuiet(userId: string, notice: { title: string; body: string; path: string }) {
  await run("INSERT INTO notifications (id, user_id, kind, title, body, path) VALUES (?, ?, 'payout', ?, ?, ?)", newId(), userId, notice.title, notice.body, notice.path);
  await sendPush(userId, { title: notice.title, body: notice.body, url: notice.path });
}

/**
 * Tells an artist their new tutorial video is ready to watch, or couldn't be used and why (video-jobs.ts): on the
 * Notifications page and by push, and by email when it couldn't be used, since they'll need to upload it again.
 */
export async function notifyLookVideo(lookId: string, outcome: "ready" | "failed", why?: string) {
  const l = await one<{ expert_id: string; title: string }>("SELECT expert_id, title FROM looks WHERE id = ?", lookId);
  if (!l) return;
  const text =
    outcome === "ready"
      ? { title: `Your video for “${l.title}” is ready`, body: "It’s been compressed for smooth streaming. Take a look, and check your steps still line up." }
      : { title: `Your video for “${l.title}” couldn’t be used`, body: why ?? "Please upload it again." };
  const path = `/studio/looks/${lookId}`;
  await run(
    "INSERT INTO notifications (id, user_id, kind, look_id, title, body, path) VALUES (?, ?, 'look_video', ?, ?, ?, ?)",
    newId(), l.expert_id, lookId, text.title, text.body, path,
  );
  await Promise.all([sendPush(l.expert_id, { ...text, url: path }), outcome === "failed" ? mailLookReview(l.expert_id, text, path) : null]);
}

/**
 * Our team's check of a tutorial the artist paid for (lib/look-checks.ts): it passed, so its video has the Verified
 * badge, or what to change for it (the checklist items it didn't meet, and our note). On the Notifications page, by push
 * and by email.
 */
export async function notifyLookCheck(
  lookId: string,
  outcome: { pass: true; published: boolean } | { pass: false; missed: string[]; note: string },
) {
  const l = await one<{ expert_id: string; title: string }>("SELECT expert_id, title FROM looks WHERE id = ?", lookId);
  if (!l) return;
  const text = outcome.pass
    ? {
        title: `“${l.title}” is Verified`,
        body: `Our team checked your tutorial, and it’s complete. ${
          outcome.published ? "Learners now see the Verified badge on it, and it comes first on your page." : "Learners will see the Verified badge on it once it’s published."
        }`,
      }
    : {
        title: `What to change in “${l.title}” for the Verified badge`,
        body: [
          "Our team checked your tutorial, and it isn’t complete yet.",
          // "“A”, “B” and “C”.": each item quoted without its full stop, in one sentence.
          outcome.missed.length
            ? `Not met yet: ${new Intl.ListFormat("en-GB", { type: "conjunction" }).format(outcome.missed.map((t) => `“${t.trim().replace(/\.+$/, "")}”`))}.`
            : "",
          outcome.note ? `Our team says: ${outcome.note}` : "",
          "Once you’ve made the changes, ask us to check it again from the look’s page. It’s free.",
        ].filter(Boolean).join(" "),
      };
  const path = `/studio/looks/${lookId}#verified`;
  await run(
    "INSERT INTO notifications (id, user_id, kind, look_id, title, body, path) VALUES (?, ?, ?, ?, ?, ?, ?)",
    newId(), l.expert_id, outcome.pass ? "look_verified" : "look_changes", lookId, text.title, text.body, path,
  );
  await Promise.all([sendPush(l.expert_id, { ...text, url: path }), mailLookReview(l.expert_id, text, path)]);
}

/**
 * Our team acting on a report (lib/moderation.ts): a look taken down or put back, or the artist hidden or shown again.
 * On the Notifications page, by push and by email, since it changes what learners can see.
 */
export async function notifyModeration(userId: string, notice: { title: string; body: string; path: string; lookId: string | null }) {
  await run(
    "INSERT INTO notifications (id, user_id, kind, look_id, title, body, path) VALUES (?, ?, 'moderation', ?, ?, ?, ?)",
    newId(), userId, notice.lookId, notice.title, notice.body, notice.path,
  );
  const text = { title: notice.title, body: notice.body };
  await Promise.all([
    sendPush(userId, { ...text, url: notice.path }),
    mailModerationNotice(userId, text, notice.path, notice.lookId ? "Open the look" : "Open your artist page"),
  ]);
}

/**
 * Our team acted on someone's account or uploads (lib/admin-moderate.ts): a notice on the site, a push and an email, with
 * a button that fits (`label`). The same as notifyModeration, for learners as well as artists.
 */
export async function notifyAccount(userId: string, notice: { title: string; body: string; path: string; label: string }) {
  await run(
    "INSERT INTO notifications (id, user_id, kind, look_id, title, body, path) VALUES (?, ?, 'moderation', NULL, ?, ?, ?)",
    newId(), userId, notice.title, notice.body, notice.path,
  );
  const text = { title: notice.title, body: notice.body };
  await Promise.all([sendPush(userId, { ...text, url: notice.path }), mailModerationNotice(userId, text, notice.path, notice.label)]);
}

export type LookNotice = "look_verified" | "look_changes";

/**
 * The words for a notice about one of an artist's videos from before the badge came from learners' checklists
 * (lib/badge.ts): that it's Verified, or our team's note on it. Notices about our team's checks (notifyLookCheck) have
 * the same kinds and carry their own words, used instead. On the Notifications page and the studio's overview.
 */
export function lookNoticeText(kind: LookNotice, title: string, note: string | null) {
  return kind === "look_verified"
    ? { title: `“${title}” is Verified`, body: "It has the Verified badge now, so it comes first on your page." }
    : { title: `“${title}” needs a little more`, body: note ? `Our team says: ${note}` : "Our team left a note on the look." };
}
