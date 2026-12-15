import { getCurrentUser } from "@/lib/auth";
import { one, run, nowIso } from "@/lib/db";
import { getBooking, canJoin, graceEnds, notePresence } from "@/lib/bookings";
import { readyToTeach } from "@/lib/checklists";
import { logEvent } from "@/lib/events";

// Marks the caller as present (this is what no-show detection uses, from the start time on) and returns room details.
export async function POST(_req: Request, ctx: RouteContext<"/api/rooms/[id]/join">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  const b = await getBooking(id);
  if (!user || !b || (user.id !== b.user_id && user.id !== b.expert_id)) return Response.json({ error: "Not found" }, { status: 404 });
  const role = user.id === b.expert_id ? "expert" : "learner";
  if (!canJoin(b, role === "expert" ? "artist" : "learner")) return Response.json({ error: "This session isn’t open right now." }, { status: 409 });
  // The artist reads the before-session checklist and says they're ready first (lib/checklists.ts).
  if (role === "expert" && !await readyToTeach(b.id)) return Response.json({ error: "Say you’re ready on the session’s page before you join." }, { status: 409 });
  // Joining counts from the start (2026-12-15): the room opens a few minutes before, but being in it then isn't joining.
  // Someone who came early and is still there at the start has joined then (notePresence).
  const early = Date.now() < Date.parse(b.starts_at);
  if (!early) await run(`UPDATE bookings SET ${role === "expert" ? "expert_joined_at" : "user_joined_at"} = COALESCE(${role === "expert" ? "expert_joined_at" : "user_joined_at"}, ?) WHERE id = ?`, nowIso(), id);
  await notePresence(id, role === "expert" ? "expert" : "user");
  // Every time, not just the first: a dropped call and a rejoin show in the session's record.
  await logEvent("booking", id, role === "expert" ? "artist_joined" : "learner_joined", user.id, early ? { before_start: true } : undefined);
  const other = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", role === "expert" ? b.user_id : b.expert_id))!;
  const last = await one<{ seq: number | null }>("SELECT MAX(seq) AS seq FROM signals WHERE booking_id = ?", id);
  // For the artist's browser, which records (the user, 2026-12-13): a learner who said they can't make it, or isn't there
  // when the minutes to join are up, gets the session as a recording, so it records the artist on their own from then.
  return Response.json({
    role,
    otherName: other.name,
    startsAt: b.starts_at,
    endsAt: b.ends_at,
    graceEndsAt: graceEnds(b),
    learnerAway: !!b.learner_away_at,
    learnerJoined: !!b.user_joined_at,
    after: last?.seq ?? 0,
    recording: !!b.recording_consent,
  });
}
