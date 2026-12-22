import { getCurrentUser } from "@/lib/auth";
import { getBooking, isOver, leaveEnds, notePresence } from "@/lib/bookings";
import { readyToTeach } from "@/lib/checklists";
import { recordingNow, recordingNowChecked } from "@/lib/call-recordings";

// Asked by both people's rooms every few seconds while they're in the session: it's how the site knows who's still there
// (notePresence), so a session running over goes on until the artist leaves. The call itself runs on Cloudflare
// (lib/realtime.ts). `over` tells a room still open that the session has ended, and `endedBy` who ended it by leaving
// ('artist' or 'learner', lib/bookings.ts endByLeaving), `leaveEnds` whether pressing Leave now would end it for both,
// and `recording` whether it's being recorded now: checked with Cloudflare for the artist's room, which asks for a new
// recording when one stopped by itself while they want it going (they pressed Start recording and not Stop).
export async function GET(_req: Request, ctx: RouteContext<"/api/rooms/[id]/signal">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  const b = await getBooking(id);
  if (!user || !b || (user.id !== b.user_id && user.id !== b.expert_id) || b.status !== "confirmed") {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  // Still here: once the room has closed, checking in doesn't open it again.
  const over = isOver(b);
  const artist = user.id === b.expert_id;
  // An artist counts as in the room only once they've said they're ready, as for joining (the join route): checking in
  // here without it doesn't mark them as having come (logic audit 2026-12-18).
  if (!over && (!artist || await readyToTeach(id))) await notePresence(id, artist ? "expert" : "user");
  const recording = artist && !over ? await recordingNowChecked(id) : await recordingNow(id);
  return Response.json({ over, endedBy: b.ended_by, leaveEnds: leaveEnds(b), recording }, { headers: { "Cache-Control": "no-store" } });
}
