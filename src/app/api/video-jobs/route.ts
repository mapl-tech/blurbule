import { timingSafeEqual } from "node:crypto";
import { withTimeLimit } from "@/lib/job-runs";
import { settleVideoJobs } from "@/lib/video-jobs";

/**
 * The video worker (worker/video-worker.ts) asks for this as soon as it has made a tutorial video ready, or found it
 * can't be used, with the header "Authorization: Bearer <VIDEO_WORKER_SECRET>": the site gives the look its new video,
 * or tells the artist why not, at once (lib/video-jobs.ts). The scheduled jobs do the same every few minutes anyway, so
 * nothing is lost if this call doesn't arrive. Without VIDEO_WORKER_SECRET set, it's switched off.
 */
export async function POST(request: Request) {
  const secret = process.env.VIDEO_WORKER_SECRET;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return new Response("Not allowed", { status: 401 });
  }
  return Response.json(await withTimeLimit(25_000, () => settleVideoJobs()), { headers: { "cache-control": "no-store" } });
}
