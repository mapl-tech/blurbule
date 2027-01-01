import "server-only";
import { all, one, run, newId, nowIso, tx } from "./db";
import { deleteFile, removeStored } from "./files";
import { HLS_MIME } from "./storage-keys";
import { reviewAgain } from "./studio";
import { notifyLookVideo } from "./notifications";
import { bindUploadTick } from "./checklists";
import { deleteReplacedVideo, giveFixToBuyers, keepVideoForBuyers, newVideoIsFix } from "./snapshots";
import { getSetting, setSetting } from "./settings";
import { mailTeamAlert } from "./mails";
import { timeUp } from "./job-runs";
import { TEAM_ZONE, formatInZone } from "./zones";

// ---------------------------------------------------------------------------------------------
// The queue of tutorial videos waiting to be made ready to watch. The site itself doesn't touch the video: our video
// worker, a program on a computer of its own with ffmpeg (worker/video-worker.ts), takes each new upload from this
// queue, compresses it (500 MB or less) into 6-second pieces for streaming, and puts them in storage. Then it marks the
// job "encoded" (or "rejected", saying why) and tells the site, which finishes it here: the look gets its new video,
// the old one and the upload are deleted, and the artist is told. Session recordings are made ready by the same
// worker, which needs nothing from the site for them.
// ---------------------------------------------------------------------------------------------

const GENERIC_ERROR = "We couldn’t process that video. Export it again as an MP4 or MOV file and upload it.";
/** The worker says it's alive this often while it works on a job; a job silent for longer than this is taken again. */
const SILENT_MS = 10 * 60_000;
/** Where the worker records when it last looked for work (worker/video-worker.ts). */
export const WORKER_SEEN = "video_worker_seen_at";

export type VideoJob = {
  id: string;
  look_id: string;
  source_file: string | null;
  status: "queued" | "running" | "encoded" | "rejected" | "done" | "failed" | "cancelled";
  attempts: number;
  progress: number | null;
  error: string | null;
  seconds_hint: number | null;
  in_bytes: number | null;
  out_bytes: number | null;
  out_seconds: number | null;
  output_file: string | null;
  output_path: string | null;
  heartbeat_at: string | null;
  created_at: string;
  finished_at: string | null;
};

/** The latest processing of a look's video, if there's been one: what the look's page shows its artist. */
export async function latestVideoJob(lookId: string) {
  return await one<VideoJob>("SELECT * FROM video_jobs WHERE look_id = ? ORDER BY created_at DESC, seq DESC LIMIT 1", lookId);
}

/**
 * What a look's page tells its artist about the video: how far a new one has got while it's compressed, or why the
 * last upload couldn't be used (for two weeks, or until the next upload).
 */
export async function videoJobState(lookId: string): Promise<{ processing: { progress: number | null } | null; failed: string | null }> {
  const job = await latestVideoJob(lookId);
  if (job?.status === "queued" || job?.status === "running" || job?.status === "encoded") {
    return { processing: { progress: job.status === "running" ? job.progress : job.status === "encoded" ? 1 : null }, failed: null };
  }
  const recent = job?.finished_at && Date.now() - Date.parse(job.finished_at) < 14 * 86_400_000;
  const failed = job?.status === "failed" || job?.status === "rejected";
  return { processing: null, failed: failed && recent ? job.error || GENERIC_ERROR : null };
}

/**
 * A new upload for a look takes its turn. One still waiting, or being processed, for the same look gives way to it:
 * the worker notices within seconds and stops.
 */
export async function queueVideo(lookId: string, sourceFileId: string, secondsHint: number | null) {
  for (const j of await all<{ id: string; source_file: string | null }>(
    "SELECT id, source_file FROM video_jobs WHERE look_id = ? AND status IN ('queued','running')",
    lookId,
  )) {
    await run("UPDATE video_jobs SET status = 'cancelled', finished_at = ? WHERE id = ? AND status IN ('queued','running')", nowIso(), j.id);
    await deleteFile(j.source_file);
  }
  await run(
    "INSERT INTO video_jobs (id, look_id, source_file, seconds_hint) VALUES (?, ?, ?, ?)",
    newId(), lookId, sourceFileId, secondsHint && secondsHint > 0 ? Math.round(secondsHint) : null,
  );
}

/**
 * Finishes what the worker has done (the worker asks for this as soon as it's done, through /api/video-jobs, and the
 * scheduled jobs do it every 5 minutes too): ready videos go to their looks, unusable ones are explained to their
 * artists. A job the worker went silent on (its computer stopped, say) goes back in the queue, or fails after three
 * tries. Our team is emailed when videos are waiting and the worker hasn't been seen for half an hour.
 *
 * With `only`, just that look's finished job (its artist's page asking, api/looks/[id]/video), and nothing else.
 */
export async function settleVideoJobs(only?: { lookId: string }): Promise<{ done: number; failed: number }> {
  let done = 0;
  let failed = 0;
  const finished = only
    ? await all<VideoJob>("SELECT * FROM video_jobs WHERE status IN ('encoded','rejected') AND look_id = ? ORDER BY created_at, seq", only.lookId)
    : await all<VideoJob>("SELECT * FROM video_jobs WHERE status IN ('encoded','rejected') ORDER BY created_at, seq");
  for (const job of finished) {
    if (timeUp()) break;
    try {
      if (job.status === "encoded") {
        if (await finish(job)) done++;
      } else if (await fail(job, job.error || GENERIC_ERROR)) failed++;
    } catch (err) {
      console.error(`[video] Couldn't finish video job ${job.id}.`, err);
    }
  }
  if (only) return { done, failed };
  const silent = new Date(Date.now() - SILENT_MS).toISOString();
  for (const job of await all<VideoJob>("SELECT * FROM video_jobs WHERE status = 'running' AND COALESCE(heartbeat_at, started_at) < ?", silent)) {
    if (job.attempts >= 3) {
      if (await fail(job, GENERIC_ERROR, "running")) failed++;
    } else {
      await run("UPDATE video_jobs SET status = 'queued', progress = NULL WHERE id = ? AND status = 'running' AND COALESCE(heartbeat_at, started_at) < ?", job.id, silent);
    }
  }
  await alertIfWorkerAway().catch((err) => console.error("[video] Couldn't check on the video worker.", err));
  return { done, failed };
}

/**
 * The new video takes its look's place, and the upload is deleted. The one it replaces stays for learners who bought it,
 * with its step times and captions (lib/snapshots.ts; the user, 2026-12-17: "Existing learners retain their original
 * video"), and is deleted once none has it. The look's captions start again for the new video, and its step times wait
 * to be checked against it ("Require timestamps to match the new video and replace captions if provided"). False if
 * another call finished it first.
 */
async function finish(job: VideoJob): Promise<boolean> {
  const look = await one<{ video_file: string | null; expert_id: string; deleted_at: string | null }>("SELECT video_file, expert_id, deleted_at FROM looks WHERE id = ?", job.look_id);
  if (!look || look.deleted_at || !job.output_file || !job.output_path) {
    // The look was deleted while its video was being processed (gone, or kept for its buyers, who keep the video they
    // bought), or the worker left out where it put it.
    const claimed = await run("UPDATE video_jobs SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'encoded'", nowIso(), job.id);
    if (claimed.changes && job.output_path) await removeStored({ id: job.output_file ?? "", kind: "video", path: job.output_path, mime: HLS_MIME });
    if (claimed.changes) await deleteFile(job.source_file);
    return false;
  }
  const outputFile = job.output_file;
  // The video it replaces, if any: learners who bought it keep it, unless this one is a fix our team asked for, which
  // they get instead (lib/snapshots.ts).
  const replaced = look.video_file && look.video_file !== outputFile ? look.video_file : null;
  const fix = !!replaced && (await newVideoIsFix(job.look_id));
  // Kept for a fix too (logic audit 2026-12-18, #7): its record (look_videos) is what keeps the video the learner
  // bought stored while their report or dispute is open (snapshots.videoInUse), though buyers then watch the fix.
  if (replaced) await keepVideoForBuyers(job.look_id);
  const finished = await tx(async () => {
    const claimed = await run("UPDATE video_jobs SET status = 'done', progress = 1, finished_at = ? WHERE id = ? AND status = 'encoded'", nowIso(), job.id);
    if (!claimed.changes) return false;
    await run(
      "INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, 'video', ?, ?, ?)",
      outputFile, look.expert_id, job.output_path, HLS_MIME, job.out_bytes ?? 0,
    );
    const seconds = job.out_seconds ?? job.seconds_hint;
    // A new video has no captions until they're added again, and its step times wait to be checked against it
    // (lib/snapshots.ts chaptersToCheck): if no video was noted for them, they were made for the one it replaces.
    await run(
      "UPDATE looks SET video_file = ?, video_seconds = ?, transcript = NULL, chapters_video = COALESCE(chapters_video, ?) WHERE id = ?",
      outputFile,
      seconds && seconds > 0 ? seconds : null,
      replaced,
      job.look_id,
    );
    // The checklist ticked before the upload (a look on sale), or while it was made ready (a draft), goes with the video
    // it was ticked for.
    await bindUploadTick(job.look_id, outputFile, job.created_at, job.source_file);
    return true;
  });
  if (!finished) return false;
  if (replaced) {
    // A fix also reaches learners whose report was about an older video than the one replaced (lib/snapshots.ts).
    const movedOff = fix ? await giveFixToBuyers(job.look_id, replaced, outputFile) : [replaced];
    for (const file of movedOff) await deleteReplacedVideo(file);
  }
  await deleteFile(job.source_file);
  await reviewAgain(job.look_id);
  await notifyLookVideo(job.look_id, "ready").catch((err) => console.error("[video] Couldn't tell the artist their video is ready.", err));
  return true;
}

/**
 * The video can't be used: the artist is told why, the upload is deleted and the look keeps the video it had. False if
 * another call dealt with it first.
 */
async function fail(job: VideoJob, message: string, from: "rejected" | "running" = "rejected"): Promise<boolean> {
  const claimed = await run(
    "UPDATE video_jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status = ?",
    message, nowIso(), job.id, from,
  );
  if (!claimed.changes) return false;
  await deleteFile(job.source_file);
  await notifyLookVideo(job.look_id, "failed", message).catch((err) => console.error("[video] Couldn't tell the artist their video failed.", err));
  return true;
}

/** When the worker last looked for work, if it ever has. */
export async function workerSeenAt(): Promise<string | null> {
  return await getSetting(WORKER_SEEN);
}

/** Emails our team, at most twice a day, when videos have waited half an hour and the worker hasn't been seen meanwhile. */
async function alertIfWorkerAway() {
  const halfHourAgo = new Date(Date.now() - 30 * 60_000).toISOString();
  const waiting = await one<{ n: number }>("SELECT COUNT(*) AS n FROM video_jobs WHERE status = 'queued' AND created_at < ?", halfHourAgo);
  if (!waiting?.n) return;
  const seen = await workerSeenAt();
  if (seen && seen > halfHourAgo) return;
  const last = await getSetting("video_worker_alert_at");
  if (last && Date.now() - Date.parse(last) < 12 * 3_600_000) return;
  await setSetting("video_worker_alert_at", nowIso());
  // When it was last seen, on our team's clock (Eastern), as our other emails to the team give times.
  const since = seen ? formatInZone(seen, TEAM_ZONE, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : null;
  await mailTeamAlert("Tutorial videos are waiting for the video worker", [
    `${waiting.n === 1 ? "A tutorial video has" : `${waiting.n} tutorial videos have`} waited more than half an hour to be made ready, and the video worker ${since ? `hasn’t been seen since ${since}` : "has never run"}.`,
    "Videos wait safely until it’s back. Start the video worker again on its computer (see worker/README.md).",
  ]);
}

/** Old finished entries: what was processed is kept for 90 days (the admin page counts them), then forgotten. */
export async function pruneVideoJobs() {
  await run("DELETE FROM video_jobs WHERE status IN ('done','failed','cancelled') AND finished_at < ?", new Date(Date.now() - 90 * 86_400_000).toISOString());
}
