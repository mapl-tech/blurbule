import { getCurrentUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { withTimeLimit } from "@/lib/job-runs";
import { latestVideoJob, settleVideoJobs, videoJobState } from "@/lib/video-jobs";

const NO_STORE = { "cache-control": "private, no-store" };

/**
 * How a look's new video is getting on, for its artist's page while our video worker makes it ready: the page asks
 * every few seconds (StudioForms VideoUploader) and is drawn again only once the video is ready or couldn't be used,
 * so waiting costs a small answer each time rather than the whole page.
 *
 * A video the worker has finished but the site hasn't taken in yet (the worker's call to /api/video-jobs didn't
 * arrive) is taken in here, so its artist isn't left waiting for the scheduled jobs.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/looks/[id]/video">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  const look = user ? await one<{ expert_id: string }>("SELECT expert_id FROM looks WHERE id = ?", id) : undefined;
  if (!user || !look || look.expert_id !== user.id) return new Response("Not found", { status: 404, headers: NO_STORE });
  const status = (await latestVideoJob(id))?.status;
  if (status === "encoded" || status === "rejected") {
    await withTimeLimit(20_000, () => settleVideoJobs({ lookId: id })).catch((err) => console.error(`[video] Couldn't finish look ${id}'s video.`, err));
  }
  return Response.json(await videoJobState(id), { headers: NO_STORE });
}
