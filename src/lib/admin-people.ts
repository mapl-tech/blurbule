import "server-only";
import { all, nowIso, one } from "./db";
import type { Booking } from "./bookings";
import { LIVE_LOOK } from "./queries";
import { lookRemovableSql, lookTakenSql } from "./studio";
import { formatInZone } from "./zones";

/*
 * Our team's People page (the user, 2026-12-12): learners and artists, each with when they signed up, their last visit,
 * when they deleted their account, and for each side what they bought or put up, sold and booked. One list per side and
 * a file per person. Everyone but staff; deleted accounts too, so their history can still be looked up.
 */

export type PeopleSide = "learner" | "artist";

/** Ever a learner: one now, deleted the learner side, or a deleted account that only learned. */
const EVER_LEARNER = `(u.learner_since IS NOT NULL OR u.learner_left_at IS NOT NULL
  OR (u.password_hash = 'deleted' AND u.display_name = 'Former learner')
  OR EXISTS (SELECT 1 FROM payments p WHERE p.user_id = u.id AND p.kind IN ('video','live')))`;
/** Ever an artist: one now, or has an artist profile row (it stays, emptied, after deleting). */
const EVER_ARTIST = `(u.artist_since IS NOT NULL OR EXISTS (SELECT 1 FROM expert_profiles e WHERE e.user_id = u.id))`;

/*
 * A sale, at the artist's price (the user, 2026-12-13: the artists list shows "how many tutorials and live sessions up
 * and how much either has been sold for"). A tutorial: charged and not refunded in full. A live session: charged, and
 * booked, held or missed by the learner; one that was cancelled, that its artist missed or that neither joined isn't a
 * sale, whatever part of it was refunded. 'authorized' is a card still held for the artist to confirm and 'released' a
 * hold let go with nothing charged (payments.releasePayment): neither is ever a sale.
 */
export const LIVE_SOLD_STATUSES: readonly string[] = ["confirmed", "completed", "no_show_user"];
/** A list of statuses for SQL's IN (...): fixed words of ours, never anything typed in. */
const inList = (statuses: readonly string[]) => statuses.map((s) => `'${s}'`).join(",");
const SOLD_VIDEO = "p.kind = 'video' AND p.status = 'paid'";
const SOLD_LIVE = `p.kind = 'live' AND p.status = 'paid'
  AND EXISTS (SELECT 1 FROM bookings sb WHERE sb.id = p.ref_id AND sb.status IN (${inList(LIVE_SOLD_STATUSES)}))`;
/*
 * A learner's live sessions (the user, 2026-12-13: "include Live sessions booked and held in separate columns"). Booked:
 * their artist confirmed it and the card was charged, whatever happened after (cancelled, missed, neither joined). A
 * request still waiting for the artist, declined, withdrawn or never paid for isn't. Held: it went ahead, with both
 * there or recorded for a learner who wasn't ('no_show_user').
 */
export const LIVE_BOOKED_STATUSES: readonly string[] = [
  "confirmed", "completed", "no_show_user", "no_show_expert", "no_show_both",
  "cancelled_by_user", "cancelled_by_user_late", "cancelled_by_expert", "cancelled_by_expert_late",
];
export const LIVE_HELD_STATUSES: readonly string[] = ["completed", "no_show_user"];
/** Now, in the same form as the times stored (nowIso): they compare as text. */
const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const SOLD = `((${SOLD_VIDEO}) OR (${SOLD_LIVE}))`;
/** The same rule, for a sale already loaded (Sale below). */
export const isSale = (s: { kind: string; status: string; booking_status: string | null }) =>
  s.status === "paid" && (s.kind === "video" || (s.kind === "live" && LIVE_SOLD_STATUSES.includes(s.booking_status ?? "")));
/** What learners were charged (refunds are taken off apart): never a card hold, still held or let go. */
const CHARGED = "p.kind IN ('video','live') AND p.status IN ('paid','refunded')";
/**
 * A draft its artist is still working on: not a look our team hid, held or took down, one left when they left, one they
 * deleted that learners keep, or one hidden until their look spots are paid for (lib/look-spots.ts).
 */
const DRAFT = `l.status = 'draft' AND l.left_at IS NULL AND l.removed_at IS NULL AND l.hidden_at IS NULL AND l.held_at IS NULL
  AND l.deleted_at IS NULL AND l.unpaid_at IS NULL`;

/** Where a look stands, in words, for our team's pages: on sale, or why it isn't. */
export function lookStatusWords(
  l: {
    status: string; published_at: string | null; left_at: string | null; removed_at: string | null; held_at: string | null; hidden_at: string | null;
    deleted_at: string | null; unpaid_at: string | null;
  },
  tz: string,
) {
  const day = (iso: string | null) => (iso ? ` ${formatInZone(iso, tz, { month: "short", day: "numeric", year: "numeric" })}` : "");
  if (l.left_at) return "Off sale: artist left (buyers keep it)";
  if (l.deleted_at) return `Deleted by the artist${day(l.deleted_at)} (buyers keep it)`;
  if (l.removed_at) return "Taken down by our team";
  if (l.held_at) return "Off sale until fixed";
  if (l.hidden_at) return `Hidden by our team${day(l.hidden_at)}`;
  if (l.unpaid_at) return `Hidden: look spots unpaid${day(l.unpaid_at)}`;
  if (l.status === "published") return `Published${day(l.published_at)}`;
  return l.published_at ? "Off sale: the artist unpublished it" : "Draft";
}

const DAY = 86_400_000;

/**
 * Each side's filters, the first one the list opens on: the accounts still on that side (the user, 2026-12-19: most rows
 * were deleted accounts), the deleted ones a click away under Deleted or Everyone.
 */
export const PEOPLE_FILTERS: Record<PeopleSide, { key: string; label: string; sql: string }[]> = {
  learner: [
    { key: "current", label: "Current", sql: "u.learner_since IS NOT NULL" },
    { key: "all", label: "Everyone", sql: "TRUE" },
    { key: "active", label: "Visited in 30 days", sql: "u.last_seen_at >= ?2" },
    { key: "bought", label: "Bought something", sql: `EXISTS (SELECT 1 FROM payments p WHERE p.user_id = u.id AND ${SOLD})` },
    { key: "unconfirmed", label: "Email not confirmed", sql: "u.email_verified_at IS NULL AND u.password_hash != 'deleted'" },
    { key: "deleted", label: "Deleted", sql: "u.learner_since IS NULL" },
  ],
  artist: [
    { key: "current", label: "Current", sql: "u.artist_since IS NOT NULL" },
    { key: "all", label: "Everyone", sql: "TRUE" },
    { key: "teaching", label: "Teaching", sql: "u.artist_since IS NOT NULL AND EXISTS (SELECT 1 FROM looks l WHERE l.expert_id = u.id AND l.status = 'published')" },
    { key: "selling", label: "Has sold", sql: `EXISTS (SELECT 1 FROM payments p WHERE p.expert_id = u.id AND ${SOLD})` },
    { key: "nothing", label: "Nothing up yet", sql: "u.artist_since IS NOT NULL AND NOT EXISTS (SELECT 1 FROM looks l WHERE l.expert_id = u.id AND l.status = 'published')" },
    { key: "hidden", label: "Hidden", sql: "u.artist_since IS NOT NULL AND EXISTS (SELECT 1 FROM expert_profiles e WHERE e.user_id = u.id AND e.hidden_at IS NOT NULL AND e.left_at IS NULL)" },
    { key: "deleted", label: "Deleted", sql: "u.artist_since IS NULL" },
  ],
};

export type LearnerRow = {
  id: string; name: string; email: string; deleted: number; joined: string; last_seen_at: string | null; email_verified_at: string | null;
  left_at: string | null; on_side: number; face: number; bought: number; spent: number;
  /** Live sessions booked (LIVE_BOOKED_STATUSES), and of those the ones still to come; held, and of those the ones recorded for them. */
  live_booked: number; live_coming: number; live_held: number; live_recorded: number;
};
export type ArtistRow = {
  id: string; name: string; email: string; deleted: number; joined: string; last_seen_at: string | null; email_verified_at: string | null;
  left_at: string | null; on_side: number; live_enabled: number; hidden_at: string | null;
  /** Hidden from learners: our team's note when it was after a report; 1 when it was for missing a session. */
  hidden_note: string | null; hidden_missed: number;
  /** Looks on sale as video tutorials, and drafts that will be (DRAFT: not ones our team hid, held or took down). */
  tutorials_up: number; tutorial_drafts: number;
  /** Looks on sale live, each with its own length and price: none while their live sessions are turned off. */
  live_up: number; live_drafts: number;
  /** Each kind's sales (SOLD_VIDEO, SOLD_LIVE) and what they came to at the artist's prices. */
  tutorial_sales: number; tutorial_cents: number; live_sales: number; live_cents: number;
  /** The card saved for anything they owe, and the account their pay goes to (with a problem Wise or the bank reported). */
  card_brand: string | null; card_last4: string | null; payout_method: string | null; payout_last4: string | null; payout_problem: number;
  /** The payout account's currency: 'USD', or a bank account's in another currency (method 'local'). */
  payout_currency: string | null;
};

const searchSql = "(?3 = '' OR u.name LIKE '%' || ?3 || '%' OR u.email LIKE '%' || ?3 || '%' OR u.id LIKE ?3 || '%')";

/** The rows of one side's list, newest sign-up first, with a filter and a search on name, email or id. */
export async function peopleList(side: PeopleSide, filter: string, q: string) {
  const f = PEOPLE_FILTERS[side].find((x) => x.key === filter) ?? PEOPLE_FILTERS[side][0];
  const since = new Date(Date.now() - 30 * DAY).toISOString();
  // Every query is given ?1 (the side), ?2 (30 days ago) and ?3 (the search); one it doesn't name is left out (lib/sql-dialect.ts).
  if (side === "learner") {
    return await all<LearnerRow>(
      `SELECT u.id, u.name, u.email, u.password_hash = 'deleted' AS deleted, COALESCE(u.learner_since, u.created_at) AS joined,
              u.last_seen_at, u.email_verified_at, COALESCE(u.learner_left_at, u.deleted_at) AS left_at, u.learner_since IS NOT NULL AS on_side,
              EXISTS (SELECT 1 FROM face_profiles f WHERE f.user_id = u.id AND f.side = 'learner') AS face,
              (SELECT COUNT(*) FROM payments p WHERE p.user_id = u.id AND ${SOLD_VIDEO}) AS bought,
              (SELECT COUNT(*) FROM bookings b WHERE b.user_id = u.id AND b.status IN (${inList(LIVE_BOOKED_STATUSES)})) AS live_booked,
              (SELECT COUNT(*) FROM bookings b WHERE b.user_id = u.id AND b.status = 'confirmed' AND b.ends_at > ${NOW_SQL}) AS live_coming,
              (SELECT COUNT(*) FROM bookings b WHERE b.user_id = u.id AND b.status IN (${inList(LIVE_HELD_STATUSES)})) AS live_held,
              (SELECT COUNT(*) FROM bookings b WHERE b.user_id = u.id AND b.status = 'no_show_user') AS live_recorded,
              (SELECT COALESCE(SUM(p.total_cents - COALESCE(p.refunded_cents, 0)), 0) FROM payments p WHERE p.user_id = u.id AND ${CHARGED}) AS spent
         FROM users u
        WHERE u.role != 'admin' AND ${EVER_LEARNER} AND (${f.sql}) AND ${searchSql}
        ORDER BY joined DESC`,
      side, since, q,
    );
  }
  return await all<ArtistRow>(
    `SELECT u.id, u.name, u.email, u.password_hash = 'deleted' AS deleted, COALESCE(u.artist_since, u.created_at) AS joined,
            u.last_seen_at, u.email_verified_at, COALESCE(u.artist_left_at, e.left_at, u.deleted_at) AS left_at, u.artist_since IS NOT NULL AS on_side,
            COALESCE(e.live_enabled, 0) AS live_enabled, e.hidden_at, e.hidden_note, e.hidden_booking_id IS NOT NULL AS hidden_missed,
            (SELECT COUNT(*) FROM looks l WHERE l.expert_id = u.id AND l.status = 'published' AND l.sell_tutorial = 1) AS tutorials_up,
            (SELECT COUNT(*) FROM looks l WHERE l.expert_id = u.id AND l.sell_tutorial = 1 AND ${DRAFT}) AS tutorial_drafts,
            CASE WHEN e.live_enabled = 1 THEN (SELECT COUNT(*) FROM looks l WHERE l.expert_id = u.id AND ${LIVE_LOOK}) ELSE 0 END AS live_up,
            (SELECT COUNT(*) FROM looks l WHERE l.expert_id = u.id AND l.sell_live = 1 AND ${DRAFT}) AS live_drafts,
            e.card_brand, e.card_last4, a.method AS payout_method, a.account_last4 AS payout_last4, a.currency AS payout_currency,
            (a.returned_at IS NOT NULL OR a.refused_at IS NOT NULL) AS payout_problem,
            (SELECT COUNT(*) FROM payments p WHERE p.expert_id = u.id AND ${SOLD_VIDEO}) AS tutorial_sales,
            (SELECT COALESCE(SUM(p.price_cents), 0) FROM payments p WHERE p.expert_id = u.id AND ${SOLD_VIDEO}) AS tutorial_cents,
            (SELECT COUNT(*) FROM payments p WHERE p.expert_id = u.id AND ${SOLD_LIVE}) AS live_sales,
            (SELECT COALESCE(SUM(p.price_cents), 0) FROM payments p WHERE p.expert_id = u.id AND ${SOLD_LIVE}) AS live_cents
       FROM users u LEFT JOIN expert_profiles e ON e.user_id = u.id LEFT JOIN payout_accounts a ON a.expert_id = u.id
      WHERE u.role != 'admin' AND ${EVER_ARTIST} AND (${f.sql}) AND ${searchSql}
      ORDER BY joined DESC`,
    side, since, q,
  );
}

/** The figures above each list. */
export async function peopleStats(side: PeopleSide) {
  const since = new Date(Date.now() - 30 * DAY).toISOString();
  if (side === "learner") {
    return (await one<{ total: number; fresh: number; active: number; buyers: number; spent: number; deleted: number }>(
      `SELECT COUNT(CASE WHEN u.learner_since IS NOT NULL THEN 1 END) AS total,
              COUNT(CASE WHEN u.learner_since >= ?1 THEN 1 END) AS fresh,
              COUNT(CASE WHEN u.learner_since IS NOT NULL AND u.last_seen_at >= ?1 THEN 1 END) AS active,
              COUNT(CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p.user_id = u.id AND ${SOLD}) THEN 1 END) AS buyers,
              (SELECT COALESCE(SUM(p.total_cents - COALESCE(p.refunded_cents, 0)), 0) FROM payments p WHERE ${CHARGED}) AS spent,
              COUNT(CASE WHEN u.learner_since IS NULL THEN 1 END) AS deleted
         FROM users u WHERE u.role != 'admin' AND ${EVER_LEARNER}`,
      since,
    ))!;
  }
  return (await one<{ total: number; fresh: number; teaching: number; sellers: number; tutorial_cents: number; live_cents: number; deleted: number }>(
    `SELECT COUNT(CASE WHEN u.artist_since IS NOT NULL THEN 1 END) AS total,
            COUNT(CASE WHEN u.artist_since >= ?1 THEN 1 END) AS fresh,
            COUNT(CASE WHEN u.artist_since IS NOT NULL AND EXISTS (SELECT 1 FROM looks l WHERE l.expert_id = u.id AND l.status = 'published') THEN 1 END) AS teaching,
            COUNT(CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p.expert_id = u.id AND ${SOLD}) THEN 1 END) AS sellers,
            (SELECT COALESCE(SUM(p.price_cents), 0) FROM payments p WHERE ${SOLD_VIDEO}) AS tutorial_cents,
            (SELECT COALESCE(SUM(p.price_cents), 0) FROM payments p WHERE ${SOLD_LIVE}) AS live_cents,
            COUNT(CASE WHEN u.artist_since IS NULL THEN 1 END) AS deleted
       FROM users u WHERE u.role != 'admin' AND ${EVER_ARTIST}`,
    since,
  ))!;
}

/**
 * "How did you hear about us?" (the user, 2026-12-30), counted by answer over the accounts on this side now (a deleted
 * account's answer goes with it), most first. Skipped counts as "Didn't say".
 */
export async function heardAboutCounts(side: PeopleSide) {
  return await all<{ heard_about: string | null; n: number }>(
    `SELECT u.heard_about, COUNT(*) AS n FROM users u WHERE u.role != 'admin' AND ${side === "learner" ? "u.learner_since" : "u.artist_since"} IS NOT NULL
      GROUP BY u.heard_about ORDER BY n DESC, u.heard_about`,
  );
}

/** How many each filter pill holds. */
export async function filterCounts(side: PeopleSide) {
  return Object.fromEntries(await Promise.all(PEOPLE_FILTERS[side].map(async (f) => [f.key, (await peopleList(side, f.key, "")).length] as const)));
}

// --- One person's file -----------------------------------------------------------------------------------------------

export type Person = {
  id: string; name: string; email: string; role: string; timezone: string; created_at: string; email_verified_at: string | null;
  last_seen_at: string | null; terms_accepted_at: string | null; learner_since: string | null; artist_since: string | null;
  learner_left_at: string | null; artist_left_at: string | null; deleted_at: string | null; deleted: number; has_password: number;
  google: number; ever_learner: number; ever_artist: number; suspended_at: string | null; suspended_note: string | null;
  /** "How did you hear about us?" at sign-up (lib/heard-about.ts), and what they typed under Other. */
  heard_about: string | null; heard_about_other: string | null;
};

export async function person(id: string) {
  return await one<Person>(
    `SELECT u.id, u.name, u.email, u.role, u.timezone, u.created_at, u.email_verified_at, u.last_seen_at, u.terms_accepted_at,
            u.learner_since, u.artist_since, u.learner_left_at, COALESCE(u.artist_left_at, (SELECT e.left_at FROM expert_profiles e WHERE e.user_id = u.id)) AS artist_left_at,
            u.deleted_at, u.suspended_at, u.suspended_note, u.heard_about, u.heard_about_other, u.password_hash = 'deleted' AS deleted, u.password_hash NOT IN ('deleted','none') AS has_password,
            EXISTS (SELECT 1 FROM sign_in_links s WHERE s.user_id = u.id) AS google,
            ${EVER_LEARNER} AS ever_learner, ${EVER_ARTIST} AS ever_artist
       FROM users u WHERE u.id = ? AND u.role != 'admin'`,
    id,
  );
}

export type Sale = {
  id: string; kind: "video" | "live"; ref_id: string; user_id: string; expert_id: string; buyer: string; seller: string;
  buyer_deleted: number; seller_deleted: number; price_cents: number; total_cents: number; expert_net_cents: number;
  refunded_cents: number | null; status: string; created_at: string; paid_at: string | null; title: string | null;
  starts_at: string | null; booking_status: Booking["status"] | null;
  /** For the checklists (lib/admin-checklists.ts): the look's video now and when it went up, and the session's end. */
  video_file: string | null; published_at: string | null; video_at: string | null; ends_at: string | null;
};

const SALE_SQL = `SELECT p.id, p.kind, p.ref_id, p.user_id, p.expert_id, bu.name AS buyer, se.name AS seller,
         bu.password_hash = 'deleted' AS buyer_deleted, se.password_hash = 'deleted' AS seller_deleted,
         p.price_cents, p.total_cents, p.expert_net_cents, p.refunded_cents, p.status, p.created_at, p.paid_at,
         l.title, b.starts_at, b.status AS booking_status,
         l.video_file, l.published_at, (SELECT f.created_at FROM files f WHERE f.id = l.video_file) AS video_at, b.ends_at
    FROM payments p JOIN users bu ON bu.id = p.user_id JOIN users se ON se.id = p.expert_id
    LEFT JOIN looks l ON p.kind = 'video' AND l.id = p.ref_id
    LEFT JOIN bookings b ON p.kind = 'live' AND b.id = p.ref_id
   WHERE p.kind IN ('video','live') AND p.status IN ('authorized','paid','released','refunded')`;

export type SessionRow = {
  id: string; starts_at: string; ends_at: string; minutes: number; status: Booking["status"]; created_at: string; requested_at: string | null;
  move_asked_at: string | null; free_times_at: string | null; expert_joined_at: string | null; learner_away_at: string | null; other_id: string; other: string; other_deleted: number; payment_id: string | null;
  total_cents: number | null; price_cents: number | null; refunded_cents: number | null; payment_status: string | null; paid_at: string | null;
};

const sessionSql = (who: "user_id" | "expert_id") => {
  const other = who === "user_id" ? "expert_id" : "user_id";
  return `SELECT b.id, b.starts_at, b.ends_at, b.minutes, b.status, b.created_at, b.requested_at, b.move_asked_at, b.free_times_at, b.expert_joined_at, b.learner_away_at,
                 o.id AS other_id, o.name AS other, o.password_hash = 'deleted' AS other_deleted, b.payment_id,
                 p.total_cents, p.price_cents, p.refunded_cents, p.status AS payment_status, p.paid_at
            FROM bookings b JOIN users o ON o.id = b.${other} LEFT JOIN payments p ON p.id = b.payment_id
           WHERE b.${who} = ? AND b.status NOT IN ('pending_payment','expired')
           ORDER BY b.starts_at DESC`;
};

/** Everything about their learner side. */
export async function learnerSide(id: string) {
  const face = await facePhotos(id, "learner");
  const purchases = await all<Sale>(`${SALE_SQL} AND p.user_id = ? AND p.kind = 'video' ORDER BY p.created_at DESC`, id);
  const sessions = await all<SessionRow>(sessionSql("user_id"), id);
  const picks = await all<{ expert_id: string; name: string; choice: "saved" | "passed"; created_at: string }>(
    "SELECT a.expert_id, u.display_name AS name, a.choice, a.created_at FROM artist_picks a JOIN users u ON u.id = a.expert_id WHERE a.user_id = ? ORDER BY a.created_at DESC",
    id,
  );
  const reports = await all<{ id: string; payment_id: string; reason: string; status: string; created_at: string; kind: "video" | "live" }>(
    `SELECT r.id, r.payment_id, r.reason, r.status, r.created_at, p.kind FROM problem_reports r JOIN payments p ON p.id = r.payment_id
      WHERE r.user_id = ? ORDER BY r.created_at DESC`,
    id,
  );
  const owes = (await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM learner_charges WHERE user_id = ? AND paid_at IS NULL", id))!.c;
  const money = (await one<{ spent: number; refunded: number }>(
    `SELECT COALESCE(SUM(p.total_cents), 0) AS spent, COALESCE(SUM(COALESCE(p.refunded_cents, 0)), 0) AS refunded
       FROM payments p WHERE p.user_id = ? AND ${CHARGED}`,
    id,
  ))!;
  const recordings = await recordingsFor(id, "user_id");
  return { face, purchases, sessions, picks, reports, owes, money, recordings };
}

export type ArtistLook = {
  id: string; title: string; status: "draft" | "published"; created_at: string; published_at: string | null; price_cents: number;
  video_file: string | null; video_seconds: number | null; video_uploaded_at: string | null; video_path: string | null; review_status: string; review_note: string | null;
  removed_at: string | null; removed_note: string | null; held_at: string | null; hidden_at: string | null; hidden_note: string | null;
  left_at: string | null; kind: string; sold: number; sold_cents: number;
  /** Someone can still watch it, or a sale has money to give back: it can be removed for everyone (lib/legal-removal.ts). */
  removable: number;
  /** Deleted by its artist after learners bought or booked it, who keep it; hidden until their look spots are paid for (lib/look-spots.ts). */
  deleted_at: string | null; unpaid_at: string | null;
  /** Bought or booked (lib/studio lookTakenSql): kept for those learners, even if its artist deletes it. */
  taken: number;
  photo_before: string | null; photo_front: string | null;
  /** How it's taught (2026-12-12): a video tutorial, live at its own length and price, or both. */
  sell_tutorial: number; sell_live: number; live_minutes: number | null; live_price_cents: number | null;
};

/** Someone's face photo for one side (private: only they and our team see it), with what it says. */
export async function facePhotos(id: string, side: "learner" | "artist") {
  return await one<{ skin_depth: number | null; skin_depth_2: number | null; undertone: string | null; skin_type: string | null; consent_at: string | null; updated_at: string | null; photo_front: string | null; photo_left: string | null; photo_right: string | null; taken_at: string | null }>(
    `SELECT f.skin_depth, f.skin_depth_2, f.undertone, f.skin_type, f.consent_at, f.updated_at, f.photo_front, f.photo_left, f.photo_right,
            (SELECT x.created_at FROM files x WHERE x.id = f.photo_front) AS taken_at
       FROM face_profiles f WHERE f.user_id = ? AND f.side = ?`,
    id,
    side,
  );
}

/** Recordings of the live sessions they took (user_id) or gave (expert_id): watch only (the user, 2026-12-12). */
async function recordingsFor(id: string, who: "user_id" | "expert_id") {
  const other = who === "user_id" ? "expert_id" : "user_id";
  return await all<{ file_id: string; created_at: string; booking_id: string; starts_at: string; other: string; other_id: string; size: number | null; path: string | null }>(
    `SELECT r.file_id, r.created_at, b.id AS booking_id, b.starts_at, o.name AS other, o.id AS other_id, f.size, f.path
       FROM recordings r JOIN bookings b ON b.id = r.booking_id JOIN users o ON o.id = b.${other} LEFT JOIN files f ON f.id = r.file_id
      WHERE b.${who} = ? ORDER BY b.starts_at DESC`,
    id,
  );
}

/** Everything about their artist side. */
export async function artistSide(id: string) {
  const profile = await one<{
    bio: string | null; years_experience: number | null; specialties: string | null; live_enabled: number; live_minutes: number | null;
    live_price_cents: number | null; hidden_at: string | null; hidden_note: string | null; left_at: string | null; card_brand: string | null;
    card_last4: string | null; card_exp: string | null; card_saved_at: string | null;
    hidden_booking_id: string | null; hidden_session_at: string | null; hidden_learner: string | null;
  }>(
    `SELECT e.bio, e.years_experience, e.specialties, e.live_enabled, e.live_minutes, e.live_price_cents, e.hidden_at, e.hidden_note, e.left_at,
            e.card_brand, e.card_last4, e.card_exp, e.card_saved_at,
            e.hidden_booking_id, b.starts_at AS hidden_session_at, lu.name AS hidden_learner
       FROM expert_profiles e LEFT JOIN bookings b ON b.id = e.hidden_booking_id LEFT JOIN users lu ON lu.id = b.user_id
      WHERE e.user_id = ?`,
    id,
  );
  const looks = await all<ArtistLook>(
    `SELECT l.id, l.title, l.status, l.created_at, l.published_at, l.price_cents, l.video_file, l.video_seconds, l.review_status, l.review_note,
            l.removed_at, l.removed_note, l.held_at, l.hidden_at, l.hidden_note, l.left_at, l.deleted_at, l.unpaid_at, l.kind,
            l.photo_before, l.photo_front, l.sell_tutorial, l.sell_live, l.live_minutes, l.live_price_cents,
            (SELECT x.created_at FROM files x WHERE x.id = l.video_file) AS video_uploaded_at,
            (SELECT x.path FROM files x WHERE x.id = l.video_file) AS video_path,
            (SELECT COUNT(*) FROM payments p WHERE ${SOLD_VIDEO} AND p.ref_id = l.id) AS sold,
            (SELECT COALESCE(SUM(p.price_cents), 0) FROM payments p WHERE ${SOLD_VIDEO} AND p.ref_id = l.id) AS sold_cents,
            ${lookTakenSql("l.id")} AS taken, ${lookRemovableSql("l.id")} AS removable
       FROM looks l WHERE l.expert_id = ? ORDER BY l.created_at DESC`,
    id,
  );
  const sales = await all<Sale>(`${SALE_SQL} AND p.expert_id = ? ORDER BY p.created_at DESC`, id);
  const sessions = await all<SessionRow>(sessionSql("expert_id"), id);
  const uploads = await one<{ n: number; bytes: number }>(
    "SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM files WHERE owner_id = ? AND kind = 'video'",
    id,
  );
  const face = await facePhotos(id, "artist");
  const recordings = await recordingsFor(id, "expert_id");
  return { profile, looks, sales, sessions, uploads, face, recordings, now: nowIso() };
}

/** What our team did about them or their tutorials, newest first (lib/admin-log.ts). */
export async function teamActions(id: string) {
  return await all<{ id: string; action: string; summary: string; created_at: string }>(
    `SELECT a.id, a.action, a.summary, a.created_at FROM admin_log a
      WHERE (a.target_type = 'user' AND a.target_id = ?1)
         OR (a.target_type = 'look' AND a.target_id IN (SELECT l.id FROM looks l WHERE l.expert_id = ?1))
      ORDER BY a.created_at DESC LIMIT 50`,
    id,
  );
}
