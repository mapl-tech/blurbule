import "server-only";
import type { User } from "@/lib/auth";
import { LISTED } from "@/lib/card-sql";
import { all, one, run, nowIso } from "@/lib/db";
import { mediaUrl } from "@/lib/media";
import { FEE_TAX_PROVINCE_SQL, FEE_TAX_SQL, SAID_NOT_FREE_SQL, bookingNoticeText, lookNoticeText, type BookingNotice, type LookNotice } from "@/lib/notifications";
import { noticeSideSql, noticeVisibleSql, noticesSql } from "@/lib/portal";
import { VERIFIED_FIRST } from "@/lib/queries";
import type { Side } from "@/lib/sides";

// Someone's notices as their Notifications page shows them: the same list, words and links for the site's page
// (app/notifications/page.tsx) and the iPhone app's (api/app/notifications), so the two never say different things.

type Row = {
  id: string;
  kind: "new_match" | BookingNotice | LookNotice | "payout" | "look_video" | "moderation" | "try_artist" | "try_learner";
  created_at: string;
  read_at: string | null;
  // A new match: the artist.
  expert_id: string | null;
  score: number | null;
  // A booking notice: the session and the other person in it.
  booking_id: string | null;
  starts_at: string | null;
  minutes: number | null;
  status: string | null;
  move_asked_at: string | null;
  proposed_starts_at: string | null;
  // The look the session is booked for, why a request was declined without the artist's answer, and whether the learner
  // said they weren't free when the artist asked to move it: the notice's words depend on them (bookingNoticeText).
  booking_look: string | null;
  declined_reason: string | null;
  said_not_free: number | null;
  // The session's price and what the learner paid: an artist's fee is named in dollars (notifications.feeWords).
  price_cents: number | null;
  total_cents: number | null;
  expert_fee_cents: number | null;
  user_fee_cents: number | null;
  expert_joined_at: string | null;
  learner_away_at: string | null;
  fee_tax_cents: number | null;
  fee_tax_province: string | null;
  // The other person's display name and photo, for a match or a booking.
  name: string;
  photo: string | null;
  // Our team's check of one of the artist's videos: the look, its photo and the note sent with it.
  look_id: string | null;
  look_title: string | null;
  look_photo: string | null;
  review_note: string | null;
  // A payout notice (notifyPayout), a tutorial video notice (notifyLookVideo) or our team acting on a report
  // (notifyModeration): its own words and link.
  title: string | null;
  body: string | null;
  path: string | null;
  // Which side it's about (lib/portal.ts): both for one about the whole account, like a suspension.
  for_artist: number;
  for_learner: number;
};

/** The icons a notice's tile can show: money, a tutorial, a payment. */
export type NoticeIconName = "coins" | "play" | "receipt";

/** What a notice shows beside its words: a photo, or a round tile with an icon (or none). */
export type NoticePicture = { photo: string } | { icon: NoticeIconName | null };

export type Notice = {
  id: string;
  /** Its words: the part in bold, then the rest (which starts with its own space). */
  strong: string;
  text: string;
  /** Where it leads: a path on the site. */
  href: string;
  createdAt: string;
  /** "Today", "Yesterday", "3 days ago", "2 weeks ago". */
  ago: string;
  /** Not seen yet when the list was read. */
  isNew: boolean;
  /** For someone on both sides: which profile it's about (none for one about the whole account). */
  sideTag: "Artist" | "Learner" | null;
  picture: NoticePicture;
};

const isLookNotice = (r: Row) => r.kind === "look_verified" || r.kind === "look_changes";
/**
 * A notice with its own words: a payout, a tutorial video ready or not, our team acting on a report, or our team's check
 * of a tutorial (lib/look-checks.ts; older look notices have no words of their own).
 */
const isTryNotice = (r: Row) => r.kind === "try_artist" || r.kind === "try_learner";
const hasOwnWords = (r: Row) => r.kind === "payout" || r.kind === "look_video" || r.kind === "moderation" || isTryNotice(r) || (isLookNotice(r) && !!r.title);
/** A notice about one of the artist's looks, shown with the look's photo. */
const aboutLook = (r: Row) => isLookNotice(r) || isTryNotice(r) || r.kind === "look_video" || (r.kind === "moderation" && !!r.look_id);
const hrefOf = (r: Row) =>
  r.kind === "payout"
    ? (r.path ?? "/studio/payouts")
    : isTryNotice(r)
      ? (r.path ?? `/looks/${r.look_id}`)
    : r.kind === "look_video" || r.kind === "moderation"
      ? (r.path ?? (r.look_id ? `/studio/looks/${r.look_id}` : "/studio"))
      : r.kind === "new_match"
      ? `/experts/${r.expert_id}`
      : isLookNotice(r)
        ? (r.path ?? `/studio/looks/${r.look_id}`)
        : `/sessions/${r.booking_id}`;

/** "Today", "Yesterday", "3 days ago", "2 weeks ago" */
function ago(iso: string) {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  const rtf = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
  if (days < 1) return "Today";
  if (days < 7) return rtf.format(-days, "day").replace(/^./, (c) => c.toUpperCase());
  if (days < 60) return rtf.format(-Math.floor(days / 7), "week").replace(/^./, (c) => c.toUpperCase());
  return rtf.format(-Math.floor(days / 30), "month").replace(/^./, (c) => c.toUpperCase());
}

/** Someone on both sides sees both sides' notices together (the user, 2026-12-17: "combined"); anyone else, their own. */
const shownSql = (user: Pick<User, "learns" | "teaches">, side: Side) => noticesSql(side, user.learns && user.teaches);

/**
 * Their latest hundred notices, newest first. The other person: the artist for a new match; for a booking, whoever isn't
 * reading. A notice about one of the artist's own videos has no other person, only the look. A photo shows only for the
 * artist in it, from their top finished look: face profile photos stay private, learners' and artists' alike.
 */
export async function listNotices(user: Pick<User, "id" | "learns" | "teaches" | "timezone">, side: Side): Promise<Notice[]> {
  const both = user.learns && user.teaches;
  const rows = await all<Row>(
    `SELECT n.id, n.kind, n.created_at, n.read_at, n.expert_id, n.score, n.booking_id, b.starts_at, b.minutes, b.status,
            b.move_asked_at, b.proposed_starts_at, b.declined_reason, COALESCE((SELECT bs.title FROM look_snapshots bs WHERE bs.id = b.snapshot_id), (SELECT bl.title FROM looks bl WHERE bl.id = b.look_id)) AS booking_look,
            CASE WHEN n.kind = 'move_not_confirmed' THEN ${SAID_NOT_FREE_SQL("b")} END AS said_not_free, pay.price_cents, pay.total_cents, pay.expert_fee_cents, pay.user_fee_cents, b.expert_joined_at, b.learner_away_at, ${FEE_TAX_SQL("b")} AS fee_tax_cents,
            ${FEE_TAX_PROVINCE_SQL("b")} AS fee_tax_province,
            COALESCE(u.display_name, '') AS name,
            -- No photo of an artist who's hidden (bookings.hideArtist) or whose tax information isn't in: learners can't open
            -- their looks' photos (files.canAccessFile).
            CASE WHEN (n.kind = 'new_match' OR b.expert_id = u.id)
                  AND EXISTS (SELECT 1 FROM expert_profiles he WHERE he.user_id = u.id AND he.hidden_at IS NULL AND ${LISTED("he")}) THEN
              (SELECT l.photo_front FROM looks l WHERE l.expert_id = u.id AND l.status = 'published' ORDER BY ${VERIFIED_FIRST} LIMIT 1)
            END AS photo,
            n.look_id, lk.title AS look_title, lk.photo_front AS look_photo, lk.review_note, n.title, n.body, n.path,
            ${noticeSideSql("artist")} AS for_artist, ${noticeSideSql("learner")} AS for_learner
       FROM notifications n
       LEFT JOIN bookings b ON b.id = n.booking_id
       LEFT JOIN payments pay ON pay.id = b.payment_id
       LEFT JOIN looks lk ON lk.id = n.look_id
       LEFT JOIN users u ON u.id = CASE WHEN n.kind = 'new_match' THEN n.expert_id
                                       WHEN n.booking_id IS NULL THEN NULL
                                       WHEN b.expert_id = n.user_id THEN b.user_id ELSE b.expert_id END
      WHERE n.user_id = ? AND ${shownSql(user, side)} AND ${noticeVisibleSql}
      ORDER BY n.created_at DESC LIMIT 100`,
    user.id,
  );
  return rows.map((r) => ({
    id: r.id,
    ...words(r, user.timezone),
    href: hrefOf(r),
    createdAt: r.created_at,
    ago: ago(r.created_at),
    isNew: !r.read_at,
    sideTag: both && r.for_artist !== r.for_learner ? (r.for_artist ? "Artist" : "Learner") : null,
    picture: picture(r),
  }));
}

/** How many are new: the number beside Notifications in the portal's menu (lib/portal.ts counts it the same way). */
export async function newNoticeCount(user: Pick<User, "id" | "learns" | "teaches">, side: Side): Promise<number> {
  const row = await one<{ n: number | string }>(
    `SELECT COUNT(*) AS n FROM notifications n WHERE n.user_id = ? AND n.read_at IS NULL AND ${shownSql(user, side)} AND ${noticeVisibleSql}`,
    user.id,
  );
  return Number(row?.n ?? 0);
}

/** Marks every notice the list shows as seen: once someone has seen their list, the count in the header clears. */
export async function markNoticesRead(user: Pick<User, "id" | "learns" | "teaches">, side: Side) {
  await run(
    `UPDATE notifications SET read_at = ? WHERE id IN
       (SELECT n.id FROM notifications n WHERE n.user_id = ? AND n.read_at IS NULL AND ${shownSql(user, side)})`,
    nowIso(),
    user.id,
  );
}

/** What the page says when there's nothing yet. */
export function noNoticesText(user: Pick<User, "learns" | "teaches">, side: Side) {
  return user.learns && user.teaches
    ? "All quiet for now. News about your matches, live sessions, looks and payouts shows up here, for both your learner and artist profiles."
    : side === "artist"
      ? "All quiet for now. When a learner asks for a live session, moves one or cancels one, when we send you money, or when our team has news about one of your looks, you’ll hear about it here."
      : "No pings yet. When a new artist matches you, or an artist answers your session request, you’ll hear about it here.";
}

/**
 * "$26.69 is ready to send you", sent each week while an artist's money waits on their payout details (lib/payment-issues.ts):
 * listed by its amount alone, since what's missing is said once, at the top of Notifications (lib/payout-waiting.ts; the
 * user, 2027-01-01: "shouldnt be repetitive like that… individual notifications should be much shorter"). Older ones
 * shorten too, whatever words they were stored with; its email and push keep the whole of it, as each stands alone.
 */
const READY_TO_SEND = /^\$[\d,]+(?:\.\d{2})? is ready to send you$/;

function words(r: Row, timezone: string): { strong: string; text: string } {
  if (r.kind === "payout" && READY_TO_SEND.test(r.title ?? "")) return { strong: `${r.title}.`, text: "" };
  if (hasOwnWords(r)) return { strong: `${r.title}.`, text: ` ${r.body}` };
  if (r.kind === "new_match") return { strong: r.name, text: ` is a new Blurbule match: ${r.score}% with your features.` };
  if (isLookNotice(r)) {
    const { title, body } = lookNoticeText(r.kind as LookNotice, r.look_title ?? "Your look", r.review_note);
    return { strong: `${title}.`, text: ` ${body}` };
  }
  const { title, body } = bookingNoticeText(
    r.kind as BookingNotice,
    {
      starts_at: r.starts_at!, minutes: r.minutes!, status: r.status ?? undefined, move_asked_at: r.move_asked_at, proposed_starts_at: r.proposed_starts_at,
      look_title: r.booking_look, declined_reason: r.declined_reason, said_not_free: r.said_not_free,
      price_cents: r.price_cents, total_cents: r.total_cents, expert_fee_cents: r.expert_fee_cents, user_fee_cents: r.user_fee_cents, fee_tax_cents: r.fee_tax_cents,
      fee_tax_province: r.fee_tax_province,
      expert_joined_at: r.expert_joined_at,
      learner_away_at: r.learner_away_at,
    },
    r.name,
    !!r.for_artist,
    timezone,
    // A reminder says "today" or "tomorrow" as it did when it was sent.
    r.created_at,
  );
  return { strong: `${title}.`, text: ` ${body}` };
}

function picture(r: Row): NoticePicture {
  // Money for an artist; for a learner, a tutorial (a report or checklist about it) or a payment.
  if (r.kind === "payout") return { icon: r.for_artist && !r.for_learner ? "coins" : /^\/(looks|library)/.test(r.path ?? "") ? "play" : "receipt" };
  const photo = mediaUrl(aboutLook(r) ? r.look_photo : r.photo);
  if (photo) return { photo };
  // No picture to show: a look's notice still says it's about a look (one deleted since, say).
  return { icon: aboutLook(r) ? "play" : null };
}
