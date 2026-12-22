import { getCurrentUser } from "@/lib/auth";
import { canJoin, getBooking, isOver } from "@/lib/bookings";
import { readyToTeach } from "@/lib/checklists";
import { startSessionRecording, stopSessionRecordings, recordingNow } from "@/lib/call-recordings";

// The artist's Start recording and Stop recording buttons in the session room (VideoRoom; the user, 2026-12-18), and the
// stop as they leave. Cloudflare records it in its cloud (lib/call-recordings.ts): everyone in the meeting, the artist
// large, both voices. Started only while the room is open to them and they've said they're ready (as for joining), and
// only with the consent both gave (recording_consent). After Stop the call carries on, and Start again records another
// part; once the session is over, the parts are joined into one video (worker/video-worker.ts, the user, 2026-12-19).
export async function POST(req: Request, ctx: RouteContext<"/api/rooms/[id]/recording">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  const b = await getBooking(id);
  if (!user || !b || user.id !== b.expert_id || !b.recording_consent) return Response.json({ error: "Not allowed" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { action?: string } | null;
  if (body?.action === "stop") {
    await stopSessionRecordings(id);
    return Response.json({ recording: await recordingNow(id) });
  }
  if (body?.action !== "start") return Response.json({ error: "Bad request" }, { status: 400 });
  // Past its booked end, a session goes on while the look is finished (inOvertime); once it's over, or someone ended it by
  // leaving, it isn't recorded.
  if (b.status !== "confirmed" || isOver(b)) return Response.json({ error: "Session is not active" }, { status: 409 });
  if (!canJoin(b, "artist") || !await readyToTeach(b.id)) return Response.json({ error: "The session room isn’t open to you right now." }, { status: 409 });
  const started = await startSessionRecording(b);
  return Response.json(started, { status: started.recording || !started.error ? 200 : 503 });
}
