import "server-only";
import { randomBytes } from "node:crypto";
import { all, nowIso, one, run } from "./db";
import { emailProvider, sendEmail, type Message } from "./email";
import { senderLine } from "./newsletter";
import { getSetting, setSetting } from "./settings";
import { SITE_URL } from "./site-url";
import { FREE_LOOKS } from "./look-spot-rules";

/**
 * Reminders to get started (the user, 2026-12-30: "create reminder emails that go to people who have created an account
 * but who have not started swiping or posted a look yet", answered "Day 2 and day 7"). Two at most for each side of an
 * account, 2 and 7 days after they joined that side:
 *  - a learner who hasn't saved or passed on an artist in their matches, or hearted a look (artist_picks, look_favorites);
 *  - an artist who hasn't published a look.
 * Only to confirmed addresses, never to suspended, deleted or admin accounts, and they stop once the person has started
 * or turned them off (the link in each one, which also works as a mail app's one-click Unsubscribe). One row per reminder
 * sent (start_reminders, db/40), so none goes out twice. They began with this change: only accounts that join a side
 * from the first time this runs get them, so nobody who signed up long ago is surprised by one.
 */

const DAY = 24 * 60 * 60 * 1000;
const SINCE = "start-reminders:since";
/** The most sent in one run of the timer (every 5 minutes): a big day of sign-ups goes out over a few runs. */
const BATCH = 100;

export type StartSide = "learner" | "artist";
export type StartStep = "day-2" | "day-7";

/** Which reminder is due by how long ago they joined: day 2 until day 7, then day 7 until day 14. */
const WINDOWS: { step: StartStep; from: number; to: number }[] = [
  { step: "day-7", from: 7, to: 14 },
  { step: "day-2", from: 2, to: 7 },
];

export const offPageUrl = (origin: string, token: string) => `${origin}/reminders/off?token=${token}`;
const oneClickUrl = (origin: string, token: string) => `${origin}/api/reminders/off?token=${token}`;

/** The words of each reminder (Playful: a heading's worth of subject, one short line or two, one button). */
export function startReminder(side: StartSide, step: StartStep, to: { email: string; firstName: string; token: string }, origin = SITE_URL): Message {
  const hi = to.firstName.trim() ? `Hi ${to.firstName.trim()},` : "Hi,";
  const why = "You’re getting this because you made a Blurbule account. We send two of these at most, and stop once you’ve started.";
  const footnote = [why, senderLine()].filter(Boolean).join(" ");
  const unsubscribe = { page: offPageUrl(origin, to.token), oneClick: oneClickUrl(origin, to.token) };
  if (side === "learner") {
    return step === "day-2"
      ? {
          to: to.email,
          subject: "Meet artists who share your features",
          paragraphs: [hi, "Swipe through artists whose skin tone, undertone and features are like yours, and save the ones you love."],
          action: { label: "Start swiping", url: `${origin}/matches` },
          footnote,
          unsubscribe,
        }
      : {
          to: to.email,
          subject: "Still looking for your makeup match?",
          paragraphs: [hi, "It only takes a minute. Save the artists you love, then learn their looks in ad-free tutorials or live, one to one."],
          action: { label: "Find my match", url: `${origin}/matches` },
          footnote,
          unsubscribe,
        };
  }
  return step === "day-2"
    ? {
        to: to.email,
        subject: "Your first look is on us",
        paragraphs: [hi, `You’re approved, no waitlist. Post a look and learners who share your features can find you. Your first ${FREE_LOOKS} looks are free.`],
        action: { label: "Post a look", url: `${origin}/studio/looks` },
        footnote,
        unsubscribe,
      }
    : {
        to: to.email,
        subject: "Ready to share a look?",
        paragraphs: [hi, `Show a before and after, add your tutorial, and you’re selling. Your first ${FREE_LOOKS} looks are free.`],
        action: { label: "Post a look", url: `${origin}/studio/looks` },
        footnote,
        unsubscribe,
      };
}

/** Who still hasn't started on a side. */
const NOT_STARTED: Record<StartSide, string> = {
  learner: `NOT EXISTS (SELECT 1 FROM artist_picks p WHERE p.user_id = u.id) AND NOT EXISTS (SELECT 1 FROM look_favorites f WHERE f.user_id = u.id)`,
  artist: `NOT EXISTS (SELECT 1 FROM looks l WHERE l.expert_id = u.id AND l.published_at IS NOT NULL)`,
};
const JOINED: Record<StartSide, string> = { learner: "u.learner_since", artist: "u.artist_since" };

/** Whether this person has started on this side: the reminders' own check, used again just before sending. */
async function stillDue(userId: string, side: StartSide) {
  return !!(await one(
    `SELECT 1 FROM users u WHERE u.id = ? AND ${JOINED[side]} IS NOT NULL AND u.start_reminders_off_at IS NULL AND u.deleted_at IS NULL
        AND u.suspended_at IS NULL AND u.email_verified_at IS NOT NULL AND u.role != 'admin' AND ${NOT_STARTED[side]}`,
    userId,
  ));
}

/** Their key for the link that turns these off, made the first time one is sent. */
async function tokenFor(userId: string) {
  const have = await one<{ start_reminders_token: string | null }>("SELECT start_reminders_token FROM users WHERE id = ?", userId);
  if (have?.start_reminders_token) return have.start_reminders_token;
  const token = randomBytes(24).toString("base64url");
  await run("UPDATE users SET start_reminders_token = ? WHERE id = ? AND start_reminders_token IS NULL", token, userId);
  return (await one<{ start_reminders_token: string }>("SELECT start_reminders_token FROM users WHERE id = ?", userId))!.start_reminders_token;
}

/**
 * The timer's step (lib/scheduled.ts): sends the reminders that are due. Someone on both sides gets one a day at most.
 * Returns how many went out.
 */
export async function startRemindersTick(now = new Date(), origin = SITE_URL): Promise<number> {
  // Like the newsletter: nothing while no email service is set up, or a real one is but the mailing address every
  // marketing email must show isn't (senderLine).
  const provider = emailProvider();
  if (!provider || ((provider === "resend" || provider === "postmark") && !senderLine())) return 0;
  const since = await getSetting(SINCE);
  if (!since) {
    await setSetting(SINCE, now.toISOString());
    return 0;
  }
  const ago = (days: number) => new Date(now.getTime() - days * DAY).toISOString();
  let sent = 0;
  for (const side of ["artist", "learner"] as const) {
    for (const w of WINDOWS) {
      if (sent >= BATCH) return sent;
      const due = await all<{ id: string; email: string; first_name: string | null }>(
        `SELECT u.id, u.email, u.first_name FROM users u
          WHERE ${JOINED[side]} IS NOT NULL AND ${JOINED[side]} >= ? AND ${JOINED[side]} > ? AND ${JOINED[side]} <= ?
            AND u.role != 'admin' AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND u.email_verified_at IS NOT NULL
            AND u.start_reminders_off_at IS NULL AND ${NOT_STARTED[side]}
            AND NOT EXISTS (SELECT 1 FROM start_reminders r WHERE r.user_id = u.id AND r.side = ? AND r.step = ?)
            AND NOT EXISTS (SELECT 1 FROM start_reminders r WHERE r.user_id = u.id AND r.sent_at > ?)
          ORDER BY ${JOINED[side]} LIMIT ?`,
        since, ago(w.to), ago(w.from), side, w.step, ago(1), BATCH - sent,
      );
      for (const u of due) {
        // Claimed first, so two runs at once can't both send it; given back if the email service turns it down.
        const claimed = await run("INSERT OR IGNORE INTO start_reminders (user_id, side, step, sent_at) VALUES (?, ?, ?, ?)", u.id, side, w.step, now.toISOString());
        if (!claimed.changes) continue;
        // Day 7 is due for someone the day-2 window missed (they confirmed their address late): the day-2 one isn't sent after it.
        if (w.step === "day-7") await run("INSERT OR IGNORE INTO start_reminders (user_id, side, step, sent_at) VALUES (?, ?, 'day-2', ?)", u.id, side, now.toISOString());
        if (!(await stillDue(u.id, side))) continue;
        const ok = await sendEmail(startReminder(side, w.step, { email: u.email, firstName: u.first_name ?? "", token: await tokenFor(u.id) }, origin));
        if (ok) sent++;
        else await run("DELETE FROM start_reminders WHERE user_id = ? AND side = ? AND step = ?", u.id, side, w.step);
      }
    }
  }
  return sent;
}

/** The account a link's key belongs to, for the page that turns these off. */
export async function findReminderReader(token: string) {
  if (!token || token.length > 100) return null;
  return (await one<{ id: string; email: string; off: string | null }>(
    "SELECT id, email, start_reminders_off_at AS off FROM users WHERE start_reminders_token = ? AND deleted_at IS NULL",
    token,
  )) ?? null;
}

/** Turns them off for good, at once. */
export async function turnOffStartReminders(token: string) {
  if (!token || token.length > 100) return;
  await run("UPDATE users SET start_reminders_off_at = ? WHERE start_reminders_token = ? AND start_reminders_off_at IS NULL", nowIso(), token);
}
