import "server-only";
import { all, run } from "./db";
import { deleteFace } from "./queries";
import { FACE_DATA_YEARS } from "./legal";
import { CONFIRM_DAYS } from "./newsletter";
import { timeUp } from "./job-runs";
import { sweepUploads } from "./uploads";
import { pruneVideoJobs } from "./video-jobs";
import { sweepStorage } from "./storage-sweep";
import { pruneSnapshots } from "./snapshots";

/** How long a contact message is kept (the Privacy Policy, "How long we keep it"). */
export const CONTACT_MESSAGE_YEARS = 2;

/**
 * Clears out what has served its purpose, every 6 hours (lib/scheduled.ts): expired log-ins, old email links, old
 * attempt records, contact messages over CONTACT_MESSAGE_YEARS old, newsletter sign-ups never confirmed (from the form; or from a sign-up box whose account is gone), the connection details of live sessions that ended over a day
 * ago (they hold IP addresses), and the face data of anyone who hasn't been here for FACE_DATA_YEARS (their account
 * stays; matching starts again when they add new photos), video uploads nobody has carried on for a day, old
 * entries from the video processing queue, and looks kept for checkouts that never went through (lib/snapshots.ts). Then a walk through storage removes what no file owns any more and adds up
 * what's kept, for the admin page (lib/storage-sweep.ts).
 */
export async function cleanUp() {
  const now = new Date();
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  await run("DELETE FROM sessions WHERE expires_at < ?", now.toISOString());
  await run("DELETE FROM email_tokens WHERE expires_at < ? OR used_at < ?", ago(7 * 86_400_000), ago(7 * 86_400_000));
  // Changes nobody confirmed go once their link has expired (what they held with them); used ones after a week.
  await run("DELETE FROM confirmations WHERE (used_at IS NULL AND expires_at < ?) OR used_at < ?", now.toISOString(), ago(7 * 86_400_000));
  await run("DELETE FROM attempts WHERE created_at < ?", ago(86_400_000));
  // Contact messages are kept 2 years, so we can reply and follow up (the Privacy Policy; the user, 2026-12-30: "use
  // suggested").
  await run("DELETE FROM contact_messages WHERE created_at < ?", ago(CONTACT_MESSAGE_YEARS * 365.25 * 86_400_000));
  // A newsletter box ticked when signing up waits for the account's email to be confirmed, however long that takes; it
  // goes like the rest once there's no account with that address.
  await run(
    `DELETE FROM newsletter_subscribers WHERE status = 'pending' AND created_at < ?
        AND (source = 'form' OR NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(newsletter_subscribers.email) AND u.password_hash != 'deleted'))`,
    ago(CONFIRM_DAYS * 86_400_000),
  );
  await run("DELETE FROM signals WHERE booking_id IN (SELECT id FROM bookings WHERE ends_at < ?)", ago(86_400_000));

  const cutoff = new Date(now);
  cutoff.setFullYear(cutoff.getFullYear() - FACE_DATA_YEARS);
  const stale = await all<{ user_id: string }>(
    `SELECT DISTINCT f.user_id
       FROM face_profiles f JOIN users u ON u.id = f.user_id
      WHERE COALESCE(u.last_seen_at, u.created_at) < ?`,
    cutoff.toISOString(),
  );
  // Each face with its photo, which both profiles share, and any other bare-face photos they uploaded (earlier retakes).
  for (const p of stale) {
    if (timeUp()) return;
    await deleteFace(p.user_id);
  }

  try {
    await sweepUploads();
    await pruneVideoJobs();
    await pruneSnapshots();
  } catch (err) {
    console.error("[clean-up] Clearing old uploads failed.", err);
  }
  if (timeUp()) return;
  await sweepStorage().catch((err) => console.error("[clean-up] The walk through storage failed.", err));
}
