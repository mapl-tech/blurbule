import { getCurrentUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { logEvent } from "@/lib/events";

const MILESTONES = new Set([0, 25, 50, 75, 100]);

/**
 * How far a buyer has watched a tutorial they paid for: started, then each quarter, once each per purchase and video
 * (the user, 2026-12-12: everything captured for refunds and disputes). Nobody else is recorded.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/looks/[id]/watched">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 204 });
  const percent = Number(((await req.json().catch(() => ({}))) as { percent?: unknown }).percent);
  if (!MILESTONES.has(percent)) return new Response(null, { status: 204 });
  const bought = await one<{ payment_id: string; video_file: string | null }>(
    "SELECT p.payment_id, l.video_file FROM purchases p JOIN looks l ON l.id = p.look_id WHERE p.user_id = ? AND p.look_id = ?",
    user.id, id,
  );
  if (!bought) return new Response(null, { status: 204 });
  const already = await one(
    "SELECT 1 FROM events WHERE subject = 'payment' AND subject_id = ? AND kind = 'tutorial_watched' AND json_extract(detail, '$.percent') = ? AND json_extract(detail, '$.video_file') IS ?",
    bought.payment_id, percent, bought.video_file,
  );
  if (!already) await logEvent("payment", bought.payment_id, "tutorial_watched", user.id, { percent, video_file: bought.video_file, look_id: id });
  return new Response(null, { status: 204 });
}
