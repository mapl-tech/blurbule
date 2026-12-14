import { getCurrentUser } from "@/lib/auth";
import { all, run } from "@/lib/db";
import { getBooking } from "@/lib/bookings";

// WebRTC signalling relay for 1:1 calls (offers, answers, ICE candidates). Polled by both browsers.
async function authorise(id: string) {
  const user = await getCurrentUser();
  const b = await getBooking(id);
  if (!user || !b || (user.id !== b.user_id && user.id !== b.expert_id)) return null;
  if (b.status !== "confirmed") return null;
  return user;
}

export async function GET(req: Request, ctx: RouteContext<"/api/rooms/[id]/signal">) {
  const { id } = await ctx.params;
  const user = await authorise(id);
  if (!user) return Response.json({ error: "Not found" }, { status: 404 });
  const after = Number(new URL(req.url).searchParams.get("after") ?? 0);
  const messages = await all<{ seq: number; type: string; payload: string }>(
    "SELECT seq, type, payload FROM signals WHERE booking_id = ? AND seq > ? AND from_user != ? ORDER BY seq LIMIT 200",
    id, after, user.id,
  );
  const latest = (await all<{ seq: number }>("SELECT MAX(seq) AS seq FROM signals WHERE booking_id = ?", id))[0]?.seq ?? after;
  return Response.json({ messages, latest: Math.max(after, latest ?? 0) });
}

export async function POST(req: Request, ctx: RouteContext<"/api/rooms/[id]/signal">) {
  const { id } = await ctx.params;
  const user = await authorise(id);
  if (!user) return Response.json({ error: "Not found" }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { type?: string; payload?: unknown } | null;
  if (!body?.type || !["hello", "ready", "offer", "answer", "ice", "bye"].includes(body.type)) {
    return Response.json({ error: "Bad message" }, { status: 400 });
  }
  // A session ends at its booked time: after that nobody can connect or reconnect, only say goodbye.
  if (body.type !== "bye" && Date.now() > Date.parse((await getBooking(id))!.ends_at)) {
    return Response.json({ error: "This session has ended." }, { status: 409 });
  }
  const payload = JSON.stringify(body.payload ?? null);
  if (payload.length > 100_000) return Response.json({ error: "Too large" }, { status: 413 });
  await run("INSERT INTO signals (booking_id, from_user, type, payload) VALUES (?, ?, ?, ?)", id, user.id, body.type, payload);
  return Response.json({ ok: true });
}
