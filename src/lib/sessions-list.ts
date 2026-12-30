import { all } from "@/lib/db";
import { hasEnded, inOvertime, type Booking } from "@/lib/bookings";
import { getFaceProfile, shortlist, toMatchProfile } from "@/lib/queries";

// Someone's live sessions, for the site's /sessions and the iPhone app's Sessions tab (api/app/sessions): the sessions
// they booked (or, on the artist side, teach), split into what's coming up and what's past or cancelled.

export type SessionRow = Booking & { other_name: string; look_title: string | null; look_after: string | null };

/** Sessions they teach on the artist side, sessions they booked on the learner side (someone on both has both). Requests
 *  waiting for the artist's answer are coming up too; ones that weren't confirmed are with the past. One running over
 *  (the artist finishing the look) is still on. Coming up soonest first; past newest first. */
export async function sessionRows(userId: string, side: "learner" | "artist") {
  const isExpert = side === "artist";
  const rows = await all<SessionRow>(
    `SELECT b.*, u.display_name AS other_name,
            COALESCE((SELECT s.title FROM look_snapshots s WHERE s.id = b.snapshot_id), (SELECT l.title FROM looks l WHERE l.id = b.look_id)) AS look_title,
            COALESCE((SELECT s.photo_front FROM look_snapshots s WHERE s.id = b.snapshot_id), (SELECT l.photo_front FROM looks l WHERE l.id = b.look_id)) AS look_after
       FROM bookings b JOIN users u ON u.id = ${isExpert ? "b.user_id" : "b.expert_id"}
      WHERE ${isExpert ? "b.expert_id" : "b.user_id"} = ? AND b.status NOT IN ('pending_payment','expired')
      ORDER BY b.starts_at`,
    userId,
  );
  const upcoming = rows.filter((b) => (b.status === "confirmed" || b.status === "requested") && !b.ended_at && (!hasEnded(b) || inOvertime(b)));
  const past = rows.filter((b) => !upcoming.includes(b)).reverse();
  return { rows, upcoming, past };
}

/** Whether a session's chip is the strong one: confirmed, with no move asked for or proposed. */
export function strongChip(b: Pick<Booking, "status" | "move_asked_at" | "proposed_at">) {
  return b.status === "confirmed" && !b.move_asked_at && !b.proposed_at;
}

/** For a learner with nothing booked: their closest matches who teach live (at most three), and whether they have a face
 *  profile at all (sessions are with matches, so without one they start with their selfie). */
export async function liveMatches(userId: string) {
  const profile = await getFaceProfile(userId, "learner");
  const live = profile ? (await shortlist(toMatchProfile(profile), userId)).filter((m) => m.live_enabled && m.live_from_cents).slice(0, 3) : [];
  return { hasProfile: !!profile, live };
}

export const LEARNER_SESSIONS_LEDE =
  "A front-row seat to a pro at work, one to one on a video call. Your artist records it, and the replay stays in your library to watch as many times as you like.";

/** The learner's empty states, as the site's Bookable: none of their matches teach live, or no face profile yet. */
export const NO_LIVE_MATCHES = {
  title: "No sessions yet",
  body: "None of your matches teach live just yet. Their video tutorials are ready whenever you are.",
  button: "See my matches",
};
/** "Coming up" with nothing booked (and past sessions below). */
export const NOTHING_BOOKED = "Nothing booked right now.";

/** An artist's Live sessions with none booked, coming up or past. */
export const NO_ARTIST_SESSIONS = {
  title: "No sessions booked yet",
  body: "Turn on live sessions, choose the looks you teach live and mark the dates you’re free, and learners can book you.",
  button: "Set up live sessions",
  href: "/studio/live",
};
export const NO_PROFILE_SESSIONS = {
  title: "No sessions yet",
  body: "Live sessions are with your matches, so start with your selfie. Then it’s just you and your artist on a video call: watch a look done on their face, from bare to finished, and ask anything along the way.",
  button: "Find my matches",
};
