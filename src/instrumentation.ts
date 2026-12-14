/**
 * Runs once when the server starts: tutorial videos waiting to be compressed, or cut off by a restart, carry on
 * (lib/video-jobs.ts). Not while the site is being built, which opens the database too.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { kickVideoJobs } = await import("./lib/video-jobs");
  // A moment after start-up, so pages are answered first.
  setTimeout(() => {
    try {
      kickVideoJobs();
    } catch (err) {
      console.error("[video] The processing queue couldn't start.", err);
    }
  }, 5000).unref();
}
