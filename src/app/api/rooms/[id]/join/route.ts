import { getCurrentUser } from "@/lib/auth";
import { one, run, nowIso } from "@/lib/db";
import { after } from "next/server";
import { getBooking, canJoin, graceEnds, leaveEnds, notePresence, noticeInRoom, pastGrace } from "@/lib/bookings";
import { readyToTeach } from "@/lib/checklists";
import { logEvent } from "@/lib/events";
import { callPass, callsReady } from "@/lib/realtime";
import { recordingNowChecked } from "@/lib/call-recordings";
import { noteLockedOut } from "@/lib/room-attendance";

// Marks the caller as present (this is what no-show detection uses, from the start time on) and returns room details,
// with their pass to the session's meeting on Cloudflare (lib/realtime.ts), which carries the call.
export async function POST(_req: Request, ctx: RouteContext<"/api/rooms/[id]/join">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  const b = await getBooking(id);
  if (!user || !b || (user.id !== b.user_id && user.id !== b.expert_id)) return Response.json({ error: "Not found" }, { status: 404 });
  const role = user.id === b.expert_id ? "expert" : "learner";
  if (!canJoin(b, role === "expert" ? "artist" : "learner")) {
    // A room page opened just before the minutes to join ran out, say: kept for the case file (lib/room-attendance.ts).
    await noteLockedOut(b, role === "expert" ? "artist" : "learner", user.id);
    // Too late for a learner who wasn't there (the user, 2026-12-19: "the learner sees recording in progress, cant enter,
    // you will receive the recording after the session is complete"): the artist records the look for them.
    if (role === "learner" && b.status === "confirmed" && !b.ended_at && pastGrace(b) && !b.user_joined_at && b.expert_joined_at) {
      const artist = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id))?.name ?? "The artist";
      return Response.json(
        { error: `Recording in progress: ${artist} is recording the look for you, so you can’t go in now. You’ll get the recording on the session’s page once it’s over. Then you can watch it and tick its checklist.`, late: true },
        { status: 409 },
      );
    }
    return Response.json({ error: "This session isn’t open right now." }, { status: 409 });
  }
  // The artist reads the before-session checklist and says they're ready first (lib/checklists.ts).
  if (role === "expert" && !await readyToTeach(b.id)) return Response.json({ error: "Say you’re ready on the session’s page before you join." }, { status: 409 });
  if (!callsReady()) {
    console.error("[rooms] Live sessions can't run: the Cloudflare settings are missing.");
    return Response.json({ error: "We couldn’t open this session. Reload this page to try again, or tell our team." }, { status: 503 });
  }
  const me = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", user.id))!;
  let pass: string;
  try {
    pass = await callPass(b, { id: user.id, name: me.name, role: role === "expert" ? "artist" : "learner" });
  } catch (err) {
    console.error(`[rooms] Couldn't get a pass to session ${id}'s meeting.`, err);
    return Response.json({ error: "We couldn’t connect you to the session. Reload this page to try again." }, { status: 503 });
  }
  // Joining counts from the start (2026-12-15): the room opens a few minutes before, but being in it then isn't joining.
  // Someone who came early and is still there at the start has joined then (notePresence).
  const early = Date.now() < Date.parse(b.starts_at);
  if (!early) await run(`UPDATE bookings SET ${role === "expert" ? "expert_joined_at" : "user_joined_at"} = COALESCE(${role === "expert" ? "expert_joined_at" : "user_joined_at"}, ?) WHERE id = ?`, nowIso(), id);
  await notePresence(id, role === "expert" ? "expert" : "user");
  // Every time, not just the first: a dropped call and a rejoin show in the session's record.
  await logEvent("booking", id, role === "expert" ? "artist_joined" : "learner_joined", user.id, early ? { before_start: true } : undefined);
  // The other person, if they aren't here, is told this one is: once the room has its answer.
  after(() => noticeInRoom(b, role === "expert" ? "expert" : "user").catch((err) => console.error(`[rooms] Couldn't tell the other person about session ${id}.`, err)));
  const other = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", role === "expert" ? b.user_id : b.expert_id))!;
  // For the artist's room, where they start and stop the recording (the user, 2026-12-18): a learner who said they can't
  // make it, or isn't there when the minutes to join are up, gets the session as a recording (the user, 2026-12-13), so
  // the room reminds the artist to record the look for them from then. `recordedBefore`: the reminder is only until they
  // first press Start.
  return Response.json({
    role,
    otherName: other.name,
    otherId: role === "expert" ? b.user_id : b.expert_id,
    startsAt: b.starts_at,
    endsAt: b.ends_at,
    graceEndsAt: graceEnds(b),
    learnerAway: !!b.learner_away_at,
    learnerJoined: !!b.user_joined_at,
    recording: !!b.recording_consent,
    recordingNow: await recordingNowChecked(id),
    recordedBefore: !!(await one("SELECT 1 FROM call_recordings WHERE booking_id = ?", id)),
    // Whether pressing Leave now ends the session for both (lib/bookings.ts leaveEnds); the room keeps it up to date.
    leaveEnds: leaveEnds((await getBooking(id)) ?? b),
    pass,
  });
}
