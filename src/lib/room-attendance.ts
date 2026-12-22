import "server-only";
import { all, one, parseJson } from "./db";
import { logEvent } from "./events";
import { inOvertime, type Booking } from "./bookings";

/**
 * When the artist and the learner came into a session's room, against when it was meant to start (the user, 2026-12-19:
 * "the admin dashboard should collect info on what time learner and artist join the live session and when the session
 * was meant to start"). Read from what the room already keeps: each time someone comes in, the join route logs it
 * (`artist_joined` / `learner_joined`, by them), early ones too, and each room checks in every few seconds while it's
 * open (`*_seen_at`). Shown on the admin's Sessions list and in each session's case file.
 */
export type Side = "artist" | "learner";

export type SideAttendance = {
  /** When they first came into the room: early included (it opens JOIN_EARLY_MINUTES before the start). */
  first: string | null;
  /** Each time they came back after that: a dropped connection, a reload. */
  again: string[];
  /** The last time their room checked in while the session was on: about when they left. */
  last: string | null;
  /** Each time they tried to come in once the room was closed to them (noteLockedOut). */
  refused: { at: string; why: LockedOutWhy }[];
};

export type Attendance = Record<Side, SideAttendance>;

/** Why the room was closed to someone: the minutes to join were over, the artist had missed it, or it was over. */
export type LockedOutWhy = "grace" | "artist_missed" | "over";

/** How far from the start `at` is, in whole minutes: below 0 before it. */
export const minutesFromStart = (b: Pick<Booking, "starts_at">, at: string) => Math.round((Date.parse(at) - Date.parse(b.starts_at)) / 60_000);

/** "5 min before the start", "at the start", "3 min after the start". */
export function fromStartWords(minutes: number) {
  if (minutes === 0) return "at the start";
  return `${Math.abs(minutes)} min ${minutes < 0 ? "before" : "after"} the start`;
}

export const lockedOutWords: Record<LockedOutWhy, string> = {
  grace: "They hadn’t joined within the 15 minutes after the start.",
  artist_missed: "The artist hadn’t joined within the 15 minutes after the start, so it didn’t go ahead.",
  over: "The session was over.",
};

type AttendanceBooking = Pick<Booking, "id" | "user_joined_at" | "expert_joined_at" | "expert_seen_at" | "user_seen_at">;

/** Each booking's attendance, by id. */
export async function attendanceOf(bookings: AttendanceBooking[]): Promise<Map<string, Attendance>> {
  const out = new Map<string, Attendance>();
  if (!bookings.length) return out;
  const rows = await all<{ subject_id: string; kind: string; detail: string | null; created_at: string }>(
    `SELECT subject_id, kind, detail, created_at FROM events
      WHERE subject = 'booking' AND subject_id IN (${bookings.map(() => "?").join(",")})
        AND kind IN ('artist_joined', 'learner_joined', 'artist_join_refused', 'learner_join_refused') AND actor_id IS NOT NULL
      ORDER BY created_at`,
    ...bookings.map((b) => b.id),
  );
  for (const b of bookings) {
    const side = (who: Side): SideAttendance => {
      const came = rows.filter((r) => r.subject_id === b.id && r.kind === `${who}_joined`).map((r) => r.created_at);
      const refused = rows
        .filter((r) => r.subject_id === b.id && r.kind === `${who}_join_refused`)
        .map((r) => {
          const why = parseJson<{ why?: string }>(r.detail, {}).why ?? "grace";
          return { at: r.created_at, why: (Object.hasOwn(lockedOutWords, why) ? why : "grace") as LockedOutWhy };
        });
      // Sessions from before each entry was logged: when they counted as joined is all there is.
      const stamped = who === "artist" ? b.expert_joined_at : b.user_joined_at;
      return {
        first: came[0] ?? stamped,
        again: came.slice(1),
        last: (who === "artist" ? b.expert_seen_at : b.user_seen_at) ?? null,
        refused,
      };
    };
    out.set(b.id, { artist: side("artist"), learner: side("learner") });
  }
  return out;
}

/** Statuses of a session that was meant to go ahead at its time (not cancelled, withdrawn or never confirmed). */
const MEANT_TO_HAPPEN = new Set(["confirmed", "completed", "no_show_user", "no_show_expert", "no_show_both"]);
export const meantToHappen = (b: Pick<Booking, "status">) => MEANT_TO_HAPPEN.has(b.status);

/**
 * Someone tried to come into the room once it was closed to them (canJoin): kept for the case file, as evidence of who
 * tried when (the user, 2026-12-19). From the start of the session until an hour after its booked end, and at most once
 * every 5 minutes each, so a page reloaded over and over isn't logged each time. Not before the start (the room just
 * isn't open yet) and not while it's being moved.
 */
export async function noteLockedOut(b: Booking, role: Side, userId: string) {
  const now = Date.now();
  if (now < Date.parse(b.starts_at) || now > Date.parse(b.ends_at) + 60 * 60_000) return;
  if (!meantToHappen(b) || b.move_asked_at) return;
  const kind = `${role}_join_refused`;
  if (await one("SELECT 1 FROM events WHERE subject = 'booking' AND subject_id = ? AND kind = ? AND created_at > ?", b.id, kind, new Date(now - 5 * 60_000).toISOString())) return;
  const why: LockedOutWhy =
    b.ended_at || (now > Date.parse(b.ends_at) && !inOvertime(b, now))
      ? "over"
      : role === "learner" && b.user_joined_at && !b.expert_joined_at
        ? "artist_missed"
        : "grace";
  await logEvent("booking", b.id, kind, userId, { minutes: minutesFromStart(b, new Date(now).toISOString()), why });
}
