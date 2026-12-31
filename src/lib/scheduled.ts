import "server-only";
import { newsletterTick } from "./newsletter";
import { getSetting, setSetting } from "./settings";
import { runJob, withTimeLimit } from "./job-runs";

/** Who's running the scheduled jobs: the timer (Netlify opens /api/cron every 5 minutes), or visits standing in for it. */
export type JobCaller = "timer" | "visits";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** How long one run keeps starting new work (job-runs.timeUp): well inside the 30 seconds Netlify's timer waits for it. */
const TIME_LIMIT_MS = 20_000;

/** A timer is set up (CRON_SECRET, which /api/cron asks for). Without one, visits run the jobs. */
const hasTimer = () => !!process.env.CRON_SECRET;
/** When the timer last opened /api/cron. */
const TIMER_SEEN = "timer_seen_at";
/** A timer silent for this long has stopped: visits stand in for it until it's back. */
const TIMER_SILENT_MS = 30 * MINUTE;

/**
 * How long each job waits between runs. The timer runs the booking and money steps and the mail steps each time it
 * comes (every 5 minutes), and the clean-up every 6 hours. Visits run the money steps every 10 minutes, the mail
 * steps hourly and the clean-up every 6 hours.
 */
const GAP = {
  money: { timer: MINUTE, visits: 10 * MINUTE },
  mail: { timer: MINUTE, visits: HOUR },
  cleanup: { timer: 6 * HOUR, visits: 6 * HOUR },
} as const;

/** How long a claim on each job holds if its copy of the site stops half way (job-runs.claimJob). */
const HOLD = { money: 10 * MINUTE, mail: 10 * MINUTE, cleanup: 30 * MINUTE } as const;

/** For our team's pages: whether a timer is set up, when it last came, and whether it's still coming. */
export async function timerState(now = Date.now()) {
  const seenAt = await getSetting(TIMER_SEEN);
  return { set: hasTimer(), seenAt, running: hasTimer() && !!seenAt && Date.parse(seenAt) > now - TIMER_SILENT_MS };
}

/**
 * Everything that runs on a timer: the booking and money steps, the clean-up (lib/cleanup.ts), then the mail step (the
 * newsletter's). Opened every 5 minutes by Netlify's timer through
 * /api/cron (netlify/functions/scheduled-jobs.mts). Visits run it too (housekeeping), but only where there's no timer,
 * or the timer has gone silent, so nothing stalls if it isn't set up or stops. Each job runs on one copy of the site
 * at a time, when it's due (lib/job-runs.ts).
 */
export async function runScheduledJobs(from: JobCaller, now = new Date()) {
  if (from === "timer") await setSetting(TIMER_SEEN, now.toISOString());
  else if (hasTimer()) {
    const seen = await getSetting(TIMER_SEEN);
    if (seen && Date.parse(seen) > now.getTime() - TIMER_SILENT_MS) return { by: "timer" as const };
  }
  return withTimeLimit(TIME_LIMIT_MS, async () => {
    const money = await runJob("money", GAP.money[from], HOLD.money, moneySteps);
    const cleanup = await runJob("cleanup", GAP.cleanup[from], HOLD.cleanup, async () => (await import("./cleanup")).cleanUp());
    let made: Awaited<ReturnType<typeof mailSteps>> | null = null;
    const mail = await runJob("mail", GAP.mail[from], HOLD.mail, async () => {
      made = await mailSteps(now);
    });
    return { money, cleanup, mail, ...(made ?? {}) };
  });
}

/** The newsletter's step: this month's issue, and the next batch of sends. (The blog's monthly round-up of newly verified
 * tutorials stopped, the user, 2026-12-17.) Then the reminders to get started (lib/start-reminders.ts), which go ahead if
 * the newsletter's step fails. */
async function mailSteps(now: Date) {
  let made: Awaited<ReturnType<typeof newsletterTick>> = { built: null, sent: 0 };
  let failed: unknown = null;
  try {
    made = await newsletterTick(now);
  } catch (err) {
    failed = err;
  }
  const startReminders = await (await import("./start-reminders")).startRemindersTick(now).catch((err) => {
    console.error("[mail] The reminders to get started failed.", err);
    return 0;
  });
  // The newsletter's failure still counts as the mail step's, as before.
  if (failed) throw failed;
  return { ...made, startReminders };
}

/**
 * The booking and money steps (the user, 2026-12-12): sessions someone didn't join in time and sessions that are over,
 * reminders, tutorials not fixed in time (lib/fixes.ts), then the artists' payments that are due, tutorial videos the
 * video worker has finished with, and session recordings Cloudflare has saved. Each step goes ahead if one before it fails. Imported when run: these modules lead back to the log-in code that runs housekeeping.
 */
async function moneySteps() {
  const steps: [string, () => Promise<unknown>][] = [
    ["sessions and reminders", async () => (await import("./bookings")).settleBookings()],
    ["reports not fixed in time", async () => (await import("./problem-reports")).expireReportFixes()],
    ["disputes not fixed in time", async () => (await import("./disputes")).expireDisputeFixes()],
    // Refunds Stripe didn't take, and card holds it didn't confirm letting go, tried again until it does (the user,
    // 2026-12-15: "Retry by itself, email the team").
    ["refunds to try again", async () => (await import("./payments")).retryRefunds()],
    ["holds to let go again", async () => (await import("./payments")).retryReleases()],
    // Charges to artists' saved cards whose answer from Stripe was lost: what Stripe has decides (logic audit 2026-12-18, #2).
    ["card charges to check", async () => (await import("./payments")).settleCardCharges()],
    // Tutorial checkouts nobody finished within a day: closed, here and at Stripe (logic audit 2026-12-18, #11).
    ["old checkouts", async () => (await import("./payments")).expireOldCheckouts()],
    // What needs our team, as reminders: the site doesn't decide for us (the user, 2026-12-13).
    ["reminders for our team", async () => (await import("./team-reminders")).remindTeam()],
    ["payouts", async () => (await import("./payouts")).releaseDuePayouts()],
    // Wise's messages about payouts that couldn't be acted on at once (lib/wise-events.ts), tried again.
    ["messages from Wise", async () => (await import("./wise-events")).processWiseEvents()],
    // Room for more looks paid for in the iPhone app (the user, 2026-12-25): looks fitted to it when it ends or comes back.
    // Before the site's look spots (the user, 2026-12-30), so looks the app's room paid for are settled by the app's rules
    // first, and never turned into a renewal here.
    ["room paid for in the app", async () => (await import("./app-spots")).settleAppSpots()],
    // Look spots (the user, 2026-12-15 and 2026-12-18): renewals every calendar month, their reminders, and hidden looks back once paid.
    ["look spots", async () => (await import("./look-spots")).settleLookSpots()],
    ["disputes waiting on a payout", async () => (await import("./disputes")).finishDisputeRecoveries()],
    ["payment details", async () => (await import("./payment-issues")).checkPaymentDetails()],
    // Artists' cards kept after they deleted their profile, whose 120 days are up (the user, 2026-12-15).
    ["cards kept after a deleted profile", async () => (await import("./profile-delete")).forgetKeptCards()],
    // Learners' saved cards whose removal at Stripe failed when they left (lib/learner-cards.ts), tried again.
    ["saved cards of learners who left", async () => (await import("./learner-cards")).forgetLeftLearnerCards()],
    // Tutorial videos the video worker has made ready, or couldn't use (it asks the site straight away too).
    ["tutorial videos", async () => (await import("./video-jobs")).settleVideoJobs()],
    // Session recordings Cloudflare has saved, copied into our storage a few pieces at a time (lib/call-recordings.ts).
    // Last, as it takes whatever time this run has left.
    ["session recordings", async () => (await import("./call-recordings")).settleCallRecordings()],
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (err) {
      console.error(`[scheduled jobs] ${name} failed.`, err);
    }
  }
}
