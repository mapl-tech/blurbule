import { all } from "@/lib/db";
import { olderVideoSql } from "@/lib/snapshots";

// A learner's library, for the site's /library and the iPhone app's Library tab (api/app/library): the tutorials they
// own and the replays of their live sessions.

export type OwnedLook = {
  id: string;
  title: string;
  name: string;
  before: string | null;
  after: string | null;
  video_seconds: number | null;
  last_viewed_at: string | null;
  created_at: string;
  video_file: string | null;
};

export type Replay = { id: string; starts_at: string; name: string; title: string | null; after: string | null };

/** Each look as it was when they bought it (lib/snapshots.ts; the user, 2026-12-15, after Etsy), even if its artist has
 *  changed it since: its video too, with that video's length (tutorialFor). The one opened last comes first. */
export function ownedLooks(userId: string) {
  return all<OwnedLook>(
    `SELECT l.id, COALESCE(s.title, l.title) AS title, u.display_name AS name,
            COALESCE(s.photo_before, l.photo_before) AS before, COALESCE(s.photo_front, l.photo_front) AS after,
            p.last_viewed_at, p.created_at,
            CASE WHEN ${olderVideoSql("s.video_file")} THEN s.video_file ELSE l.video_file END AS video_file,
            CASE WHEN ${olderVideoSql("s.video_file")} THEN (SELECT v.video_seconds FROM look_videos v WHERE v.video_file = s.video_file)
                 ELSE l.video_seconds END AS video_seconds
       FROM purchases p JOIN looks l ON l.id = p.look_id JOIN users u ON u.id = l.expert_id
       LEFT JOIN payments pay ON pay.id = p.payment_id
       LEFT JOIN look_snapshots s ON s.id = pay.snapshot_id
      WHERE p.user_id = ? ORDER BY COALESCE(p.last_viewed_at, p.created_at) DESC`,
    userId,
  );
}

/** Their recorded live sessions, newest first, each with its look's title and finished photo as booked (or as it is now,
 *  for a session booked before versions were kept; the user, 2026-12-20: "should have a photo of the look too", and
 *  "the title of the look should be included"). */
export function replays(userId: string) {
  return all<Replay>(
    `SELECT b.id, b.starts_at, u.display_name AS name, COALESCE(s.title, l.title) AS title,
            COALESCE(s.photo_front, l.photo_front) AS after
       FROM bookings b JOIN users u ON u.id = b.expert_id
       LEFT JOIN look_snapshots s ON s.id = b.snapshot_id
       LEFT JOIN looks l ON l.id = b.look_id
      WHERE b.user_id = ? AND b.recording_file IS NOT NULL ORDER BY b.starts_at DESC`,
    userId,
  );
}

/** "2 tutorials and 1 session replay, ready when you are.", or what the library is for when it's empty. */
export function libraryLede(looks: number, recordings: number) {
  const count = [
    looks > 0 && `${looks} tutorial${looks === 1 ? "" : "s"}`,
    recordings > 0 && `${recordings} session replay${recordings === 1 ? "" : "s"}`,
  ].filter(Boolean);
  return count.length
    ? `${count.join(" and ")}, ready when you are.`
    : "Tutorials you unlock and the replays of your live sessions are kept here, to rewatch whenever you like.";
}

export const EMPTY_LIBRARY = {
  title: "Looking a little bare in here",
  body: "Unlock a tutorial from one of your matches and it stays here, with every product and shade listed.",
  button: "See my matches",
};
