import Link from "next/link";
import { Suspense } from "react";
import { after } from "next/server";
import { currentSide, requireUser } from "@/lib/auth";
import { all, run, nowIso } from "@/lib/db";
import { mediaUrl } from "@/lib/media";
import { noticeSideSql } from "@/lib/portal";
import { VERIFIED_FIRST } from "@/lib/queries";
import { SAID_NOT_FREE_SQL, bookingNoticeText, lookNoticeText, vapidKeys, type BookingNotice, type LookNotice } from "@/lib/notifications";
import { PushToggle } from "@/components/PushToggle";
import { Coins, PlaySquare, Receipt } from "@/components/icons";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Notifications" };

type Row = {
  id: string;
  kind: "new_match" | BookingNotice | LookNotice | "payout" | "look_video" | "moderation";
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
};

const isLookNotice = (r: Row) => r.kind === "look_verified" || r.kind === "look_changes";
/** A notice with its own words: a payout, a tutorial video ready or not, or our team acting on a report. */
const hasOwnWords = (r: Row) => r.kind === "payout" || r.kind === "look_video" || r.kind === "moderation";
/** A notice about one of the artist's looks, shown with the look's photo. */
const aboutLook = (r: Row) => isLookNotice(r) || r.kind === "look_video" || (r.kind === "moderation" && !!r.look_id);
const hrefOf = (r: Row) =>
  r.kind === "payout"
    ? (r.path ?? "/studio/payouts")
    : r.kind === "look_video" || r.kind === "moderation"
      ? (r.path ?? (r.look_id ? `/studio/looks/${r.look_id}` : "/studio"))
      : r.kind === "new_match"
      ? `/experts/${r.expert_id}`
      : isLookNotice(r)
        ? `/studio/looks/${r.look_id}`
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

async function Notifications() {
  const user = await requireUser(["learner", "expert"], "/notifications");
  // Someone who learns and teaches sees the notices of the portal they're in; the other portal's wait there for them.
  const side = await currentSide(user);
  const isArtist = side === "artist";
  const pushKey = vapidKeys()?.publicKey;
  // The other person: the artist for a new match; for a booking, whoever isn't reading. A notice about one of the
  // artist's own videos has no other person, only the look. A photo shows only for the artist in it, from their top finished
  // look: face profile photos stay private, learners' and artists' alike.
  const rows = await all<Row>(
    `SELECT n.id, n.kind, n.created_at, n.read_at, n.expert_id, n.score, n.booking_id, b.starts_at, b.minutes, b.status,
            b.move_asked_at, b.proposed_starts_at, b.declined_reason, COALESCE((SELECT bs.title FROM look_snapshots bs WHERE bs.id = b.snapshot_id), (SELECT bl.title FROM looks bl WHERE bl.id = b.look_id)) AS booking_look,
            CASE WHEN n.kind = 'move_not_confirmed' THEN ${SAID_NOT_FREE_SQL("b")} END AS said_not_free, pay.price_cents, pay.total_cents,
            COALESCE(u.display_name, '') AS name,
            -- No photo of an artist who's hidden (bookings.hideArtist): learners can't open their looks' photos.
            CASE WHEN (n.kind = 'new_match' OR b.expert_id = u.id)
                  AND NOT EXISTS (SELECT 1 FROM expert_profiles he WHERE he.user_id = u.id AND he.hidden_at IS NOT NULL) THEN
              (SELECT l.photo_front FROM looks l WHERE l.expert_id = u.id AND l.status = 'published' ORDER BY ${VERIFIED_FIRST} LIMIT 1)
            END AS photo,
            n.look_id, lk.title AS look_title, lk.photo_front AS look_photo, lk.review_note, n.title, n.body, n.path
       FROM notifications n
       LEFT JOIN bookings b ON b.id = n.booking_id
       LEFT JOIN payments pay ON pay.id = b.payment_id
       LEFT JOIN looks lk ON lk.id = n.look_id
       LEFT JOIN users u ON u.id = CASE WHEN n.kind = 'new_match' THEN n.expert_id
                                       WHEN n.booking_id IS NULL THEN NULL
                                       WHEN b.expert_id = n.user_id THEN b.user_id ELSE b.expert_id END
      WHERE n.user_id = ? AND ${noticeSideSql(side)} AND (u.id IS NOT NULL OR lk.id IS NOT NULL OR n.kind IN ('payout', 'moderation'))
        AND NOT (n.kind = 'new_match' AND EXISTS (SELECT 1 FROM expert_profiles he WHERE he.user_id = n.expert_id AND he.hidden_at IS NOT NULL))
      ORDER BY n.created_at DESC LIMIT 100`,
    user.id,
  );
  // Seen once this page has been sent: unread ones are still marked as new here, and the count in the header clears.
  if (rows.some((r) => !r.read_at))
    after(async () =>
      await run(
        `UPDATE notifications SET read_at = ? WHERE id IN
           (SELECT n.id FROM notifications n WHERE n.user_id = ? AND n.read_at IS NULL AND ${noticeSideSql(side)})`,
        nowIso(),
        user.id,
      ),
    );

  return (
    <div className="container-page max-w-[760px] pt-8 md:pt-14">
      <h1 className="display display-2 text-ink">Notifications</h1>

      {pushKey && (
        <section className="mt-8 border-y border-line py-5" aria-label="Notifications on this device">
          <PushToggle publicKey={pushKey} />
        </section>
      )}

      {rows.length === 0 ? (
        <p className="mt-10 text-body text-ink-2">
          {isArtist
            ? "All quiet for now. When a learner asks for a live session, moves one or cancels one, when we send you money, or when our team has news about one of your looks, you’ll hear about it here."
            : "No pings yet. When a new artist matches you, or an artist answers your session request, you’ll hear about it here."}
        </p>
      ) : (
        <ul role="list" className="mt-6">
          {rows.map((r) => (
            <li key={r.id} className="border-b border-line">
              <Link href={hrefOf(r)} className="group flex items-center gap-4 py-4">
                {r.kind === "payout" ? (
                  // Money for an artist; for a learner, a tutorial (a report or checklist about it) or a payment.
                  <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-full bg-blush-100 text-rose-700">
                    {isArtist ? (
                      <Coins className="size-6" />
                    ) : /^\/(looks|library)/.test(r.path ?? "") ? (
                      <PlaySquare className="size-6" />
                    ) : (
                      <Receipt className="size-6" />
                    )}
                  </span>
                ) : (aboutLook(r) ? r.look_photo : r.photo) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={mediaUrl(aboutLook(r) ? r.look_photo : r.photo)!} alt="" className="size-14 shrink-0 rounded-full bg-blush-100 object-cover" />
                ) : (
                  <span aria-hidden className="size-14 shrink-0 rounded-full bg-blush-100" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block text-body text-ink">
                    {hasOwnWords(r) ? (
                      <>
                        <span className="font-semibold group-hover:underline">{r.title}.</span> {r.body}
                      </>
                    ) : r.kind === "new_match" ? (
                      <>
                        <span className="font-semibold group-hover:underline">{r.name}</span> is a new Blurbule match: {r.score}% with your features.
                      </>
                    ) : isLookNotice(r) ? (
                      <LookLine row={r} />
                    ) : (
                      <BookingLine row={r} toArtist={isArtist} timezone={user.timezone} />
                    )}
                  </span>
                  <span className="mt-0.5 block text-label text-ink-2">{ago(r.created_at)}</span>
                </span>
                {!r.read_at && (
                  <span className="shrink-0 rounded-full bg-rose-700 px-2.5 py-0.5 text-tag font-semibold text-white">New</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function LookLine({ row }: { row: Row }) {
  const { title, body } = lookNoticeText(row.kind as LookNotice, row.look_title ?? "Your look", row.review_note);
  return (
    <>
      <span className="font-semibold group-hover:underline">{title}.</span> {body}
    </>
  );
}

function BookingLine({ row, toArtist, timezone }: { row: Row; toArtist: boolean; timezone: string }) {
  const { title, body } = bookingNoticeText(
    row.kind as BookingNotice,
    {
      starts_at: row.starts_at!, minutes: row.minutes!, status: row.status ?? undefined, move_asked_at: row.move_asked_at, proposed_starts_at: row.proposed_starts_at,
      look_title: row.booking_look, declined_reason: row.declined_reason, said_not_free: row.said_not_free,
      price_cents: row.price_cents, total_cents: row.total_cents,
    },
    row.name,
    toArtist,
    timezone,
  );
  return (
    <>
      <span className="font-semibold group-hover:underline">{title}.</span> {body}
    </>
  );
}

export default function NotificationsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Notifications />
    </Suspense>
  );
}
