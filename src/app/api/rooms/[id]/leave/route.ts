import { getCurrentUser } from "@/lib/auth";
import { endByLeaving, getBooking } from "@/lib/bookings";

// The Leave button in the session room (VideoRoom), once they've said they want to end it: the session ends for both of
// them now (the user, 2026-12-19: "the call is open when one person joins and ends when either deliberately leaves").
// Only once it has started, and the other person has been in the room or their minutes to join are over
// (lib/bookings.ts leaveEnds). Before that, leaving is only stepping out, and `ended` comes back false: they can come
// back in. A dropped connection never comes here.
export async function POST(_req: Request, ctx: RouteContext<"/api/rooms/[id]/leave">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  const b = await getBooking(id);
  if (!user || !b || (user.id !== b.user_id && user.id !== b.expert_id)) return Response.json({ error: "Not found" }, { status: 404 });
  const ended = await endByLeaving(b, user.id === b.expert_id ? "artist" : "learner");
  return Response.json({ ended }, { headers: { "Cache-Control": "no-store" } });
}
