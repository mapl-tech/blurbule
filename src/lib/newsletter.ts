import "server-only";
import { randomBytes } from "node:crypto";
import { DateTime } from "luxon";
import { all, newId, nowIso, one, parseJson, run, tx } from "./db";
import { emailProvider, sendEmail, type Message } from "./email";
import { SITE_URL } from "./site-url";
import { TEAM_ZONE, zoneAbbr } from "./zones";
import { timeUp } from "./job-runs";

// The monthly newsletter. Someone subscribes with their email address and confirms from the email we send (double
// opt-in), and every newsletter carries an Unsubscribe button that takes them off the list in one step. We keep the
// address with when they subscribed and when they left (the user, 2026-12-13: "include people that unsubscribed and
// when they did"), and they can come back by confirming again. In the first week of each month an issue is put together from what's new since the last one (posts that went out,
// tutorials our team verified). Nothing is sent until someone at Blurbule approves it (the user, 2026-12-13: "must be
// approved by us before sending"); then it goes out at the time they chose, in batches that stay inside the email
// service's daily allowance.

export type IssueItem = { title: string; text: string; url: string };

export type IssueRow = {
  id: string;
  month: string;
  subject: string;
  intro: string;
  items: string;
  status: "ready" | "paused" | "sending" | "sent";
  send_at: string;
  created_at: string;
  sent_at: string | null;
  approved_at: string | null;
  approved_by: string | null;
};

/**
 * How many newsletters may go out in any 24 hours. It leaves room in the email service's daily allowance for account
 * emails (sign-in links, receipts, bookings): Resend's free plan sends 100 a day. Raise it on a paid plan.
 */
export const DAILY_LIMIT = Math.max(1, Number(process.env.NEWSLETTER_DAILY_LIMIT) || 80);

/** When a new issue is first suggested to go out: a day after it's made. It goes only once someone approves it. */
export const REVIEW_HOURS = 24;

/** An issue is put together in the first week of the month, so it always reads as that month's. */
const BUILD_BY_DAY = 7;

/** How long a confirmation link works. Unconfirmed sign-ups are deleted after this. */
export const CONFIRM_DAYS = 7;

/** A newsletter that couldn't be sent is tried this many times in all. */
const MAX_ATTEMPTS = 3;

export const confirmUrl = (origin: string, token: string) => `${origin}/newsletter/confirm?token=${token}`;
export const unsubscribeUrl = (origin: string, token: string) => `${origin}/newsletter/unsubscribe?token=${token}`;
const oneClickUrl = (origin: string, token: string) => `${origin}/api/newsletter/unsubscribe?token=${token}`;

/**
 * Someone asked for the newsletter. Returns the token to send them a confirmation link with, or null when there's
 * nothing to send because they're already subscribed. Someone who unsubscribed before stays off the list until they
 * confirm again. What the form says is the same either way, so it can't be used to find out who's on the list.
 */
export async function requestSubscription(email: string): Promise<string | null> {
  const row = await one<{ status: string; token: string }>("SELECT status, token FROM newsletter_subscribers WHERE email = ?", email);
  if (row?.status === "subscribed") return null;
  if (row) return row.token;
  const token = randomBytes(24).toString("base64url");
  await run("INSERT INTO newsletter_subscribers (id, email, token) VALUES (?, ?, ?)", newId(), email, token);
  return token;
}

export function confirmMessage(email: string, origin: string, token: string): Message {
  return {
    to: email,
    subject: "Confirm your Blurbule newsletter",
    paragraphs: [
      "Confirm, and you'll get Blurbule's newsletter, with new guides from the blog and the latest tutorials from our artists.",
      "Didn't ask for it? Ignore this email and you won't hear from us.",
    ],
    action: { label: "Confirm my subscription", url: confirmUrl(origin, token) },
    footnote: `This link works for ${CONFIRM_DAYS} days.`,
  };
}

/** The address a token belongs to and where it stands, or null for a link that's expired. */
export const findSubscriber = async (token: string) =>
  await one<{ email: string; status: "pending" | "subscribed" | "unsubscribed" }>("SELECT email, status FROM newsletter_subscribers WHERE token = ?", token) ?? null;

/** Puts them on the list: a first confirmation, or coming back after unsubscribing (a new subscribed date). */
export async function confirmSubscription(token: string): Promise<boolean> {
  return (
    Number(
      (await run(
        "UPDATE newsletter_subscribers SET status = 'subscribed', confirmed_at = ?, unsubscribed_at = NULL WHERE token = ? AND status IN ('pending','unsubscribed')",
        nowIso(),
        token,
      )).changes,
    ) > 0
  );
}

/**
 * Takes them off the list at once, with anything still waiting to be sent to them, even from an issue going out right
 * now. The address stays, marked unsubscribed with the time, so our team can see who left and when. A sign-up that was
 * never confirmed is simply deleted. False when there was nothing to do.
 */
export async function unsubscribe(token: string): Promise<boolean> {
  return await tx(async () => {
    const sub = await one<{ id: string; status: string }>("SELECT id, status FROM newsletter_subscribers WHERE token = ?", token);
    if (!sub || sub.status === "unsubscribed") return false;
    await run("DELETE FROM newsletter_deliveries WHERE subscriber_id = ? AND status != 'sent'", sub.id);
    if (sub.status === "pending") await run("DELETE FROM newsletter_subscribers WHERE id = ?", sub.id);
    else await run("UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = ? WHERE id = ?", nowIso(), sub.id);
    return true;
  });
}

/** Posts that went out and tutorials our team verified between two times: what an issue is made of. */
async function whatsNew(since: string, until: string, origin: string): Promise<IssueItem[]> {
  const posts = await all<{ slug: string; title: string; summary: string }>(
    "SELECT slug, title, summary FROM blog_posts WHERE status = 'scheduled' AND publish_at > ? AND publish_at <= ? ORDER BY publish_at",
    since, until,
  );
  const looks = await all<{ id: string; title: string; kind: string; artist: string }>(
    `SELECT l.id, l.title, l.kind, u.display_name AS artist
       FROM looks l JOIN users u ON u.id = l.expert_id JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE l.status = 'published' AND e.hidden_at IS NULL AND l.review_status = 'verified' AND l.reviewed_at > ? AND l.reviewed_at <= ?
      ORDER BY l.reviewed_at DESC LIMIT 6`,
    since, until,
  );
  return [
    ...posts.map((p) => ({ title: p.title, text: p.summary, url: `${origin}/blog/${p.slug}` })),
    ...looks.map((l) => ({ title: l.title, text: `A tutorial by ${l.artist}`, url: `${origin}/looks/${l.id}` })),
  ];
}

/** Where the next issue picks up: when the last one was made, or a month back for the first. */
async function issueStart(now: Date) {
  const prev = await one<{ created_at: string }>("SELECT created_at FROM newsletter_issues ORDER BY created_at DESC LIMIT 1");
  return prev?.created_at ?? DateTime.fromJSDate(now).minus({ months: 1 }).toJSDate().toISOString();
}

// Issues don't claim our team verified anything (the user's choice, 2026-12-11): the badge on a video says that.
export const DEFAULT_INTRO = "Here's what's new on Blurbule since we last wrote.";

/**
 * This month's issue, if it hasn't been made and there's something new to put in it. Made by itself in the first week
 * of the month; `anyDay` is for someone at Blurbule making it later by hand.
 */
export async function buildIssue(now = new Date(), { anyDay = false, origin = SITE_URL } = {}): Promise<IssueRow | null> {
  const today = DateTime.fromJSDate(now, { zone: TEAM_ZONE });
  const month = today.toFormat("yyyy-LL");
  if (!anyDay && today.day > BUILD_BY_DAY) return null;
  if (await one("SELECT 1 FROM newsletter_issues WHERE month = ?", month)) return null;
  const items = await whatsNew(await issueStart(now), now.toISOString(), origin);
  if (!items.length) return null;
  const id = newId();
  await run(
    "INSERT INTO newsletter_issues (id, month, subject, intro, items, send_at) VALUES (?, ?, ?, ?, ?, ?)",
    id, month, `What's new at Blurbule: ${today.setLocale("en-GB").toFormat("LLLL")}`, DEFAULT_INTRO, JSON.stringify(items),
    new Date(now.getTime() + REVIEW_HOURS * 3_600_000).toISOString(),
  );
  return (await one<IssueRow>("SELECT * FROM newsletter_issues WHERE id = ?", id))!;
}

/** Puts what's new back into an issue that hasn't gone out yet, picking up anything published since it was made. */
export async function refreshIssue(id: string, origin = SITE_URL) {
  const issue = await one<IssueRow>("SELECT * FROM newsletter_issues WHERE id = ? AND status IN ('ready','paused')", id);
  if (!issue) return;
  const prev = await one<{ created_at: string }>("SELECT created_at FROM newsletter_issues WHERE created_at < ? ORDER BY created_at DESC LIMIT 1", issue.created_at);
  const since = prev?.created_at ?? DateTime.fromISO(issue.created_at).minus({ months: 1 }).toJSDate().toISOString();
  await run("UPDATE newsletter_issues SET items = ? WHERE id = ?", JSON.stringify(await whatsNew(since, nowIso(), origin)), id);
}

/** One subscriber's copy of an issue. */
export function issueMessage(issue: Pick<IssueRow, "subject" | "intro" | "items">, email: string, token: string, origin = SITE_URL): Message {
  return {
    to: email,
    subject: issue.subject,
    paragraphs: issue.intro.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean),
    items: parseJson<IssueItem[]>(issue.items, []),
    action: { label: "Find my matches", url: `${origin}/start` },
    footnote: "You're getting this because you subscribed to Blurbule's newsletter.",
    unsubscribe: { page: unsubscribeUrl(origin, token), oneClick: oneClickUrl(origin, token) },
  };
}

/** Tells everyone at Blurbule with an admin account. */
export async function mailAdmins(subject: string, paragraphs: string[], action: { label: string; path: string }) {
  for (const a of await all<{ email: string }>("SELECT email FROM users WHERE role = 'admin'")) {
    await sendEmail({ to: a.email, subject, paragraphs, action: { label: action.label, url: `${SITE_URL}${action.path}` } });
  }
}

let ticking = false;

/**
 * The newsletter's regular step, run by the scheduled jobs (lib/scheduled.ts): make this month's
 * issue if it's due, start sending any whose review time has passed, then send the next batch.
 */
export async function newsletterTick(now = new Date()): Promise<{ built: string | null; sent: number }> {
  if (ticking) return { built: null, sent: 0 };
  ticking = true;
  try {
    const built = await buildIssue(now);
    if (built) {
      const when = `${DateTime.fromISO(built.send_at).setZone(TEAM_ZONE).setLocale("en-GB").toFormat("d LLLL 'at' HH:mm")} ${zoneAbbr(TEAM_ZONE, built.send_at)}`;
      await mailAdmins(
        "This month's newsletter is waiting for your approval",
        [`Nothing goes out until you approve it. Read it, change its subject and opening words if you like, then approve it for ${when}, another time, or straight away.`],
        { label: "Read and approve it", path: `/admin/newsletter/${built.id}` },
      );
    }
    // Only issues our team approved, once their time comes.
    for (const i of await all<{ id: string }>("SELECT id FROM newsletter_issues WHERE status = 'ready' AND approved_at IS NOT NULL AND send_at <= ?", now.toISOString())) {
      await tx(async () => {
        await run("UPDATE newsletter_issues SET status = 'sending' WHERE id = ?", i.id);
        // Everyone subscribed at this moment gets it; anyone who confirms later starts with the next one.
        await run("INSERT OR IGNORE INTO newsletter_deliveries (issue_id, subscriber_id) SELECT ?, id FROM newsletter_subscribers WHERE status = 'subscribed'", i.id);
      });
    }
    return { built: built?.month ?? null, sent: await sendBatch(now) };
  } finally {
    ticking = false;
  }
}

async function sendBatch(now: Date): Promise<number> {
  // With no email service set up on a live site, nothing would arrive: wait until there is one.
  if (!emailProvider()) return 0;
  const lastDay = (await one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM newsletter_deliveries WHERE sent_at > ?",
    new Date(now.getTime() - 86_400_000).toISOString(),
  ))!.n;
  let room = DAILY_LIMIT - lastDay;
  let sent = 0;
  for (const issue of await all<IssueRow>("SELECT * FROM newsletter_issues WHERE status = 'sending' ORDER BY send_at")) {
    if (timeUp()) break;
    if (room <= 0) break;
    const waiting = `d.issue_id = ? AND (d.status = 'queued' OR (d.status = 'failed' AND d.attempts < ${MAX_ATTEMPTS}))`;
    const batch = await all<{ subscriber_id: string; email: string; token: string }>(
      `SELECT d.subscriber_id, s.email, s.token FROM newsletter_deliveries d JOIN newsletter_subscribers s ON s.id = d.subscriber_id
        WHERE ${waiting} ORDER BY d.attempts LIMIT ?`,
      issue.id, room,
    );
    for (const d of batch) {
      if (timeUp()) break;
      const ok = await sendEmail(issueMessage(issue, d.email, d.token));
      await run(
        "UPDATE newsletter_deliveries SET status = ?, attempts = attempts + 1, sent_at = ? WHERE issue_id = ? AND subscriber_id = ?",
        ok ? "sent" : "failed", ok ? nowIso() : null, issue.id, d.subscriber_id,
      );
      room--;
      if (ok) sent++;
    }
    const left = (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM newsletter_deliveries d WHERE ${waiting}`, issue.id))!.n;
    if (!left) await run("UPDATE newsletter_issues SET status = 'sent', sent_at = ? WHERE id = ?", nowIso(), issue.id);
  }
  return sent;
}
