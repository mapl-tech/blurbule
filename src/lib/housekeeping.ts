import "server-only";
import { runScheduledJobs } from "./scheduled";

/** When this copy of the site last looked: kept on globalThis, so it holds even if this module is loaded more than once. */
const shared = globalThis as typeof globalThis & { __blurbuleHousekeeping?: number };

/**
 * Run after a signed-in visit (lib/auth.ts), at most once a minute on each copy of the site: the scheduled jobs, where no
 * timer runs them or the timer has gone silent (lib/scheduled.ts). Whose turn it is, the database decides, so visits
 * to several copies at once run each job once (lib/job-runs.ts).
 */
export async function housekeeping() {
  if (Date.now() - (shared.__blurbuleHousekeeping ?? 0) < 60_000) return;
  shared.__blurbuleHousekeeping = Date.now();
  try {
    await runScheduledJobs("visits");
  } catch (err) {
    console.error("[scheduled jobs]", err);
  }
}
