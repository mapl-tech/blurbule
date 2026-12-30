import { getCurrentUser } from "@/lib/auth";
import { captionLines, webVtt } from "@/lib/captions";
import { getLook } from "@/lib/queries";

// The look's transcript as WebVTT captions, for the video player's captions menu. Only for people who can watch the
// video: the artist, an admin, or a learner who unlocked the look, who gets the captions of the video they bought (it
// may have been replaced since: lib/snapshots.ts tutorialFor).
export async function GET(_req: Request, ctx: RouteContext<"/api/looks/[id]/captions">) {
  const { id } = await ctx.params;
  const viewer = await getCurrentUser();
  const look = await getLook(id);
  const lines = await captionLines(look, viewer);
  if (!lines) return new Response("Not found", { status: 404 });

  return new Response(webVtt(lines), {
    headers: { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
