import { timingSafeEqual } from "node:crypto";
import { runScheduledJobs } from "@/lib/scheduled";

/**
 * The scheduled jobs, for a scheduler to open every hour with the header "Authorization: Bearer <CRON_SECRET>" (Vercel
 * Cron sends it by itself). Without CRON_SECRET set, it's switched off.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return new Response("Not allowed", { status: 401 });
  }
  return Response.json(await runScheduledJobs());
}
