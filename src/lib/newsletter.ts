import "server-only";
import { randomBytes } from "node:crypto";
import { DateTime } from "luxon";
import { all, newId, nowIso, one, parseJson, run, tx } from "./db";
import { emailProvider, sendEmail, type Message } from "./email";
import { SITE_URL } from "./site-url";
import { TEAM_ZONE, zoneAbbr } from "./zones";
import { timeUp } from "./job-runs";
import { TAX_GIVEN } from "./card-sql";
import { CONTACT_EMAIL } from "./contact";

// The monthly newsletters. Someone subscribes with their email address and confirms from the email we send (double
// opt-in), or ticks the box when they make an account or pay (the user, 2026-12-15; never ticked for them, as CASL
// asks), and every newsletter carries an Unsubscribe button that takes them off the list in one step. We keep the
// address with when they subscribed and when they left (the user, 2026-12-13: "include people that unsubscribed and
// when they did"), and they can come back by confirming again.
//
// There are three, each written for its readers (the user, 2026-12-15): one for learners, one for artists, and a
// general one for subscribers with no profile on Blurbule. Which ones someone gets comes from their account, found by
// the address they subscribed with (see GROUP_SQL), and our team can send any issue to more groups as well. In the
// first week of each month the learners' and general issues are put together from what's new since the last one
// (posts that went out, looks published), and the artists' is made empty for the team's own news. Our team adds their
// own news to any of them. Nothing is sent until someone at Blurbule approves it (the user, 2026-12-13: "must be
// approved by us before sending"); then it goes out at the time they chose, in batches that stay inside the email
// service's daily allowance. Each ends with a way to tell a friend, with no reward (the user, 2026-12-15).

/** Who an issue is written for. */
export const AUDIENCES = ["learners", "artists", "general"] as const;
export type Audience = (typeof AUDIENCES)[number];
export const isAudience = (v: unknown): v is Audience => AUDIENCES.includes(v as Audience);
export const AUDIENCE_LABEL: Record<Audience, string> = { learners: "Learners", artists: "Artists", general: "General" };

const hasAccount = (profiles: string) =>
  `EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(s.email) AND u.password_hash != 'deleted' AND ${profiles})`;

/**
 * SQL that's true when the subscriber `s` is in a group: a learner profile puts them in Learners, an artist profile in
 * Artists (both, in both), and no account, or an account with neither profile, in General.
 */
export const GROUP_SQL: Record<Audience, string> = {
  learners: hasAccount("u.learner_since IS NOT NULL"),
  artists: hasAccount("u.artist_since IS NOT NULL"),
  general: `NOT ${hasAccount("(u.learner_since IS NOT NULL OR u.artist_since IS NOT NULL)")}`,
};

/**
 * Where someone subscribed (the user, 2026-12-15: "distinguish the source"): the newsletter form on the site, the box
 * when making an account, or the box at checkout. A comeback after unsubscribing counts from where they came back.
 */
export const SOURCES = ["form", "signup", "checkout"] as const;
export type Source = (typeof SOURCES)[number];
export const SOURCE_LABEL: Record<Source, string> = { form: "Newsletter form", signup: "Account sign-up", checkout: "Checkout" };

/** One thing in an issue. `own` marks what our team added, which stays when what's new is collected again. */
export type IssueItem = { title: string; text: string; url?: string; own?: boolean };

export type IssueRow = {
  id: string;
  month: string;
  subject: string;
  intro: string;
  items: string;
  /** 'skipped': our team skipped that month's issue, so it isn't made again by itself. */
  status: "ready" | "paused" | "sending" | "sent" | "skipped";
  audience: Audience;
  /** The groups it goes to, comma-separated; empty for its own. */
  send_to: string;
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

/** The groups an issue goes to: those our team ticked, or its own. */
export function sendTo(issue: Pick<IssueRow, "audience" | "send_to">): Audience[] {
  const picked = issue.send_to.split(",").filter(isAudience);
  return picked.length ? AUDIENCES.filter((a) => picked.includes(a)) : [issue.audience];
}

/** The month an issue belongs to, on Blurbule's own clock. */
export const issueMonth = (now: Date) => DateTime.fromJSDate(now, { zone: TEAM_ZONE }).toFormat("yyyy-LL");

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

/**
 * Who sends the newsletter and how to reach them, under every issue and every email asking someone to confirm it:
 * Canada's anti-spam law (CASL) asks each one for the sender's name, a mailing address, and an email address, phone
 * number or website. The address is set in BUSINESS_ADDRESS; null until it is.
 */
export function senderLine(): string | null {
  const address = process.env.BUSINESS_ADDRESS?.replace(/\s+/g, " ").trim();
  return address ? `Sent by Blurbule, ${address}. Write to us at ${CONTACT_EMAIL}.` : null;
}

/** Newsletters that would really be emailed (not just written to the server log) wait for that address. */
export function waitingForAddress(): boolean {
  const provider = emailProvider();
  return (provider === "resend" || provider === "postmark") && !senderLine();
}

export function confirmMessage(email: string, origin: string, token: string): Message {
  return {
    to: email,
    subject: "Confirm your Blurbule newsletter",
    paragraphs: [
      "Confirm, and you’ll get Blurbule’s newsletter: new guides from the blog, plus the latest looks from our artists if you learn on Blurbule, or news for artists if you teach on it.",
      "Didn’t ask for it? Ignore this email and you won’t hear from us.",
    ],
    action: { label: "Confirm my subscription", url: confirmUrl(origin, token) },
    footnote: [`This link works for ${CONFIRM_DAYS} days.`, senderLine()].filter(Boolean).join(" "),
  };
}

/** The address a token belongs to and where it stands, or null for a link that's expired. */
export const findSubscriber = async (token: string) =>
  await one<{ email: string; status: "pending" | "subscribed" | "unsubscribed" }>("SELECT email, status FROM newsletter_subscribers WHERE token = ?", token) ?? null;

/**
 * Puts them on the list from a link in our email: a first confirmation, or coming back after unsubscribing (a new
 * subscribed date). Either way it came through the newsletter form's email, so that's where they subscribed from.
 */
export async function confirmSubscription(token: string): Promise<boolean> {
  return (
    Number(
      (await run(
        "UPDATE newsletter_subscribers SET status = 'subscribed', source = 'form', confirmed_at = ?, unsubscribed_at = NULL WHERE token = ? AND status IN ('pending','unsubscribed')",
        nowIso(),
        token,
      )).changes,
    ) > 0
  );
}

/**
 * Someone ticked the newsletter box when making an account ("signup") or paying ("checkout"). Ticking it is their yes,
 * so there's no newsletter email to confirm: they're on the list once the address is shown to be theirs, at once when
 * it already is (`confirmed`: Google confirmed it, or they confirmed it before paying), or else when they confirm their
 * account's email (accountEmailConfirmed). Already subscribed: nothing changes. Unsubscribed before: ticking the box
 * again brings them back.
 */
export async function subscribeAccount(email: string, source: Exclude<Source, "form">, confirmed: boolean) {
  const now = nowIso();
  const added = Number(
    (await run(
      "INSERT OR IGNORE INTO newsletter_subscribers (id, email, token, status, source, confirmed_at) VALUES (?, ?, ?, ?, ?, ?)",
      newId(), email, randomBytes(24).toString("base64url"), confirmed ? "subscribed" : "pending", source, confirmed ? now : null,
    )).changes,
  );
  if (added) return;
  if (confirmed) {
    await run(
      "UPDATE newsletter_subscribers SET status = 'subscribed', source = ?, confirmed_at = ?, unsubscribed_at = NULL WHERE lower(email) = lower(?) AND status != 'subscribed'",
      source, now, email,
    );
  } else {
    await run("UPDATE newsletter_subscribers SET status = 'pending', source = ? WHERE lower(email) = lower(?) AND status != 'subscribed'", source, email);
  }
}

/**
 * An account's email address was just confirmed: a newsletter asked for with the box when signing up or paying, waiting
 * on that, starts now. Call it wherever email_verified_at is set.
 */
export async function accountEmailConfirmed(userId: string) {
  await run(
    `UPDATE newsletter_subscribers SET status = 'subscribed', confirmed_at = ?, unsubscribed_at = NULL
      WHERE status = 'pending' AND source IN ('signup','checkout')
        AND lower(email) = (SELECT lower(u.email) FROM users u WHERE u.id = ? AND u.email_verified_at IS NOT NULL)`,
    nowIso(), userId,
  );
}

/**
 * A sign-up waiting on an address nobody had confirmed, when someone first proves the address (lib/account.ts,
 * startFresh): dropped, not started. Whoever signed up may have mistyped their own address, so its owner never asked.
 */
export async function dropPendingSignup(email: string) {
  await run("DELETE FROM newsletter_subscribers WHERE status = 'pending' AND source IN ('signup','checkout') AND lower(email) = lower(?)", email);
}

/**
 * An account moved to a new email address: its newsletter subscription (or the record that they left) moves with it,
 * so it keeps matching their account, unless the new address has one of its own.
 */
export async function accountEmailChanged(from: string, to: string) {
  await run(
    `UPDATE newsletter_subscribers SET email = ? WHERE lower(email) = lower(?)
        AND NOT EXISTS (SELECT 1 FROM newsletter_subscribers o WHERE lower(o.email) = lower(?))`,
    to, from, to,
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

/**
 * What's new between two times, for an issue written for `audience`: posts that went out, and looks first published
 * then that are on show (not hidden, held, taken down or left behind by an artist who left). Since 2026-12-12 our team
 * doesn't check each video, so a look counts as new when it's published, not when it's verified. The artists' issue
 * is the team's own news, so nothing is collected for it. Artists' looks go to learners only, never to subscribers
 * without an account (the owner's notes, 2026-12-16: "that's going to be private to the people who have created an
 * account"), so the general issue has the blog's guides alone, without the monthly round-up of tutorials.
 */
async function whatsNew(audience: Audience, since: string, until: string, origin: string): Promise<IssueItem[]> {
  if (audience === "artists") return [];
  const posts = await all<{ slug: string; title: string; summary: string }>(
    `SELECT slug, title, summary FROM blog_posts WHERE status = 'scheduled' AND publish_at > ? AND publish_at <= ?
        ${audience === "general" ? "AND source <> 'roundup'" : ""} ORDER BY publish_at`,
    since, until,
  );
  if (audience === "general") return posts.map((p) => ({ title: p.title, text: p.summary, url: `${origin}/blog/${p.slug}` }));
  const looks = await all<{ id: string; title: string; artist: string; video: number; live: number }>(
    `SELECT l.id, l.title, u.display_name AS artist,
            CASE WHEN l.sell_tutorial = 1 AND l.video_file IS NOT NULL THEN 1 ELSE 0 END AS video, l.sell_live AS live
       FROM looks l JOIN users u ON u.id = l.expert_id JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE l.status = 'published' AND l.published_at > ? AND l.published_at <= ?
        AND l.removed_at IS NULL AND l.held_at IS NULL AND l.hidden_at IS NULL AND l.left_at IS NULL AND l.deleted_at IS NULL
        AND e.hidden_at IS NULL AND ${TAX_GIVEN("e")} AND u.suspended_at IS NULL AND u.password_hash != 'deleted'
      ORDER BY l.published_at DESC LIMIT 6`,
    since, until,
  );
  const how = (l: { artist: string; video: number; live: number }) =>
    l.video && l.live ? `A video tutorial by ${l.artist}, who also teaches it live` : l.video ? `A video tutorial by ${l.artist}` : `Taught live by ${l.artist}`;
  return [
    ...posts.map((p) => ({ title: p.title, text: p.summary, url: `${origin}/blog/${p.slug}` })),
    ...looks.map((l) => ({ title: l.title, text: how(l), url: `${origin}/looks/${l.id}` })),
  ];
}

/**
 * Where the next issue for a group picks up: when its last one was made, or a month back for the first. A skipped issue
 * doesn't count, so what was new that month goes in the next one.
 */
async function issueStart(audience: Audience, now: Date, before?: string) {
  const prev = await one<{ created_at: string }>(
    `SELECT created_at FROM newsletter_issues WHERE audience = ? AND status <> 'skipped' ${before ? "AND created_at < ?" : ""} ORDER BY created_at DESC LIMIT 1`,
    ...(before ? [audience, before] : [audience]),
  );
  return prev?.created_at ?? DateTime.fromJSDate(now).minus({ months: 1 }).toJSDate().toISOString();
}

// Issues don't claim our team verified anything (the user's choice, 2026-12-11).
export const DEFAULT_INTRO: Record<Audience, string> = {
  learners: "Here’s what’s new on Blurbule this month.",
  artists: "Here’s what’s new for artists on Blurbule this month.",
  general: "Here’s what’s new on Blurbule this month.",
};
/** The opening words issues were made with until 2026-12-18: an issue made then with nothing added is still empty. */
const EARLIER_INTRO: Record<Audience, string> = {
  learners: "Here's what's new on Blurbule since we last wrote.",
  artists: "Here's what's new for artists on Blurbule.",
  general: "Here's what's new on Blurbule since we last wrote.",
};

const subjectFor = (audience: Audience, month: string) =>
  `${audience === "artists" ? "Blurbule for artists" : "What’s new at Blurbule"}: ${DateTime.fromFormat(month, "yyyy-LL").setLocale("en-GB").toFormat("LLLL")}`;

/** Nothing in it but the opening words it was made with: there's nothing to send yet. */
export const issueEmpty = (issue: Pick<IssueRow, "audience" | "intro" | "items">) =>
  !parseJson<IssueItem[]>(issue.items, []).length &&
  [DEFAULT_INTRO[issue.audience], EARLIER_INTRO[issue.audience]].includes(issue.intro.trim());

/**
 * This month's issue for a group, if it hasn't been made. Made by itself in the first week of the month: the learners'
 * and general ones when there's something new to put in them, the artists' always (empty, for the team's news).
 * `anyDay` is for someone at Blurbule making one later by hand, which they can fill themselves.
 */
export async function buildIssue(audience: Audience, now = new Date(), { anyDay = false, origin = SITE_URL } = {}): Promise<IssueRow | null> {
  const month = issueMonth(now);
  if (!anyDay && DateTime.fromJSDate(now, { zone: TEAM_ZONE }).day > BUILD_BY_DAY) return null;
  if (await one("SELECT 1 FROM newsletter_issues WHERE month = ? AND audience = ?", month, audience)) return null;
  const items = await whatsNew(audience, await issueStart(audience, now), now.toISOString(), origin);
  if (!items.length && !anyDay && audience !== "artists") return null;
  const id = newId();
  const made = (await run(
    "INSERT OR IGNORE INTO newsletter_issues (id, month, audience, send_to, subject, intro, items, send_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    id, month, audience, audience, subjectFor(audience, month), DEFAULT_INTRO[audience], JSON.stringify(items),
    new Date(now.getTime() + REVIEW_HOURS * 3_600_000).toISOString(),
  )).changes;
  return Number(made) ? (await one<IssueRow>("SELECT * FROM newsletter_issues WHERE id = ?", id))! : null;
}

/**
 * Collects what's new again for an issue that hasn't gone out yet, picking up anything published since it was made.
 * What our team added stays, first.
 */
export async function refreshIssue(id: string, origin = SITE_URL) {
  const issue = await one<IssueRow>("SELECT * FROM newsletter_issues WHERE id = ? AND status IN ('ready','paused')", id);
  if (!issue) return;
  const since = await issueStart(issue.audience, DateTime.fromISO(issue.created_at).toJSDate(), issue.created_at);
  const own = parseJson<IssueItem[]>(issue.items, []).filter((i) => i.own);
  await run("UPDATE newsletter_issues SET items = ? WHERE id = ?", JSON.stringify([...own, ...(await whatsNew(issue.audience, since, nowIso(), origin))]), id);
}

/** Who's reading a copy: where to send it, their unsubscribe token, and whether they learn or teach on Blurbule. */
export type Reader = { email: string; token: string; learns: boolean; teaches: boolean };

/** A reader for each group, to show our team how an issue arrives for them. */
export const sampleReader = (group: Audience): Reader => ({
  email: "you@example.com",
  token: "preview",
  learns: group === "learners",
  teaches: group === "artists",
});

const mailto = (subject: string, body: string) => `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

/**
 * One subscriber's copy of an issue. What's at the end depends on the issue and the reader (the user, 2026-12-15:
 * content that encourages them "to join, spread the word, etc as appropriate"): learners are sent to their matches
 * and anyone else to find theirs; artists to their studio, and anyone who doesn't teach yet is invited to start; then
 * a way to tell a friend, with no reward. The words for friends say only what the site itself says.
 */
export function issueMessage(issue: Pick<IssueRow, "subject" | "intro" | "items" | "audience">, reader: Reader, origin = SITE_URL): Message {
  const forArtists = issue.audience === "artists";
  const tellLearner = {
    text: "Know someone who’d love this?",
    link: {
      label: "Tell a friend",
      url: mailto(
        "Have a look at Blurbule",
        `Blurbule matches you with makeup pros who share your skin tone, undertone and features, then you learn their tricks in video tutorials and live sessions: ${origin}`,
      ),
    },
  };
  const tellArtist = {
    text: "Know a makeup artist who’d love this?",
    link: {
      label: "Tell them about Blurbule",
      url: mailto(
        "Teach your looks on Blurbule",
        `On Blurbule, makeup artists teach their looks from wherever they’re comfiest, in video tutorials and live sessions, to learners who share their skin tone, undertone and features: ${origin}/teach`,
      ),
    },
  };
  // The user, 2026-12-18: "teach from the comfort of your home" / "make money straight from your couch", then "shouldnt be exact and redundant, use common sense and creativty": each place says it its own way.
  const invite = "Do makeup professionally? Teach your looks on Blurbule without leaving the house, in video tutorials, live sessions or both, to learners who share your skin tone, undertone and features.";
  const action: Message["action"] = forArtists
    ? reader.teaches
      ? { label: "Go to your studio", url: `${origin}/studio` }
      : { lead: invite, label: "Start teaching", url: `${origin}/teach` }
    : reader.learns
      ? { label: "See your matches", url: `${origin}/matches` }
      : { label: "Find my matches", url: `${origin}/start` };
  const items = parseJson<IssueItem[]>(issue.items, []);
  // Not asked twice: an issue that already invites artists in one of its items (like the launch issue) has no line
  // under it saying the same.
  const invitesArtists = items.some((i) => /\/teach\/?$/.test(i.url ?? ""));
  const closing: NonNullable<Message["closing"]> = forArtists
    ? [tellArtist]
    : issue.audience === "general" && !reader.teaches && !invitesArtists
      ? [{ text: "Do makeup professionally? Make money straight from your couch.", link: { label: "Teach on Blurbule", url: `${origin}/teach` } }, tellLearner]
      : [tellLearner];
  return {
    to: reader.email,
    subject: issue.subject,
    paragraphs: issue.intro.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean),
    items: items.map(({ title, text, url }) => ({ title, text, url })),
    action,
    closing,
    footnote: ["You’re getting this because you subscribed to Blurbule’s newsletter.", senderLine()].filter(Boolean).join(" "),
    unsubscribe: { page: unsubscribeUrl(origin, reader.token), oneClick: oneClickUrl(origin, reader.token) },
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
 * The newsletters' regular step, run by the scheduled jobs (lib/scheduled.ts): make this month's issues if they're
 * due, start sending any whose review time has passed, then send the next batch.
 */
export async function newsletterTick(now = new Date()): Promise<{ built: string | null; sent: number }> {
  if (ticking) return { built: null, sent: 0 };
  ticking = true;
  try {
    const built: IssueRow[] = [];
    for (const audience of AUDIENCES) {
      const issue = await buildIssue(audience, now);
      if (issue) built.push(issue);
    }
    if (built.length) {
      const when = (iso: string) => `${DateTime.fromISO(iso).setZone(TEAM_ZONE).setLocale("en-US").toFormat("LLLL d 'at' h:mm a")} ${zoneAbbr(TEAM_ZONE, iso)}`;
      await mailAdmins(
        built.length === 1 ? `This month’s ${AUDIENCE_LABEL[built[0].audience].toLowerCase()} newsletter is waiting for you` : "This month’s newsletters are waiting for you",
        [
          "Nothing goes out until you approve it. Read each one, change its subject and opening words or add your own news, then approve it for the time suggested, another time, or straight away.",
          ...built.map((b) => {
            const n = parseJson<IssueItem[]>(b.items, []).length;
            return n
              ? `${AUDIENCE_LABEL[b.audience]}: ${n} thing${n === 1 ? "" : "s"} in it, suggested for ${when(b.send_at)}.`
              : `${AUDIENCE_LABEL[b.audience]}: empty until you add your news. Skip it from its page if there’s nothing to say this month.`;
          }),
        ],
        { label: built.length === 1 ? "Read it" : "Read them", path: built.length === 1 ? `/admin/newsletter/${built[0].id}` : "/admin/newsletter" },
      );
    }
    // Only issues our team approved, once their time comes.
    for (const i of await all<Pick<IssueRow, "id" | "audience" | "send_to">>(
      "SELECT id, audience, send_to FROM newsletter_issues WHERE status = 'ready' AND approved_at IS NOT NULL AND send_at <= ?",
      now.toISOString(),
    )) {
      await tx(async () => {
        await run("UPDATE newsletter_issues SET status = 'sending' WHERE id = ?", i.id);
        // Everyone in its groups who's subscribed at this moment gets it, once; anyone who confirms later starts with the next one.
        await run(
          `INSERT OR IGNORE INTO newsletter_deliveries (issue_id, subscriber_id)
           SELECT ?, s.id FROM newsletter_subscribers s WHERE s.status = 'subscribed' AND (${sendTo(i).map((g) => GROUP_SQL[g]).join(" OR ")})`,
          i.id,
        );
      });
    }
    return { built: built.map((b) => `${b.month} ${b.audience}`).join(", ") || null, sent: await sendBatch(now) };
  } finally {
    ticking = false;
  }
}

async function sendBatch(now: Date): Promise<number> {
  // With no email service set up on a live site, nothing would arrive: wait until there is one. Nor without the mailing
  // address every newsletter has to show (senderLine).
  if (!emailProvider() || waitingForAddress()) return 0;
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
    const batch = await all<{ subscriber_id: string; email: string; token: string; learns: boolean; teaches: boolean }>(
      `SELECT d.subscriber_id, s.email, s.token, ${GROUP_SQL.learners} AS learns, ${GROUP_SQL.artists} AS teaches
         FROM newsletter_deliveries d JOIN newsletter_subscribers s ON s.id = d.subscriber_id
        WHERE ${waiting} ORDER BY d.attempts LIMIT ?`,
      issue.id, room,
    );
    for (const d of batch) {
      if (timeUp()) break;
      const ok = await sendEmail(issueMessage(issue, { email: d.email, token: d.token, learns: !!d.learns, teaches: !!d.teaches }));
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
