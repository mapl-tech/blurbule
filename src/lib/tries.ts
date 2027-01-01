import "server-only";
import type { User } from "./auth";
import { all, one, run, tx, newId, nowIso } from "./db";
import { deleteFile, saveUpload, UploadError } from "./files";
import { mediaUrl } from "./media";
import { LISTED, PAUSED_SQL } from "./card-sql";
import { sendPush } from "./notifications";
import { noteAttempt, recentAttempts } from "./limits";
import { selfPromotionError } from "./self-promotion";
import { holdsBack, lookTerms } from "./try-screen";

// ---------------------------------------------------------------------------------------------
// Tries (the user, 2026-12-30: "yes, build this"; db/41_tries.sql): on a look's own page, learners who unlocked it post a
// photo of how it turned out on them, with a short note. The look's artist can reply (no Artist's pick: the user, 2026-12-31);
// members heart them and leave short comments. Only signed-in members ever see them ("just members"), never visitors,
// search engines or link previews. Report sends one to our team (Admin › Reports), who hide it or leave it up: the site
// never hides anything by itself. Block: neither member sees the other's Tries or comments, nor comments on the other's.
// Photos are kept like every photo (lib/files.ts: re-saved, so nothing hidden in them, like where they were taken, is
// kept) and are never used for matching or face measurements.
// ---------------------------------------------------------------------------------------------

/** The most a Try's note, and a comment, can be. */
export const TRY_NOTE_MAX = 280;
export const TRY_COMMENT_MAX = 300;
export const TRY_REPORT_DETAILS_MAX = 600;
/** The most Tries one learner has on one look (the user, 2026-12-31: "learner can post maximum 3 tries (not 10/day)", "3 per
 * look": deleting one frees a space; no daily count). */
export const TRIES_PER_LOOK = 3;
export const TRIES_FULL_LINE = `That’s ${TRIES_PER_LOOK} Tries, the most for one look. Delete one to post another.`;

/** How many Tries `userId` has on a look, hidden ones too (they still count). */
export async function myTryCount(userId: string, lookId: string) {
  return Number((await one<{ n: number | string }>("SELECT COUNT(*) AS n FROM tries WHERE user_id = ? AND look_id = ?", userId, lookId))?.n ?? 0);
}

/** How many Tries a look page shows before "Show all". */
export const TRIES_SHOWN = 6;
/** Under a Try whose words are partly kept from a member who hasn't unlocked the look (the user, 2026-12-31: "no need to specify the number, just something short like unlock look to view all comments"). */
export const TRY_MORE_LINE = "Unlock the look to view all comments";
/** Under a buyer's own comment, or note, that the screen keeps for people who unlocked the look (lib/try-screen.ts). */
export const TRY_HELD_BACK = "Only people who unlocked the look see this: it mentions what’s in the tutorial.";

/** Why someone reports a Try or a comment, as the report form lists them and our team reads them. */
export const TRY_REPORT_REASONS = {
  unkind: "Unkind or bullying",
  body: "It’s about someone’s face or body, not the makeup",
  nudity: "Nudity or something not OK to show",
  spam: "Spam, ads or links",
  not_the_look: "It’s not this look",
  other: "Something else",
} as const;
export type TryReportReason = keyof typeof TRY_REPORT_REASONS;
export const isTryReportReason = (v: unknown): v is TryReportReason => typeof v === "string" && Object.hasOwn(TRY_REPORT_REASONS, v);

/**
 * SQL: `a` and `b` (user id expressions) have blocked each other, either way round. Each appears twice, `a` first:
 * with placeholders, give their values in the order a, b, b, a.
 */
const BLOCKED_SQL = (a: string, b: string) =>
  `EXISTS (SELECT 1 FROM member_blocks mb WHERE (mb.blocker_id = ${a} AND mb.blocked_id = ${b}) OR (mb.blocker_id = ${b} AND mb.blocked_id = ${a}))`;

/** Whether two members have blocked each other, either way round. */
export async function blockedBetween(a: string, b: string) {
  if (a === b) return false;
  return !!(await one(`SELECT 1 AS x WHERE ${BLOCKED_SQL("?", "?")}`, a, b, b, a));
}

/** Whether a look shows Tries at all: published, not deleted, its artist on show with their tax information in. */
export async function lookTakesTries(lookId: string) {
  return !!(await one(
    `SELECT 1 FROM looks l JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE l.id = ? AND l.status = 'published' AND l.deleted_at IS NULL AND e.hidden_at IS NULL AND ${LISTED("e")}`,
    lookId,
  ));
}

const suspended = async (userId: string) => !!(await one("SELECT 1 FROM users WHERE id = ? AND suspended_at IS NOT NULL", userId));

/**
 * Whether `user` can post a Try of a look: a learner who unlocked it (and whose access isn't paused by a bank dispute), or
 * whose live session of it is over; not its artist, not our team, not while suspended.
 */
export async function canPostTry(user: Pick<User, "id" | "learns" | "role"> | null, look: { id: string; expert_id: string }) {
  if (!user || !user.learns || user.role === "admin" || user.id === look.expert_id) return false;
  // Both asked at once: posting needs neither a suspension nor a missing unlock.
  const [off, unlocked] = await Promise.all([suspended(user.id), hasUnlocked(user.id, look.id)]);
  return !off && unlocked;
}

/**
 * Whether `userId` unlocked a look: bought its tutorial (access not paused by a bank dispute) or had its live session.
 * Only they get the product list, so only they read the Tries' words that name what's in it (the user, 2026-12-31:
 * "members that didnt buy the look shouldnt be able to get that info by commenting on tries"; lib/try-screen.ts).
 */
export async function hasUnlocked(userId: string, lookId: string) {
  return !!(await one(
    `SELECT 1 FROM purchases p WHERE p.user_id = ? AND p.look_id = ? AND NOT ${PAUSED_SQL("p.payment_id")}
     UNION ALL
     SELECT 1 FROM bookings b WHERE b.user_id = ? AND b.look_id = ? AND b.status IN ('completed','no_show_user')
     LIMIT 1`,
    userId, lookId, userId, lookId,
  ));
}

/** Whether `viewer` reads every word of a look's Tries: our team, its artist, or someone who unlocked it. */
export async function readsTryWords(viewer: Pick<User, "id" | "role">, look: { id: string; expert_id: string }) {
  return viewer.role === "admin" || viewer.id === look.expert_id || (await hasUnlocked(viewer.id, look.id));
}

/** Of `userIds`, the ones who unlocked the look. */
async function unlockedAmong(lookId: string, userIds: string[]) {
  if (!userIds.length) return new Set<string>();
  const marks = userIds.map(() => "?").join(", ");
  const rows = await all<{ user_id: string }>(
    `SELECT p.user_id FROM purchases p WHERE p.look_id = ? AND p.user_id IN (${marks}) AND NOT ${PAUSED_SQL("p.payment_id")}
     UNION
     SELECT b.user_id FROM bookings b WHERE b.look_id = ? AND b.user_id IN (${marks}) AND b.status IN ('completed','no_show_user')`,
    lookId, ...userIds, lookId, ...userIds,
  );
  return new Set(rows.map((r) => r.user_id));
}

export type TryComment = {
  id: string;
  name: string;
  body: string;
  /** Written by the look's artist: shown as their reply. */
  byArtist: boolean;
  mine: boolean;
  /** Hidden by our team: only its author and our team still see it, marked so. */
  hidden: boolean;
  /** The viewer can remove it: theirs, or a comment on their own Try. */
  removable: boolean;
  /** The viewer can report it, or block its author. */
  reportable: boolean;
  /** The viewer's own, kept for people who unlocked the look (the screen, or our team): they're told so under it. */
  heldBack: boolean;
  authorId: string;
  ago: string;
};

export type TryView = {
  id: string;
  name: string;
  authorId: string;
  photo: string;
  note: string;
  commentsOff: boolean;
  hidden: boolean;
  hearts: number;
  hearted: boolean;
  mine: boolean;
  ago: string;
  comments: TryComment[];
  /** Some of its words are kept from the viewer, who hasn't unlocked the look: never sent to the page, only this. */
  more: boolean;
  /** The viewer's own Try, its note kept for people who unlocked the look: they're told so under it. */
  noteHeldBack: boolean;
};

/** "Today", "Yesterday", "3 days ago", "2 weeks ago", "Mar 4". */
export function agoWords(iso: string) {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  if (days < 1) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} week${Math.floor(days / 7) === 1 ? "" : "s"} ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

type TryRow = {
  id: string; user_id: string; name: string; photo_file: string; note: string; comments_off: number; note_buyers_only: number | string;
  hidden_at: string | null; created_at: string; hearts: number | string; hearted: number | string;
};
type CommentRow = {
  id: string; try_id: string; user_id: string; name: string; body: string; hidden_at: string | null; created_at: string;
  buyers_only: number | string; team_buyers_only: number | string | null;
};

/**
 * A look's Tries as `viewer` sees them, the newest first: none hidden by our team (but their own,
 * marked, and all of them for our team), none from or about a member they've blocked or who blocked them. `limit`:
 * how many; the total comes back too, for "Show all". Someone who hasn't unlocked the look gets every Try with its
 * hearts and other members' comments, but none of the words of the artist or people who unlocked it that the screen
 * keeps for buyers (lib/try-screen.ts), or that our team does: those never leave the server.
 */
export async function lookTries(look: { id: string; expert_id: string }, viewer: Pick<User, "id" | "role">, limit?: number): Promise<{ tries: TryView[]; total: number }> {
  const staff = viewer.role === "admin";
  const shownSql = `t.look_id = ? AND (${staff ? "TRUE" : "t.hidden_at IS NULL OR t.user_id = ?"}) AND NOT ${BLOCKED_SQL("t.user_id", "?")}`;
  const params = staff ? [look.id, viewer.id, viewer.id] : [look.id, viewer.id, viewer.id, viewer.id];
  // The count, the page of Tries and whether the viewer reads every word are asked at once.
  const [counted, rows, words] = await Promise.all([
    one<{ n: number | string }>(`SELECT COUNT(*) AS n FROM tries t WHERE ${shownSql}`, ...params),
    all<TryRow>(
      `SELECT t.id, t.user_id, COALESCE(u.display_name, '') AS name, t.photo_file, t.note, t.comments_off, t.note_buyers_only, t.hidden_at, t.created_at,
            (SELECT COUNT(*) FROM try_hearts h WHERE h.try_id = t.id) AS hearts,
            (SELECT COUNT(*) FROM try_hearts h WHERE h.try_id = t.id AND h.user_id = ?) AS hearted
       FROM tries t JOIN users u ON u.id = t.user_id
      WHERE ${shownSql}
      ORDER BY t.created_at DESC
      ${limit ? `LIMIT ${Math.max(1, Math.floor(limit))}` : ""}`,
      viewer.id, ...params,
    ),
    readsTryWords(viewer, look),
  ]);
  const total = Number(counted?.n ?? 0);
  return { tries: await withComments(rows, look.expert_id, viewer, words ? null : look.id), total };
}

/**
 * The Tries with their comments, as `viewer` sees them. `screenFor`: the look, when the viewer hasn't unlocked it. Then
 * a comment is left out when our team keeps it for people who unlocked the look, or when the screen does and its writer
 * knows what's in the tutorial: someone who unlocked it, the Try's poster or the look's artist. Other members' comments
 * are always there. A Try's note likewise. The viewer's own words are always theirs to see.
 */
async function withComments(rows: TryRow[], artistId: string | ((tryId: string) => string), viewer: Pick<User, "id" | "role">, screenFor: string | null = null): Promise<TryView[]> {
  if (!rows.length) return [];
  const staff = viewer.role === "admin";
  const ids = rows.map((r) => r.id);
  const marks = ids.map(() => "?").join(", ");
  const comments = await all<CommentRow>(
    `SELECT c.id, c.try_id, c.user_id, COALESCE(u.display_name, '') AS name, c.body, c.hidden_at, c.created_at, c.buyers_only, c.team_buyers_only
       FROM try_comments c JOIN users u ON u.id = c.user_id
      WHERE c.try_id IN (${marks}) AND (${staff ? "TRUE" : "c.hidden_at IS NULL OR c.user_id = ?"}) AND NOT ${BLOCKED_SQL("c.user_id", "?")}
      ORDER BY c.created_at ASC`,
    ...ids, ...(staff ? [] : [viewer.id]), viewer.id, viewer.id,
  );
  // Who among the commenters unlocked the look: the screen keeps only their words (each Try's poster unlocked it too).
  const posters = new Map(rows.map((r) => [r.id, r.user_id]));
  const buyers = screenFor ? await unlockedAmong(screenFor, [...new Set(comments.map((c) => c.user_id))]) : null;
  const artistOf = (tryId: string) => (typeof artistId === "string" ? artistId : artistId(tryId));
  /**
   * Kept for people who unlocked the look: by our team, or by the screen when its writer knows what's in the tutorial,
   * the look's artist included (the user, 2026-12-31: "filter the artist comments as well").
   */
  const kept = (c: CommentRow, knows: boolean) =>
    c.team_buyers_only != null ? Number(c.team_buyers_only) === 1 : knows && Number(c.buyers_only) === 1;
  const keptForBuyers = (c: CommentRow) =>
    kept(c, c.user_id === artistOf(c.try_id) || c.user_id === posters.get(c.try_id) || (buyers ? buyers.has(c.user_id) : true));
  return rows.map((r) => {
    const artist = artistOf(r.id);
    const mine = r.user_id === viewer.id;
    // The viewer's own Try is theirs in full; on anyone else's, a viewer who hasn't unlocked the look misses what's kept.
    const screened = !!screenFor && !mine;
    const noteKept = Number(r.note_buyers_only) === 1;
    const own = comments.filter((c) => c.try_id === r.id);
    const shown = screened ? own.filter((c) => c.user_id === viewer.id || !keptForBuyers(c)) : own;
    const more = screened && ((noteKept && !!r.note) || shown.length < own.length);
    return {
      id: r.id,
      more,
      noteHeldBack: mine && noteKept && !!r.note,
      name: r.name,
      authorId: r.user_id,
      photo: mediaUrl(r.photo_file)!,
      note: screened && noteKept ? "" : r.note,
      commentsOff: !!Number(r.comments_off),
      hidden: !!r.hidden_at,
      hearts: Number(r.hearts),
      hearted: Number(r.hearted) > 0,
      mine,
      ago: agoWords(r.created_at),
      comments: shown.map((c) => ({
          id: c.id,
          name: c.name,
          body: c.body,
          byArtist: c.user_id === artist,
          mine: c.user_id === viewer.id,
          hidden: !!c.hidden_at,
          removable: c.user_id === viewer.id || mine || staff,
          reportable: c.user_id !== viewer.id && !staff,
          heldBack: c.user_id === viewer.id && keptForBuyers(c),
          authorId: c.user_id,
          ago: agoWords(c.created_at),
        })),
    };
  });
}

/** Someone's own Tries, newest first, with the look each is of: their portal's "Your Tries". */
export async function myTries(user: Pick<User, "id" | "role">) {
  const rows = await all<TryRow & { look_id: string; look_title: string; expert_id: string; look_open: number }>(
    `SELECT t.id, t.user_id, COALESCE(u.display_name, '') AS name, t.photo_file, t.note, t.comments_off, t.note_buyers_only, t.hidden_at, t.created_at,
            (SELECT COUNT(*) FROM try_hearts h WHERE h.try_id = t.id) AS hearts, 0 AS hearted,
            l.id AS look_id, l.title AS look_title, l.expert_id,
            (l.status = 'published' AND l.deleted_at IS NULL) AS look_open
       FROM tries t JOIN users u ON u.id = t.user_id JOIN looks l ON l.id = t.look_id
      WHERE t.user_id = ? ORDER BY t.created_at DESC LIMIT 60`,
    user.id,
  );
  const artists = new Map(rows.map((r) => [r.id, r.expert_id]));
  const views = await withComments(rows, (id) => artists.get(id)!, user);
  return views.map((v, i) => ({ ...v, lookId: rows[i].look_id, lookTitle: rows[i].look_title, lookOpen: !!rows[i].look_open }));
}

// --- Posting and deleting -------------------------------------------------------------------------------------------

export type TryResult = { ok: true; id: string } | { error: string; status: number };

/** Posts a Try: the photo (as it came from the page, checked and re-saved like every photo), a note and whether comments are off. */
export async function postTry(user: User, lookId: string, photo: File | null, note: string, commentsOff: boolean): Promise<TryResult> {
  const look = await one<{ id: string; expert_id: string }>("SELECT id, expert_id FROM looks WHERE id = ?", lookId);
  if (!look || !(await lookTakesTries(look.id))) return { error: "We couldn’t find that look. Refresh the page and try again.", status: 404 };
  if (!(await canPostTry(user, look))) return { error: "Only learners who unlocked this look can post a Try.", status: 403 };
  const text = note.replace(/\r\n?/g, "\n").trim();
  if ([...text].length > TRY_NOTE_MAX) return { error: `Keep your note to ${TRY_NOTE_MAX} characters.`, status: 400 };
  // No contact details or links, as everywhere on Blurbule (Terms, No self-promotion).
  const promo = selfPromotionError(text, "about");
  if (promo) return { error: promo, status: 400 };
  if (!photo || !photo.size) return { error: "Add a photo of how it turned out first.", status: 400 };
  if ((await myTryCount(user.id, look.id)) >= TRIES_PER_LOOK) return { error: TRIES_FULL_LINE, status: 409 };
  try {
    const saved = await saveUpload(user, "try_photo", photo);
    const id = newId();
    const held = holdsBack(text, await lookTerms(look.id)) ? 1 : 0;
    // Counted again with the post, one change at a time (lib/db.ts tx), so two quick posts can't make a fourth.
    const posted = await tx(async () => {
      if ((await myTryCount(user.id, look.id)) >= TRIES_PER_LOOK) return false;
      await run(
        "INSERT INTO tries (id, look_id, user_id, photo_file, note, comments_off, note_buyers_only) VALUES (?, ?, ?, ?, ?, ?, ?)",
        id, look.id, user.id, saved.id, text, commentsOff ? 1 : 0, held,
      );
      return true;
    });
    if (!posted) {
      await deleteFile(saved.id);
      return { error: TRIES_FULL_LINE, status: 409 };
    }
    await tellArtistOfTry(id);
    return { ok: true, id };
  } catch (err) {
    if (err instanceof UploadError) return { error: err.message, status: 400 };
    throw err;
  }
}

/** Deletes a Try (its poster, or our team): its photo goes from storage, with its comments, hearts, reports and notices. */
export async function deleteTry(user: Pick<User, "id" | "role">, tryId: string) {
  const t = await one<{ user_id: string; photo_file: string }>("SELECT user_id, photo_file FROM tries WHERE id = ?", tryId);
  if (!t || (t.user_id !== user.id && user.role !== "admin")) return false;
  await tx(async () => {
    await run("DELETE FROM tries WHERE id = ?", tryId);
    await deleteFile(t.photo_file);
  });
  return true;
}

/** Every Try of a member's, with its photo: when they delete their learner profile or account (lib/profile-delete.ts). */
export async function removeMembersTries(userId: string) {
  const files = (await all<{ photo_file: string }>("SELECT photo_file FROM tries WHERE user_id = ?", userId)).map((r) => r.photo_file);
  await run("DELETE FROM tries WHERE user_id = ?", userId);
  return files;
}

/** The photos of every Try of a look about to be deleted, for the delete to take with it. */
export async function triesPhotosOf(lookIds: string[]) {
  if (!lookIds.length) return [];
  return (await all<{ photo_file: string }>(`SELECT photo_file FROM tries WHERE look_id IN (${lookIds.map(() => "?").join(", ")})`, ...lookIds)).map((r) => r.photo_file);
}

// --- Hearts and comments --------------------------------------------------------------------------------------------

/** The Try, if `user` can see it now: on a look that takes Tries, not hidden (unless theirs), and nobody blocked. */
async function visibleTry(user: Pick<User, "id" | "role">, tryId: string) {
  const t = await one<{ id: string; user_id: string; look_id: string; expert_id: string; comments_off: number; hidden_at: string | null; title: string }>(
    "SELECT t.id, t.user_id, t.look_id, l.expert_id, t.comments_off, t.hidden_at, l.title FROM tries t JOIN looks l ON l.id = t.look_id WHERE t.id = ?",
    tryId,
  );
  if (!t || !(await lookTakesTries(t.look_id))) return null;
  if (user.role === "admin") return t;
  if (t.hidden_at && t.user_id !== user.id) return null;
  if (await blockedBetween(user.id, t.user_id)) return null;
  return t;
}

/** Hearts a Try, or takes the heart back. Not one's own. */
export async function setHeart(user: Pick<User, "id" | "role">, tryId: string, on: boolean) {
  const t = await visibleTry(user, tryId);
  if (!t || t.user_id === user.id || user.role === "admin") return false;
  if (on) await run("INSERT INTO try_hearts (try_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING", tryId, user.id);
  else await run("DELETE FROM try_hearts WHERE try_id = ? AND user_id = ?", tryId, user.id);
  return true;
}

/**
 * A comment on a Try. With comments off, only the look's artist can still reply (and the poster, answering them). Not
 * between members who've blocked each other, nor while suspended.
 */
export async function addComment(user: Pick<User, "id" | "role">, tryId: string, body: string): Promise<{ ok: true } | { error: string }> {
  const t = await visibleTry(user, tryId);
  if (!t || t.hidden_at) return { error: "That Try isn’t here any more. Refresh the page." };
  if (user.role === "admin") return { error: "Team accounts can’t comment." };
  if (await suspended(user.id)) return { error: "Your account is suspended, so you can’t comment for now." };
  const artist = user.id === t.expert_id;
  if (Number(t.comments_off) && !artist && user.id !== t.user_id) return { error: "Comments are off on this Try." };
  const text = body.replace(/\r\n?/g, "\n").trim();
  if (!text) return { error: "Write something first." };
  if ([...text].length > TRY_COMMENT_MAX) return { error: `Keep it to ${TRY_COMMENT_MAX} characters.` };
  const promo = selfPromotionError(text, "about");
  if (promo) return { error: promo };
  const key = `try-comment:${user.id}`;
  if ((await recentAttempts(key, 10)) >= 20) return { error: "You’re commenting fast. Take a breather and try again in a few minutes." };
  // Every comment is read by the screen: who wrote it decides, when it's shown, whether that counts (withComments).
  const held = holdsBack(text, await lookTerms(t.look_id)) ? 1 : 0;
  await run("INSERT INTO try_comments (id, try_id, user_id, body, buyers_only) VALUES (?, ?, ?, ?, ?)", newId(), tryId, user.id, text, held);
  await noteAttempt(key);
  if (user.id !== t.user_id) await tellPoster(t, artist ? "reply" : "comment", user.id);
  return { ok: true };
}

/** Removes a comment: its author's, the poster's on their own Try, or our team. */
export async function removeComment(user: Pick<User, "id" | "role">, commentId: string) {
  const c = await one<{ user_id: string; poster: string }>(
    "SELECT c.user_id, t.user_id AS poster FROM try_comments c JOIN tries t ON t.id = c.try_id WHERE c.id = ?",
    commentId,
  );
  if (!c || (c.user_id !== user.id && c.poster !== user.id && user.role !== "admin")) return false;
  await run("DELETE FROM try_comments WHERE id = ?", commentId);
  return true;
}

/** Turns comments on or off on one's own Try. */
export async function setCommentsOff(user: Pick<User, "id">, tryId: string, off: boolean) {
  return (await run("UPDATE tries SET comments_off = ? WHERE id = ? AND user_id = ?", off ? 1 : 0, tryId, user.id)).changes > 0;
}

// --- Notices --------------------------------------------------------------------------------------------------------

async function notice(userId: string, kind: "try_artist" | "try_learner", t: { id: string; look_id: string }, title: string, body: string) {
  const path = `/looks/${t.look_id}?try=${t.id}#try-${t.id}`;
  await run(
    "INSERT INTO notifications (id, user_id, kind, look_id, try_id, title, body, path) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    newId(), userId, kind, t.look_id, t.id, title, body, path,
  );
  await sendPush(userId, { title, body, url: path });
}

/** Tells the look's artist a learner posted a Try of it. */
async function tellArtistOfTry(tryId: string) {
  const t = await one<{ id: string; look_id: string; expert_id: string; title: string; name: string }>(
    "SELECT t.id, t.look_id, l.expert_id, l.title, u.display_name AS name FROM tries t JOIN looks l ON l.id = t.look_id JOIN users u ON u.id = t.user_id WHERE t.id = ?",
    tryId,
  );
  if (!t) return;
  await notice(t.expert_id, "try_artist", t, `${t.name} tried “${t.title}”`, "See how it turned out, and leave them a tip.");
}

/** Tells a Try's poster the artist replied, or a member commented. */
async function tellPoster(t: { id: string; look_id: string; user_id: string; title: string }, what: "reply" | "comment", fromId: string) {
  const from = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", fromId))?.name ?? "Someone";
  const words =
    what === "reply"
      ? { title: `${from} replied to your Try`, body: `On “${t.title}”. Come see what they said.` }
      : { title: `${from} commented on your Try`, body: `On “${t.title}”.` };
  await notice(t.user_id, "try_learner", t, words.title, words.body);
}

// --- Reports and blocks ---------------------------------------------------------------------------------------------

/** A member reports a Try, or a comment on one, to our team. One open report of the same thing each. */
export async function reportTry(
  user: Pick<User, "id" | "role">,
  target: { tryId: string; commentId?: string | null },
  reason: TryReportReason,
  details: string,
): Promise<{ ok: true } | { error: string }> {
  const t = await visibleTry(user, target.tryId);
  if (!t) return { error: "That Try isn’t here any more." };
  const comment = target.commentId
    ? await one<{ user_id: string }>("SELECT user_id FROM try_comments WHERE id = ? AND try_id = ?", target.commentId, target.tryId)
    : null;
  if (target.commentId && !comment) return { error: "That comment isn’t here any more." };
  if ((comment ? comment.user_id : t.user_id) === user.id) return { error: "That’s yours, so you can’t report it." };
  const text = details.replace(/\r\n?/g, "\n").trim();
  if ([...text].length > TRY_REPORT_DETAILS_MAX) return { error: `Keep it to ${TRY_REPORT_DETAILS_MAX} characters.` };
  if (reason === "other" && !text) return { error: "Tell us a little about what’s wrong." };
  const already = await one(
    "SELECT 1 FROM try_reports WHERE reporter_id = ? AND try_id = ? AND comment_id IS NOT DISTINCT FROM ? AND status = 'open'",
    user.id, target.tryId, target.commentId ?? null,
  );
  if (already) return { ok: true };
  const key = `try-report:${user.id}`;
  if ((await recentAttempts(key, 24 * 60)) >= 30) return { error: "You’ve sent a lot of reports today. Write to us on the Contact us page instead." };
  await run(
    "INSERT INTO try_reports (id, reporter_id, try_id, comment_id, reason, details) VALUES (?, ?, ?, ?, ?, ?)",
    newId(), user.id, target.tryId, target.commentId ?? null, reason, text,
  );
  await noteAttempt(key);
  return { ok: true };
}

/** Blocks a member, or unblocks them. Not oneself. */
export async function setBlock(user: Pick<User, "id">, otherId: string, on: boolean) {
  if (otherId === user.id || !(await one("SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL", otherId))) return false;
  if (on) await run("INSERT INTO member_blocks (blocker_id, blocked_id) VALUES (?, ?) ON CONFLICT DO NOTHING", user.id, otherId);
  else await run("DELETE FROM member_blocks WHERE blocker_id = ? AND blocked_id = ?", user.id, otherId);
  return true;
}

/** The members someone has blocked, for their Account page. */
export async function blockedMembers(userId: string) {
  return await all<{ id: string; name: string; at: string }>(
    `SELECT u.id, COALESCE(u.display_name, '') AS name, b.created_at AS at FROM member_blocks b JOIN users u ON u.id = b.blocked_id
      WHERE b.blocker_id = ? AND u.deleted_at IS NULL ORDER BY b.created_at DESC`,
    userId,
  );
}

// --- Our team (Admin › Reports) -------------------------------------------------------------------------------------

export type TryReportItem = {
  id: string;
  status: "open" | "hidden" | "kept" | "restored";
  reason: string;
  details: string;
  createdAt: string;
  handledAt: string | null;
  reporter: string;
  reporterId: string | null;
  kind: "try" | "comment";
  tryId: string;
  lookId: string;
  lookTitle: string;
  author: string;
  authorId: string;
  photo: string | null;
  note: string;
  comment: string | null;
  /** The Try or comment is hidden now. */
  hiddenNow: boolean;
  /** A comment's buyers-only state: who decides (our team, or the screen) and what. */
  buyersOnly: { on: boolean; byTeam: boolean } | null;
  commentId: string | null;
};

/** Reports of Tries and comments, the newest first: waiting, decided, or all. */
export async function tryReportItems(show: "open" | "decided" | "all", limit = 60): Promise<TryReportItem[]> {
  const where = show === "open" ? "r.status = 'open'" : show === "decided" ? "r.status <> 'open'" : "TRUE";
  const rows = await all<{
    id: string; status: TryReportItem["status"]; reason: TryReportReason; details: string; created_at: string; handled_at: string | null;
    reporter: string | null; reporter_id: string | null; reporter_gone: number | boolean; comment_id: string | null; try_id: string; look_id: string; look_title: string;
    author: string; author_id: string; photo_file: string; note: string; comment: string | null; t_hidden: string | null; c_hidden: string | null;
    buyers_only: number | string | null; team_buyers_only: number | string | null;
  }>(
    `SELECT r.id, r.status, r.reason, r.details, r.created_at, r.handled_at, rp.display_name AS reporter, r.reporter_id,
            (rp.id IS NULL OR rp.deleted_at IS NOT NULL) AS reporter_gone, r.comment_id, t.id AS try_id, l.id AS look_id, l.title AS look_title,
            COALESCE(au.display_name, '') AS author, au.id AS author_id, t.photo_file, t.note, c.body AS comment, t.hidden_at AS t_hidden, c.hidden_at AS c_hidden,
            c.buyers_only, c.team_buyers_only
       FROM try_reports r
       JOIN tries t ON t.id = r.try_id
       JOIN looks l ON l.id = t.look_id
       LEFT JOIN try_comments c ON c.id = r.comment_id
       JOIN users au ON au.id = COALESCE(c.user_id, t.user_id)
       LEFT JOIN users rp ON rp.id = r.reporter_id
      WHERE ${where}
      ORDER BY r.created_at DESC LIMIT ${Math.max(1, Math.floor(limit))}`,
  );
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    reason: TRY_REPORT_REASONS[r.reason] ?? r.reason,
    details: r.details,
    createdAt: r.created_at,
    handledAt: r.handled_at,
    reporter: r.reporter_gone ? "Deleted account" : (r.reporter ?? ""),
    reporterId: r.reporter_gone ? null : r.reporter_id,
    kind: r.comment_id ? "comment" : "try",
    tryId: r.try_id,
    lookId: r.look_id,
    lookTitle: r.look_title,
    author: r.author,
    authorId: r.author_id,
    photo: mediaUrl(r.photo_file),
    note: r.note,
    comment: r.comment,
    hiddenNow: !!(r.comment_id ? r.c_hidden : r.t_hidden),
    commentId: r.comment_id,
    buyersOnly:
      r.comment_id && r.comment != null
        ? r.team_buyers_only != null
          ? { on: Number(r.team_buyers_only) === 1, byTeam: true }
          : { on: Number(r.buyers_only) === 1, byTeam: false }
        : null,
  }));
}

export async function tryReportCounts() {
  const r = (await one<{ open: number | string; decided: number | string }>(
    "SELECT (SELECT COUNT(*) FROM try_reports WHERE status = 'open') AS open, (SELECT COUNT(*) FROM try_reports WHERE status <> 'open') AS decided",
  ))!;
  return { open: Number(r.open), decided: Number(r.decided) };
}

/**
 * Our team's decision on a report: hide the Try or comment, leave it up, or put back one they hid. Every open report of
 * the same thing is decided with it. Hiding tells its author, on their Notifications page.
 */
export async function decideTryReport(adminId: string, reportId: string, decision: "hide" | "keep" | "restore") {
  const r = await one<{ try_id: string; comment_id: string | null; status: string }>("SELECT try_id, comment_id, status FROM try_reports WHERE id = ?", reportId);
  if (!r) return null;
  if ((decision === "restore") !== (r.status === "hidden")) return null;
  const now = nowIso();
  const same = "try_id = ? AND comment_id IS NOT DISTINCT FROM ?";
  const target = r.comment_id ? { table: "try_comments", id: r.comment_id } : { table: "tries", id: r.try_id };
  await tx(async () => {
    if (decision === "hide") {
      await run(`UPDATE ${target.table} SET hidden_at = ?, hidden_by = ? WHERE id = ? AND hidden_at IS NULL`, now, adminId, target.id);
      await run(`UPDATE try_reports SET status = 'hidden', handled_at = ?, handled_by = ? WHERE ${same} AND status = 'open'`, now, adminId, r.try_id, r.comment_id);
    } else if (decision === "keep") {
      await run(`UPDATE try_reports SET status = 'kept', handled_at = ?, handled_by = ? WHERE ${same} AND status = 'open'`, now, adminId, r.try_id, r.comment_id);
    } else {
      await run(`UPDATE ${target.table} SET hidden_at = NULL, hidden_by = NULL WHERE id = ?`, target.id);
      await run(`UPDATE try_reports SET status = 'restored', handled_at = ?, handled_by = ? WHERE ${same} AND status = 'hidden'`, now, adminId, r.try_id, r.comment_id);
    }
  });
  if (decision !== "keep") {
    const t = await one<{ id: string; look_id: string; user_id: string; title: string; expert_id: string }>(
      "SELECT t.id, t.look_id, t.user_id, l.title, l.expert_id FROM tries t JOIN looks l ON l.id = t.look_id WHERE t.id = ?",
      r.try_id,
    );
    const author = r.comment_id ? (await one<{ user_id: string }>("SELECT user_id FROM try_comments WHERE id = ?", r.comment_id))?.user_id : t?.user_id;
    if (t && author) {
      const what = r.comment_id ? "Your comment" : "Your Try";
      // The artist's own reply is told in their artist portal; anyone else's in their learner portal.
      await notice(
        author,
        author === t.expert_id ? "try_artist" : "try_learner",
        t,
        decision === "hide" ? `${what} on “${t.title}” was hidden` : `${what} on “${t.title}” is back`,
        decision === "hide"
          ? "Our team hid it after a report: it didn’t follow our community rules. Only you can see it now. Write to us if you think it’s a mistake."
          : "Our team looked again and put it back. Sorry about that.",
      );
    }
  }
  return { tryId: r.try_id, commentId: r.comment_id };
}

/**
 * Our team keeps a comment for people who unlocked the look, or shows it to every member (Admin › Reports): their call
 * stands over the screen's. Open reports of it are closed as left up, since the comment stays.
 */
export async function setCommentBuyersOnly(adminId: string, commentId: string, on: boolean) {
  const c = await one<{ try_id: string }>("SELECT try_id FROM try_comments WHERE id = ?", commentId);
  if (!c) return null;
  const now = nowIso();
  await tx(async () => {
    await run("UPDATE try_comments SET team_buyers_only = ? WHERE id = ?", on ? 1 : 0, commentId);
    await run("UPDATE try_reports SET status = 'kept', handled_at = ?, handled_by = ? WHERE comment_id = ? AND status = 'open'", now, adminId, commentId);
  });
  return c;
}
