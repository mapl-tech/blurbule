import "server-only";
import { draftMonthlyRoundup } from "./blog";
import { mailAdmins, newsletterTick } from "./newsletter";

/**
 * What runs on a timer: the monthly round-up draft for the blog, then the newsletter's step (this month's issue, and
 * the next batch of sends). Called by /api/cron, which a scheduler should open hourly, and by housekeeping as a
 * fallback, so nothing stalls if the scheduler isn't set up.
 */
export async function runScheduledJobs(now = new Date()) {
  await runMoneyJobs();
  const roundup = await draftMonthlyRoundup(now);
  if (roundup) {
    await mailAdmins(
      "A new blog draft is ready to check",
      ["Last month's round-up of newly verified tutorials is waiting for you. It isn't published until you approve it."],
      { label: "Check the draft", path: "/admin/blog" },
    );
  }
  return { roundup, ...(await newsletterTick(now)) };
}

/**
 * The booking and money steps (the user, 2026-12-12): sessions someone didn't join in time and sessions that are over,
 * reminders, tutorials not fixed in time (lib/fixes.ts), then the artists' payments that are due. Each step
 * goes ahead if one before it fails. Run with the scheduled jobs, and every 10 minutes by housekeeping, so nothing waits
 * long if no scheduler is set up. Imported when run: these modules lead back to the log-in code that calls this.
 */
export function runMoneyJobs(): Promise<void> {
  // One run at a time: housekeeping, the 6-hourly jobs and /api/cron can start it together, and its steps charge cards
  // and send money. A second caller waits for the run under way. Kept on globalThis, so it holds even if this module
  // is loaded more than once.
  const shared = globalThis as typeof globalThis & { __blurbuleMoneyRun?: Promise<void> };
  if (shared.__blurbuleMoneyRun) return shared.__blurbuleMoneyRun;
  const job = moneySteps().finally(() => {
    shared.__blurbuleMoneyRun = undefined;
  });
  shared.__blurbuleMoneyRun = job;
  return job;
}

async function moneySteps() {
  const steps: [string, () => Promise<unknown>][] = [
    ["sessions and reminders", async () => (await import("./bookings")).settleBookings()],
    ["reports not fixed in time", async () => (await import("./problem-reports")).expireReportFixes()],
    ["disputes not fixed in time", async () => (await import("./disputes")).expireDisputeFixes()],
    // What needs our team, as reminders: the site doesn't decide for us (the user, 2026-12-13).
    ["reminders for our team", async () => (await import("./team-reminders")).remindTeam()],
    ["payouts", async () => (await import("./payouts")).releaseDuePayouts()],
    ["disputes waiting on a payout", async () => (await import("./disputes")).finishDisputeRecoveries()],
    ["payment details", async () => (await import("./payment-issues")).checkPaymentDetails()],
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (err) {
      console.error(`[scheduled jobs] ${name} failed.`, err);
    }
  }
}
