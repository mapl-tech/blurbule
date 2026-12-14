import "server-only";
import { all, run } from "./db";
import { deleteFace } from "./queries";
import type { Side } from "./sides";
import { FACE_DATA_YEARS } from "./legal";
import { CONFIRM_DAYS } from "./newsletter";
import { runMoneyJobs, runScheduledJobs } from "./scheduled";
import { sweepUploads } from "./uploads";
import { pruneVideoJobs } from "./video-jobs";
import { alertIfDiskLow } from "./storage-report";

/** When each part last ran: kept on globalThis, so it holds even if this module is loaded more than once. */
const shared = globalThis as typeof globalThis & { __blurbuleHousekeeping?: { all: number; money: number } };

/**
 * Clears out what has served its purpose, at most every 6 hours: expired log-ins, old email links, old attempt
 * records, newsletter sign-ups never confirmed, the connection details of live sessions that ended over a day ago
 * (they hold IP addresses), and the face data of anyone who hasn't been here for FACE_DATA_YEARS (their account
 * stays; matching starts again when they add new photos), video uploads nobody has carried on for a day, and old
 * entries from the video processing queue. Our team is emailed if the disk is nearly full. Then the scheduled jobs, in
 * case nothing else runs them.
 */
export async function housekeeping() {
  const last = (shared.__blurbuleHousekeeping ??= { all: 0, money: 0 });
  // Bookings and payments can't wait 6 hours: no-shows, reminders and payouts, every 10 minutes (scheduled.runMoneyJobs).
  if (Date.now() - last.money >= 10 * 60_000) {
    last.money = Date.now();
    runMoneyJobs().catch((err) => console.error("[scheduled jobs]", err));
  }
  if (Date.now() - last.all < 6 * 3_600_000) return;
  last.all = Date.now();
  const now = new Date();
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  await run("DELETE FROM sessions WHERE expires_at < ?", now.toISOString());
  await run("DELETE FROM email_tokens WHERE expires_at < ? OR used_at < ?", ago(7 * 86_400_000), ago(7 * 86_400_000));
  // Changes nobody confirmed go once their link has expired (what they held with them); used ones after a week.
  await run("DELETE FROM confirmations WHERE (used_at IS NULL AND expires_at < ?) OR used_at < ?", now.toISOString(), ago(7 * 86_400_000));
  await run("DELETE FROM attempts WHERE created_at < ?", ago(86_400_000));
  await run("DELETE FROM newsletter_subscribers WHERE status = 'pending' AND created_at < ?", ago(CONFIRM_DAYS * 86_400_000));
  await run("DELETE FROM signals WHERE booking_id IN (SELECT id FROM bookings WHERE ends_at < ?)", ago(86_400_000));

  const cutoff = new Date(now);
  cutoff.setFullYear(cutoff.getFullYear() - FACE_DATA_YEARS);
  const stale = await all<{ user_id: string; side: Side }>(
    `SELECT f.user_id, f.side
       FROM face_profiles f JOIN users u ON u.id = f.user_id
      WHERE COALESCE(u.last_seen_at, u.created_at) < ?`,
    cutoff.toISOString(),
  );
  // Each face with its photos, and any other bare-face photos they uploaded (earlier retakes).
  for (const p of stale) await deleteFace(p.user_id, p.side);

  try {
    await sweepUploads();
    await pruneVideoJobs();
  } catch (err) {
    console.error("[housekeeping] Clearing old uploads failed.", err);
  }
  alertIfDiskLow().catch((err) => console.error("[housekeeping] Couldn't check the disk.", err));

  runScheduledJobs().catch((err) => console.error("[scheduled jobs]", err));
}
