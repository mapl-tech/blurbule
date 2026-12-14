import "server-only";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import webpush from "web-push";
import { all, one, run, newId, DATA_DIR } from "./db";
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
  NO_SHOW_FEE_PERCENT,
  REPORT_HOURS,
  freeTimesDeadline,
  pickDeadline,
} from "./booking-rules";
import { aPercent } from "./text";
import { formatInZone } from "./zones";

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
  const artist = await one<{ name: string; hidden_at: string | null }>(
    "SELECT u.display_name AS name, p.hidden_at FROM users u LEFT JOIN expert_profiles p ON p.user_id = u.id WHERE u.id = ?",
    expertId,
  );
  // A hidden artist (bookings.hideArtist) isn't anyone's match until our team shows them again.
  if (!expertFace || !artist || artist.hidden_at) return;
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
  | "session_reminder" | "learner_away";

/** When a session is, in the reader's own time zone: "Tue, Dec 8, 10:00 AM EST". */
const when = (iso: string, timezone: string) =>
  formatInZone(iso, timezone, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

/**
 * The words for a booking notice, for whoever receives it. Used for the push message, the email and the Notifications
 * page, which reads the booking as it is now: so the move notices never name the time that was given up, and a new time
 * is named only while it waits for an answer.
 */
export function bookingNoticeText(
  kind: BookingNotice,
  b: { starts_at: string; minutes: number; status?: string; move_asked_at?: string | null; free_times_at?: string | null; proposed_starts_at?: string | null },
  other: string,
  toArtist: boolean,
  timezone: string,
  /** When the notice was sent, for the Notifications page: a reminder still says "tomorrow" as it did then. */
  sentAt?: string,
) {
  const at = when(b.starts_at, timezone);
  // The real deadlines for a move (booking-rules): MOVE_ANSWER_HOURS, and never past the cutoff. Once the move is over
  // (the Notifications page reads the booking as it is now), the rule in hours instead.
  const timesBy = b.move_asked_at ? freeTimesDeadline({ starts_at: b.starts_at, move_asked_at: b.move_asked_at }) : null;
  const pickBy = b.move_asked_at && b.free_times_at ? pickDeadline({ starts_at: b.starts_at, free_times_at: b.free_times_at }) : null;
  switch (kind) {
    case "booking_requested":
      return { title: `${other} asked for a session`, body: `${at}, ${b.minutes} minutes. Confirm it within ${CONFIRM_HOURS} hours, or it’s declined for you.` };
    case "booking_confirmed":
      return { title: `${other} confirmed your session`, body: `${at}, ${b.minutes} minutes. Your card has been charged, and it’s under Sessions.` };
    case "booking_not_confirmed":
      return {
        title: `${other} didn’t confirm your session`,
        body: `Your card wasn’t charged, and the amount reserved on it has been released. Choose another time from ${other}’s calendar.`,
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
    // No free times from the learner: the booked time stands.
    case "move_not_confirmed":
      return toArtist
        ? {
            title: `${other} isn’t free at another time`,
            body: `Your session stays at ${at}. Keep it, or cancel it more than ${CUTOFF_HOURS} hours before, for the cancellation fee.`,
          }
        : { title: "No free times sent", body: `Your session with ${other} stays at ${at}.` };
    case "booking_new":
      return { title: `New booking: ${other}`, body: `${at}, ${b.minutes} minutes. Paid, and held until the session.` };
    case "booking_moved":
      return { title: `${other} moved their session`, body: `It’s now ${at}, and it can’t be moved again.` };
    case "booking_move_asked":
      return {
        title: `${other} can’t make your session`,
        body: `Send the times you’re free over the next ${BOOKING_WINDOW_DAYS} days ${timesBy ? `by ${when(timesBy, timezone)}` : `within ${MOVE_ANSWER_HOURS} hours`}, and ${other} picks one. Not free at another time? Keep it at ${at}. If ${other} can’t make it, it’s up to them to cancel, and you get everything back.`,
      };
    // The learner can't make a session within CUTOFF_HOURS (the user, 2026-12-13): it goes ahead as a recording for them.
    case "learner_away":
      return {
        title: `${other} can’t make your session`,
        body: `It goes ahead as a recording for them: join at ${at} and do the look as planned, and it’s recorded for ${other} to watch. You’re paid in full, as for any session.`,
      };
    case "booking_time_chosen":
      return { title: `${other} picked a new time`, body: `Your session is now ${at}, and it can’t be moved again.` };
    case "session_missed":
      // The learner didn't join (the user, 2026-12-13): the artist carried on and recorded it for them, paid in full.
      if (b.status === "no_show_user") {
        return toArtist
          ? {
              title: `${other} didn’t join, so it was recorded for them`,
              body: `You’re paid in full once ${other}’s ${REPORT_HOURS} hours to report a problem are up. Tick your checklist on the session’s page.`,
            }
          : {
              title: `${other} recorded your session for you`,
              body: `You weren’t there, so it went ahead as a recording. Watch it any time on the session’s page, and tick its checklist within ${REPORT_HOURS} hours so we know it had everything. There’s no refund, as the session went ahead.`,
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
              body: "It didn’t go ahead. What you paid is coming back to your card, less the card processing fee and the service fee.",
            };
      }
      // The artist didn't join: the learner gets everything back.
      return toArtist
        ? {
            title: `You didn’t join your session with ${other}`,
            body: `${other} gets everything back, so the session won’t be paid, and you owe the no-show fee: ${NO_SHOW_FEE_PERCENT}% of the price and the card payment’s cost, charged to your card. Your profile is hidden from learners until our team has looked into it.`,
          }
        : { title: `${other} didn’t join your session`, body: "We’re sorry. You’ll get a full refund of everything you paid." };
    case "session_reminder": {
      const days = Math.round((Date.parse(b.starts_at) - (sentAt ? Date.parse(sentAt) : Date.now())) / 86_400_000);
      return {
        title: `Your session with ${other} is ${days <= 1 ? "tomorrow" : `in ${days} days`}`,
        // Either way it goes ahead (the user, 2026-12-13): a learner who isn't there in time gets it as a recording.
        body: toArtist
          ? `${at}, ${b.minutes} minutes. The room opens ${JOIN_EARLY_MINUTES} minutes before, and you have ${JOIN_GRACE_MINUTES} minutes from the start to join. If ${other} doesn’t come, carry on: it’s recorded for them.`
          : `${at}, ${b.minutes} minutes. The room opens ${JOIN_EARLY_MINUTES} minutes before. Join within ${JOIN_GRACE_MINUTES} minutes of the start, or it goes ahead as a recording for you.`,
      };
    }
    case "booking_cancelled":
      // A request the learner took back before the artist answered.
      if (b.status === "withdrawn") return { title: `${other} withdrew their request`, body: `The time on ${at} is open again.` };
      // The artist couldn't make it and didn't pick one of the learner's times: it counts as the artist cancelling.
      if (b.status === "cancelled_by_expert" && b.move_asked_at) {
        return toArtist
          ? { title: `Your session with ${other} is off`, body: `You didn’t pick one of ${other}’s times, so it counts as cancelling: it won’t be paid, and the cancellation fee is charged to your card.` }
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

/**
 * Tells one side of a live session what happened: the artist about requests to answer, cancels, new times asked for and
 * a session they missed; the learner when the artist confirms a time or doesn't, asks to move a session, or when one is
 * off because no new time was chosen. `mail: false` when an email already says it (the receipt, for a confirmed session).
 */
/** `reminder`: the reminder it is (lib/reminders.ts), kept with its email's copy. */
export async function notifyBooking(kind: BookingNotice, bookingId: string, toUserId: string, opts: { mail?: boolean; reminder?: string } = {}) {
  const b = await one<{ starts_at: string; minutes: number; status: string; expert_id: string; user_id: string; move_asked_at: string | null; free_times_at: string | null; proposed_starts_at: string | null }>(
    "SELECT starts_at, minutes, status, expert_id, user_id, move_asked_at, free_times_at, proposed_starts_at FROM bookings WHERE id = ?",
    bookingId,
  );
  if (!b) return;
  const toArtist = toUserId === b.expert_id;
  const reader = await one<{ timezone: string }>("SELECT timezone FROM users WHERE id = ?", toUserId);
  const other = await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", toArtist ? b.user_id : b.expert_id);
  if (!reader || !other) return;
  await run("INSERT INTO notifications (id, user_id, kind, booking_id) VALUES (?, ?, ?, ?)", newId(), toUserId, kind, bookingId);
  const text = bookingNoticeText(kind, b, other.name, toArtist, reader.timezone);
  // By push on devices where they turned it on, and by email, so it reaches them either way.
  await Promise.all([
    sendPush(toUserId, { ...text, url: `/sessions/${bookingId}` }),
    opts.mail === false ? null : mailBookingNotice(toUserId, text, `/sessions/${bookingId}`, { ref: bookingId, reminder: opts.reminder }),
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

/** The words for our team's check of a video, for its artist. Used for the push message, the email and the Notifications page. */
export function lookNoticeText(kind: LookNotice, title: string, note: string | null) {
  return kind === "look_verified"
    ? { title: `“${title}” is Verified`, body: "Our team checked it shows the complete look with every product listed, so it now comes first on your page." }
    : { title: `“${title}” needs a little more`, body: note ? `Our team says: ${note}` : "Our team left a note on the look." };
}

/** Tells an artist our team verified one of their videos, or sent it back: on the Notifications page, by push and by email. */
export async function notifyLookReview(lookId: string, kind: LookNotice) {
  const l = await one<{ expert_id: string; title: string; review_note: string | null }>(
    "SELECT expert_id, title, review_note FROM looks WHERE id = ?",
    lookId,
  );
  if (!l) return;
  await run("INSERT INTO notifications (id, user_id, kind, look_id) VALUES (?, ?, ?, ?)", newId(), l.expert_id, kind, lookId);
  const text = lookNoticeText(kind, l.title, l.review_note);
  const path = `/studio/looks/${lookId}`;
  await Promise.all([sendPush(l.expert_id, { ...text, url: path }), mailLookReview(l.expert_id, text, path)]);
}
