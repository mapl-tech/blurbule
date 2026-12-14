import { timingSafeEqual } from "node:crypto";
import { runScheduledJobs } from "@/lib/scheduled";

/**
 * The scheduled jobs (lib/scheduled.ts), opened every 5 minutes by Netlify's timer (netlify/functions/scheduled-jobs.mts)
 * with the header "Authorization: Bearer <CRON_SECRET>". Without CRON_SECRET set, it's switched off, and visits to the
 * site run the jobs instead.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return new Response("Not allowed", { status: 401 });
  }
  return Response.json(await runScheduledJobs("timer"), { headers: { "cache-control": "no-store" } });
}
