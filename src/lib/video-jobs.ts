import "server-only";
import { mkdirSync, renameSync, rmSync, statfsSync } from "node:fs";
import { all, one, run, newId, nowIso, tx } from "./db";
import { STORAGE_DIR, absolutePath, deleteFile, getFile } from "./files";
import { RECORDING_PLAN, encodeVideo, ffmpegAvailable, probeVideo } from "./video-encode";
import { LENGTH_GRACE_SECONDS, VIDEO_LIMITS } from "./video-limits";
import { stripVideoMetadata } from "./video-metadata";
import { reviewAgain } from "./studio";
import { notifyLookVideo } from "./notifications";
import { bindUploadTick } from "./checklists";

// ---------------------------------------------------------------------------------------------
// The queue of tutorial videos waiting to be compressed (video-encode.ts), one at a time, on this server. A look keeps the
// video it has until its new one is ready; then the new one takes its place and the old one and the upload are
// deleted. Whatever was running when the server stopped starts again when it's back (instrumentation.ts).
// Session recordings our team has checked are made smaller in the same queue, after any tutorial videos waiting.
// ---------------------------------------------------------------------------------------------

/** Where a video is compressed before it's moved into place. Emptied when the queue restarts. */
export const WORK_DIR = `${STORAGE_DIR}/.work`;
/** Free disk space always kept back while videos are compressed. */
const SPARE_BYTES = 2 * 1024 ** 3;
/** How long a job waits before trying again when the disk is too full to work. */
const WAIT_MS = 15 * 60_000;
const GENERIC_ERROR = "We couldn’t process that video. Export it again as an MP4 or MOV file and upload it.";

declare global {
  var __mmuVideoWorker: Promise<void> | undefined;
  var __mmuVideoCurrent: { kind: "look" | "recording"; jobId: string; lookId: string; stop: AbortController } | undefined;
  var __mmuVideoResumed: boolean | undefined;
}

export type VideoJob = {
  id: string;
  look_id: string;
  source_file: string | null;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  attempts: number;
  progress: number | null;
  error: string | null;
  seconds_hint: number | null;
  created_at: string;
  finished_at: string | null;
};

/** Free space on the disk that holds the uploads, in bytes. */
export function freeBytes() {
  mkdirSync(STORAGE_DIR, { recursive: true });
  const disk = statfsSync(STORAGE_DIR);
  return Number(disk.bavail) * Number(disk.bsize);
}

/** The latest processing of a look's video, if there's been one: what the look's page shows its artist. */
export async function latestVideoJob(lookId: string) {
  return await one<VideoJob>("SELECT * FROM video_jobs WHERE look_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", lookId);
}

/**
 * What a look's page tells its artist about the video: how far a new one has got while it's compressed, or why the
 * last upload couldn't be used (for two weeks, or until the next upload).
 */
export async function videoJobState(lookId: string): Promise<{ processing: { progress: number | null } | null; failed: string | null }> {
  const job = await latestVideoJob(lookId);
  if (job?.status === "queued" || job?.status === "running") {
    return { processing: { progress: job.status === "running" ? job.progress : null }, failed: null };
  }
  const recent = job?.finished_at && Date.now() - Date.parse(job.finished_at) < 14 * 86_400_000;
  return { processing: null, failed: job?.status === "failed" && recent ? job.error || GENERIC_ERROR : null };
}

/** A new upload for a look takes its turn. One still waiting, or being processed, for the same look gives way to it. */
export async function queueVideo(lookId: string, sourceFileId: string, secondsHint: number | null) {
  for (const j of await all<{ id: string; source_file: string | null }>("SELECT id, source_file FROM video_jobs WHERE look_id = ? AND status = 'queued'", lookId)) {
    await run("UPDATE video_jobs SET status = 'cancelled', finished_at = ? WHERE id = ?", nowIso(), j.id);
    await deleteFile(j.source_file);
  }
  // A recording being made smaller gives way too, and starts again once the new upload is done: artists are waiting.
  const current = globalThis.__mmuVideoCurrent;
  if (current && (current.lookId === lookId || current.kind === "recording")) current.stop.abort();
  await run(
    "INSERT INTO video_jobs (id, look_id, source_file, seconds_hint) VALUES (?, ?, ?, ?)",
    newId(), lookId, sourceFileId, secondsHint && secondsHint > 0 ? Math.round(secondsHint) : null,
  );
  kickVideoJobs();
}

const nextJob = async () =>
  await one<VideoJob>(
    "SELECT * FROM video_jobs WHERE status = 'queued' AND (run_after IS NULL OR run_after <= ?) ORDER BY created_at, rowid LIMIT 1",
    nowIso(),
  );

/**
 * Starts working through the queue, unless that's already happening. The first time on each server, it starts by
 * picking up after a restart: a job that was being processed when the server stopped goes back in the queue (ffmpeg
 * stopped with it), unless it has been tried three times already, and half-made files are cleared away.
 */
export function kickVideoJobs() {
  if (globalThis.__mmuVideoWorker) return;
  let stalled = false;
  globalThis.__mmuVideoWorker = (async () => {
    if (!globalThis.__mmuVideoResumed) {
      globalThis.__mmuVideoResumed = true;
      for (const job of await all<VideoJob>("SELECT * FROM video_jobs WHERE status = 'running' AND attempts >= 3")) await fail(job, GENERIC_ERROR);
      await run("UPDATE video_jobs SET status = 'queued', progress = NULL WHERE status = 'running'");
      rmSync(WORK_DIR, { recursive: true, force: true });
    }
    for (;;) {
      const job = await nextJob();
      if (job) {
        try {
          await processJob(job);
        } catch (err) {
          console.error(`[video] Processing job ${job.id} went wrong.`, err);
          await fail(job, GENERIC_ERROR);
        }
        continue;
      }
      const recording = await nextRecording();
      if (!recording) break;
      try {
        if (!(await shrinkRecording(recording))) {
          // No ffmpeg here: recordings stay as they are until there is.
          stalled = true;
          break;
        }
      } catch (err) {
        console.error(`[video] Making recording ${recording.file_id} smaller went wrong.`, err);
        await run("UPDATE recordings SET shrink_attempts = shrink_attempts + 1 WHERE file_id = ?", recording.file_id);
      }
    }
  })().finally(async () => {
    globalThis.__mmuVideoWorker = undefined;
    // A job, or a checked recording, that arrived just as the queue emptied.
    if (await nextJob() || (!stalled && await nextRecording())) kickVideoJobs();
  });
}

async function processJob(job: VideoJob) {
  const look = await one<{ id: string; expert_id: string }>("SELECT id, expert_id FROM looks WHERE id = ?", job.look_id);
  const source = await getFile(job.source_file);
  if (!look || !source) {
    await run("UPDATE video_jobs SET status = 'cancelled', finished_at = ? WHERE id = ?", nowIso(), job.id);
    await deleteFile(job.source_file);
    return;
  }
  // Room to work in: the compressed copy is at most 500 MB, with some spare. Otherwise it waits and tries again.
  if (freeBytes() < VIDEO_LIMITS.storedBytes + SPARE_BYTES) {
    console.error("[video] Not enough free disk space to process a video. It will try again in 15 minutes.");
    await run("UPDATE video_jobs SET run_after = ? WHERE id = ?", new Date(Date.now() + WAIT_MS).toISOString(), job.id);
    setTimeout(kickVideoJobs, WAIT_MS + 1000).unref();
    return;
  }
  // Claimed, so no other worker takes it too.
  const claimed = await run(
    "UPDATE video_jobs SET status = 'running', attempts = attempts + 1, started_at = ?, progress = 0, run_after = NULL WHERE id = ? AND status = 'queued'",
    nowIso(), job.id,
  );
  if (!Number(claimed.changes)) return;
  const input = absolutePath(source);

  if (!(await ffmpegAvailable())) {
    // No ffmpeg here (FFMPEG_PATH set wrong, say): an upload small enough is kept as it came, less where and on what
    // it was filmed. A bigger one can't be kept.
    console.error("[video] ffmpeg isn't available, so videos can't be compressed. Check FFMPEG_PATH or the ffmpeg-static install.");
    if (source.size > VIDEO_LIMITS.storedBytes) {
      return fail(job, "Videos over 500 MB can’t be processed just now. Please try again later, or upload a smaller file.");
    }
    stripVideoMetadata(input);
    return finish(job, source.id, job.seconds_hint);
  }

  const probe = await probeVideo(input);
  if (!probe) return fail(job, "That file doesn’t have a video we can read. Export it as an MP4 or MOV file and upload it again.");
  if (probe.seconds > VIDEO_LIMITS.seconds + LENGTH_GRACE_SECONDS) {
    return fail(job, `That video is ${Math.round(probe.seconds / 60)} minutes long. Tutorials can be up to 45 minutes, so trim it and upload it again.`);
  }

  mkdirSync(WORK_DIR, { recursive: true });
  const output = `${WORK_DIR}/${job.id}.mp4`;
  const stop = new AbortController();
  globalThis.__mmuVideoCurrent = { kind: "look", jobId: job.id, lookId: look.id, stop };
  try {
    let saved = 0;
    const onProgress = (share: number) => {
      if (Date.now() - saved < 2000) return;
      saved = Date.now();
      // Only a progress bar: the next one is two seconds away, so a failed write is just logged.
      run("UPDATE video_jobs SET progress = ? WHERE id = ?", Math.min(0.99, share), job.id).catch((err) =>
        console.error(`[video] Couldn't save job ${job.id}'s progress.`, err),
      );
    };
    let made = await encodeVideo(input, output, probe, { signal: stop.signal, onProgress });
    // Very rarely one comes out over 500 MB anyway: once more, a little smaller.
    if (made.ok && made.bytes > VIDEO_LIMITS.storedBytes) made = await encodeVideo(input, output, probe, { squeeze: 0.8, signal: stop.signal, onProgress });
    if (!made.ok || made.bytes > VIDEO_LIMITS.storedBytes) {
      rmSync(output, { force: true });
      if (!made.ok && made.aborted) {
        // A newer upload for the same look took over.
        await run("UPDATE video_jobs SET status = 'cancelled', finished_at = ? WHERE id = ?", nowIso(), job.id);
        await deleteFile(source.id);
        return;
      }
      if (!made.ok) console.error(`[video] ffmpeg couldn't process job ${job.id}:\n${made.detail}`);
      return fail(job, made.ok ? "That video couldn’t be made small enough. Try a shorter video." : GENERIC_ERROR);
    }
    const id = newId();
    const rel = `${look.expert_id}/video/${id}.mp4`;
    mkdirSync(`${STORAGE_DIR}/${look.expert_id}/video`, { recursive: true });
    renameSync(output, `${STORAGE_DIR}/${rel}`);
    await run("INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, 'video', ?, 'video/mp4', ?)", id, look.expert_id, rel, made.bytes);
    await run("UPDATE video_jobs SET in_bytes = ?, out_bytes = ? WHERE id = ?", source.size, made.bytes, job.id);
    await finish(job, id, Math.round(probe.seconds));
    await deleteFile(source.id);
  } finally {
    if (globalThis.__mmuVideoCurrent?.jobId === job.id) globalThis.__mmuVideoCurrent = undefined;
  }
}

/** The new video takes its look's place; the one it replaces is deleted, and our team checks the look again. */
async function finish(job: VideoJob, fileId: string, seconds: number | null) {
  const look = await one<{ video_file: string | null }>("SELECT video_file FROM looks WHERE id = ?", job.look_id);
  if (!look) {
    // The look was deleted while its video was being processed.
    await deleteFile(fileId);
    return;
  }
  await tx(async () => {
    await run("UPDATE looks SET video_file = ?, video_seconds = ? WHERE id = ?", fileId, seconds && seconds > 0 ? seconds : null, job.look_id);
    await run("UPDATE video_jobs SET status = 'done', progress = 1, finished_at = ? WHERE id = ?", nowIso(), job.id);
    // The checklist ticked before the upload (a look on sale) goes with the video it was ticked for.
    await bindUploadTick(job.look_id, fileId, job.created_at);
  });
  if (look.video_file && look.video_file !== fileId) await deleteFile(look.video_file);
  await reviewAgain(job.look_id);
  await notifyLookVideo(job.look_id, "ready").catch((err) => console.error("[video] Couldn't tell the artist their video is ready.", err));
}

/** The video can't be used: the artist is told why, the upload is deleted and the look keeps the video it had. */
async function fail(job: VideoJob, message: string) {
  await run("UPDATE video_jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?", message, nowIso(), job.id);
  await deleteFile(job.source_file);
  await notifyLookVideo(job.look_id, "failed", message).catch((err) => console.error("[video] Couldn't tell the artist their video failed.", err));
}

type CheckedRecording = { file_id: string; booking_id: string };

/** The next part of a checked session recording still to be made smaller, oldest check first. */
const nextRecording = async () =>
  await one<CheckedRecording>(
    `SELECT r.file_id, r.booking_id
       FROM recordings r JOIN bookings b ON b.id = r.booking_id
      WHERE b.recording_checked_at IS NOT NULL AND r.shrunk_at IS NULL AND r.shrink_attempts < 3
        AND (r.shrink_after IS NULL OR r.shrink_after <= ?)
      ORDER BY b.recording_checked_at, r.created_at LIMIT 1`,
    nowIso(),
  );

/**
 * Makes one part of a session recording smaller, once our team has checked it (bookings.releaseSessionPay; the user,
 * 2026-12-12): an MP4 about half the size, which every browser plays, Safari included, and can skip through. It takes
 * the old file's place under a new id, so nobody's player gets a mix of the two, and the old file is deleted. One that
 * wouldn't get much smaller stays as it is. False when there's no ffmpeg here, so recordings wait as they are.
 */
async function shrinkRecording(rec: CheckedRecording): Promise<boolean> {
  if (!(await ffmpegAvailable())) return false;
  const file = await getFile(rec.file_id);
  const giveUp = async () => await run("UPDATE recordings SET shrink_attempts = 3 WHERE file_id = ?", rec.file_id);
  if (!file || !file.size) {
    await giveUp();
    return true;
  }
  if (freeBytes() < file.size + SPARE_BYTES) {
    await run("UPDATE recordings SET shrink_after = ? WHERE file_id = ?", new Date(Date.now() + WAIT_MS).toISOString(), rec.file_id);
    setTimeout(kickVideoJobs, WAIT_MS + 1000).unref();
    return true;
  }
  const input = absolutePath(file);
  const probe = await probeVideo(input);
  if (!probe) {
    console.error(`[video] Recording ${rec.file_id} has no video ffmpeg can read, so it stays as it is.`);
    await giveUp();
    return true;
  }

  mkdirSync(WORK_DIR, { recursive: true });
  const output = `${WORK_DIR}/recording-${rec.file_id}.mp4`;
  const stop = new AbortController();
  globalThis.__mmuVideoCurrent = { kind: "recording", jobId: rec.file_id, lookId: "", stop };
  try {
    const made = await encodeVideo(input, output, probe, { plan: RECORDING_PLAN, signal: stop.signal });
    if (!made.ok) {
      rmSync(output, { force: true });
      // An artist's upload went first (queueVideo); this one starts again after it.
      if (made.aborted) return true;
      console.error(`[video] ffmpeg couldn't make recording ${rec.file_id} smaller:\n${made.detail}`);
      await run("UPDATE recordings SET shrink_attempts = shrink_attempts + 1 WHERE file_id = ?", rec.file_id);
      return true;
    }
    if (made.bytes > file.size * 0.85) {
      rmSync(output, { force: true });
      await run("UPDATE recordings SET shrunk_at = ? WHERE file_id = ?", nowIso(), rec.file_id);
      return true;
    }
    const id = newId();
    const dir = `${file.owner_id}/recording`;
    const rel = `${dir}/${rec.booking_id}-${id}.mp4`;
    mkdirSync(`${STORAGE_DIR}/${dir}`, { recursive: true });
    renameSync(output, `${STORAGE_DIR}/${rel}`);
    const swapped = await tx(async () => {
      // Still there as it was? Its learner may have deleted their account meanwhile.
      if (!await one("SELECT 1 FROM recordings r JOIN files f ON f.id = r.file_id WHERE r.file_id = ? AND f.size = ?", rec.file_id, file.size)) return false;
      await run("INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, 'recording', ?, 'video/mp4', ?)", id, file.owner_id, rel, made.bytes);
      await run("UPDATE recordings SET file_id = ?, shrunk_at = ?, original_size = ? WHERE file_id = ?", id, nowIso(), file.size, rec.file_id);
      await run("UPDATE bookings SET recording_file = ? WHERE recording_file = ?", id, rec.file_id);
      return true;
    });
    if (!swapped) {
      rmSync(`${STORAGE_DIR}/${rel}`, { force: true });
      return true;
    }
    await deleteFile(rec.file_id);
    return true;
  } finally {
    if (globalThis.__mmuVideoCurrent?.jobId === rec.file_id) globalThis.__mmuVideoCurrent = undefined;
  }
}

/** Old finished entries: what was processed is kept for 90 days (the admin page counts them), then forgotten. */
export async function pruneVideoJobs() {
  await run("DELETE FROM video_jobs WHERE status IN ('done','failed','cancelled') AND finished_at < ?", new Date(Date.now() - 90 * 86_400_000).toISOString());
}
