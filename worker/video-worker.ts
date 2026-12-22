// Blurbule's video worker: makes tutorial videos and session recordings ready to watch. The site runs on Netlify,
// which can't run ffmpeg, so this runs on a computer of its own (a small rented server, or for now any Mac or PC that
// stays on), next to nothing but the database and storage:
//
//   npm run video-worker          (in the project folder, with the settings in .env; see worker/README.md)
//
// It looks for work every few seconds. A tutorial upload waiting in the queue (lib/video-jobs.ts) is taken, fetched
// from storage, compressed into 6-second pieces (encode.ts) and put back in storage; the job is then marked "encoded",
// or "rejected" with why, and the site is asked to finish it (/api/video-jobs): the look gets its new video, the artist
// is told. With no uploads waiting, a session recording whose session is over is joined up from the pieces the artist's
// browser sent, made ready the same way at about half the size, and swapped in for the pieces. Uploads always come first:
// a recording being made ready gives way to one and starts again after it. Last, a session recorded in parts (the
// artist started it again after a Stop, or after a dropped call) has its parts joined into one video once the session is
// over and every part is in our storage (the user, 2026-12-19: "will be one stitched video").
//
// Several workers can run at once: each job is claimed in the database first. If a worker stops part way, what it was
// doing is taken up again (by the site's scheduled jobs for uploads, by the next worker for recordings).
// Written without TypeScript-only syntax: it runs in plain Node, with --conditions=react-server so that the site's
// modules it shares (storage) load outside Next.
import { closeSync, createWriteStream, mkdirSync, openSync, readSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { SUPABASE_ROOT_CA } from "../src/lib/supabase-ca.ts";
import { abortMultipart, completeMultipart, deletePrefix, getObject, listAll, listParts, presignPart, startMultipart, storageReady } from "../src/lib/storage.ts";
import { HLS_MIME, PLAYLIST } from "../src/lib/storage-keys.ts";
import { LENGTH_GRACE_SECONDS, VIDEO_LIMITS } from "../src/lib/video-limits.ts";
import { RECORDING_PLAN, encodeHls, ffmpegAvailable, joinVideos, probeVideo } from "./encode.ts";
import { uploadPlaylist } from "./playlist.ts";

/** How often it looks for work when there's none. */
const POLL_MS = 5000;
/** How often it says it's alive while working on a tutorial video (the site retakes a job silent for 10 minutes). */
const HEARTBEAT_MS = 5000;
/** How often it records that it's running, for the admin page. */
const SEEN_MS = 60_000;
/** How long a claim on a recording holds without being renewed. */
const RECORDING_LEASE_MS = 2 * 60_000;
/** A session's last pieces can arrive a minute after it ends (/api/rooms/[id]/recording): its recording waits for them. */
const RECORDING_SETTLE_MS = 3 * 60_000;
/** The same lock the site's transactions take (lib/db.ts), so a recording's swap never runs alongside one of them. */
const TX_LOCK = 0x426c7262;
const WORK_DIR = process.env.VIDEO_WORK_DIR?.trim() || join(tmpdir(), "blurbule-video-work");
const GENERIC_ERROR = "We couldn’t process that video. Export it again as an MP4 or MOV file and upload it.";
const ENDINGS: Record<string, string> = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };

pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

const log = (...parts: unknown[]) => console.log(new Date().toISOString(), ...parts);
const warn = (...parts: unknown[]) => console.error(new Date().toISOString(), ...parts);
const now = () => new Date().toISOString();
/** Seconds since `t`, for the log: "4.2 s". */
const took = (t: number) => `${((Date.now() - t) / 1000).toFixed(1)} s`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!process.env.DATABASE_URL) fail("DATABASE_URL isn't set: the worker needs the site's database (worker/README.md).");
if (!storageReady()) fail("Storage isn't set up: STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID and STORAGE_SECRET_ACCESS_KEY (worker/README.md).");
if (!(await ffmpegAvailable())) fail("ffmpeg with H.264 (libx264) and MP3 (libmp3lame) isn't available. Install it, or set FFMPEG_PATH to where it is.");
if (!process.env.SITE_URL || !process.env.VIDEO_WORKER_SECRET) {
  warn("SITE_URL or VIDEO_WORKER_SECRET isn't set, so the site isn't told when a video is ready: it takes each one in when its artist's page next asks, or on its next scheduled run (within 5 minutes).");
}

const url = process.env.DATABASE_URL;
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
/**
 * The worker's connections. A computer that sleeps (a laptop running the worker) can wake to connections that died
 * without either end saying so, and a question sent on one waits for ever: so each question gives up after
 * QUERY_TIMEOUT_MS (the worker's database login stops any statement after 30 seconds, so a live one has answered by
 * then), the system checks quiet connections are still there, and after a sleep the worker starts on new ones
 * (freshPool).
 */
const QUERY_TIMEOUT_MS = 45_000;
function makePool() {
  const pool = new pg.Pool({
    connectionString: url,
    ssl: local ? undefined : { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true },
    max: 3,
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 15_000,
    query_timeout: QUERY_TIMEOUT_MS,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  pool.on("error", (err) => warn("[db] An idle database connection failed.", err.message));
  return pool;
}
let db = makePool();

/** New connections after the computer slept. Called between jobs, when nothing is using the old ones. */
function freshPool() {
  const old = db;
  db = makePool();
  old.end().catch(() => {});
}

async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[];
}

// ---- Stopping cleanly ---------------------------------------------------------------------------------------------

let stopping = false;
/** Stops what's running when the worker is asked to stop (Ctrl+C, or the server shutting down). */
let current: AbortController | null = null;
let wake: (() => void) | null = null;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stopping) process.exit(1);
    stopping = true;
    log(`Stopping (${signal}). What's running goes back to wait for the next start.`);
    current?.abort();
    wake?.();
  });
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      wake = null;
      resolve();
    }
    wake = done;
  });

// ---- Telling the site ---------------------------------------------------------------------------------------------

let seenAt = 0;
/** Records that the worker is running, for the admin page (lib/video-jobs.ts WORKER_SEEN), at most once a minute. */
async function markSeen() {
  if (Date.now() - seenAt < SEEN_MS) return;
  seenAt = Date.now();
  await q(
    `INSERT INTO settings (key, value, updated_at) VALUES ('video_worker_seen_at', $1, $1)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [now()],
  ).catch((err) => warn("Couldn't record that the worker is running.", err.message));
}

/** Asks the site to finish what's been done now, rather than on its next scheduled run. */
async function tellSite() {
  const site = process.env.SITE_URL;
  const secret = process.env.VIDEO_WORKER_SECRET;
  if (!site || !secret) return;
  try {
    const res = await fetch(new URL("/api/video-jobs", site), {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) warn(`The site answered ${res.status} when asked to finish the video. Its scheduled jobs will.`);
  } catch (err) {
    warn("Couldn't reach the site to finish the video. Its scheduled jobs will.", (err as Error).message);
  }
}

// ---- Files ------------------------------------------------------------------------------------------------------------

/** Fetches what's at `key` in storage into `file`. False if storage has nothing there. */
async function download(key: string, file: string, signal: AbortSignal): Promise<boolean> {
  const res = await getObject(key);
  if (!res?.body) return false;
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), createWriteStream(file), { signal });
  return true;
}

// ---- Tutorial videos -------------------------------------------------------------------------------------------------

type Job = { id: string; look_id: string; source_file: string | null; attempts: number; seconds_hint: number | null; output_file: string };
type Source = { owner_id: string; path: string; mime: string; size: number };

/** Takes the next tutorial upload waiting in the queue, if there is one. */
async function claimJob(): Promise<Job | null> {
  const [job] = await q<Job>(
    `UPDATE video_jobs SET status = 'running', attempts = attempts + 1, started_at = $1, heartbeat_at = $1, progress = 0,
            run_after = NULL, error = NULL, output_file = $2, output_path = NULL
      WHERE id = (SELECT id FROM video_jobs WHERE status = 'queued' AND (run_after IS NULL OR run_after <= $1)
                   ORDER BY created_at, seq LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, look_id, source_file, attempts, seconds_hint, output_file`,
    [now(), randomUUID()],
  );
  return job ?? null;
}

/** Ends a job the worker holds; false if it no longer held it (a newer upload took over, or the site retook it). */
async function endJob(id: string, set: string, params: unknown[]): Promise<boolean> {
  const rows = await q(`UPDATE video_jobs SET ${set} WHERE id = $1 AND status = 'running' RETURNING id`, [id, ...params]);
  return rows.length > 0;
}

/** The video can't be used: the site tells the artist why. */
const reject = (job: Job, message: string) => endJob(job.id, "status = 'rejected', error = $2, progress = NULL", [message]);

async function runJob(job: Job) {
  const [source] = job.source_file ? await q<Source>("SELECT owner_id, path, mime, size FROM files WHERE id = $1", [job.source_file]) : [];
  if (!source) {
    // Its upload was deleted (a newer upload took over, or the look went).
    await endJob(job.id, "status = 'cancelled', finished_at = $2", [now()]);
    return;
  }
  const folder = `${source.owner_id}/video/${job.output_file}/`;
  await q("UPDATE video_jobs SET output_path = $2 WHERE id = $1", [job.id, `${folder}${PLAYLIST}`]);
  const dir = join(WORK_DIR, job.id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const stop = new AbortController();
  current = stop;
  let progress = 0;
  // Says it's alive every few seconds, with how far it's got; if the job is no longer its own, it stops.
  const beat = setInterval(() => {
    q("UPDATE video_jobs SET heartbeat_at = $2, progress = $3 WHERE id = $1 AND status = 'running' RETURNING id", [job.id, now(), Math.min(0.99, progress)])
      .then((rows) => {
        if (!rows.length) {
          log(`Job ${job.id} was taken over (a newer upload, say): stopping it.`);
          stop.abort();
        }
      })
      .catch((err) => warn(`Couldn't save job ${job.id}'s progress.`, err.message));
  }, HEARTBEAT_MS);
  try {
    log(`Making a tutorial video ready (job ${job.id}, ${Math.round(source.size / 1024 ** 2)} MB).`);
    const input = join(dir, `upload.${ENDINGS[source.mime] ?? "mp4"}`);
    let t = Date.now();
    const downloaded = await download(source.path, input, stop.signal);
    const steps = [`download ${took(t)}`];
    if (!downloaded) {
      await reject(job, "That upload went missing before it could be processed. Please upload it again.");
      return;
    }
    const probe = await probeVideo(input);
    if (!probe) {
      await reject(job, "That file doesn’t have a video we can read. Export it as an MP4 or MOV file and upload it again.");
      return;
    }
    if (probe.seconds > VIDEO_LIMITS.seconds + LENGTH_GRACE_SECONDS) {
      await reject(job, `That video is ${Math.round(probe.seconds / 60)} minutes long. Tutorials can be up to 45 minutes, so trim it and upload it again.`);
      return;
    }
    const out = join(dir, "ready");
    const onProgress = (share: number) => {
      progress = share * 0.95;
    };
    t = Date.now();
    let made = await encodeHls(input, out, probe, { speech: true, signal: stop.signal, onProgress });
    // Very rarely one comes out over 500 MB anyway: once more, a little smaller.
    if (made.ok && made.bytes > VIDEO_LIMITS.storedBytes) made = await encodeHls(input, out, probe, { squeeze: 0.8, speech: true, signal: stop.signal, onProgress });
    if (!made.ok) {
      if (made.aborted) return;
      warn(`ffmpeg couldn't process job ${job.id}:\n${made.detail}`);
      await reject(job, GENERIC_ERROR);
      return;
    }
    if (made.bytes > VIDEO_LIMITS.storedBytes) {
      await reject(job, "That video couldn’t be made small enough. Try a shorter video.");
      return;
    }
    steps.push(`encode ${took(t)}`);
    progress = 0.97;
    t = Date.now();
    await uploadPlaylist(out, folder, made, stop.signal);
    steps.push(`upload ${took(t)}`);
    const done = await endJob(
      job.id,
      "status = 'encoded', progress = 1, in_bytes = $2, out_bytes = $3, out_seconds = $4",
      [source.size, made.bytes, Math.round(probe.seconds)],
    );
    if (!done) {
      // A newer upload took over while this one was being sent.
      await deletePrefix(folder).catch(() => {});
      return;
    }
    log(`Job ${job.id} is ready: ${Math.round(made.bytes / 1024 ** 2)} MB in ${made.files.length} pieces (${steps.join(", ")}).`);
  } catch (err) {
    if (stop.signal.aborted) {
      // Stopped: by a newer upload (the job is no longer ours), or because the worker is stopping (it goes back).
      if (stopping) await endJob(job.id, "status = 'queued', progress = NULL, attempts = GREATEST(attempts - 1, 0)", []).catch(() => {});
    } else {
      warn(`Job ${job.id} went wrong.`, err);
      // Storage or the database was out of reach for a moment, most likely: it waits, then tries again, three times at most.
      if (job.attempts >= 3) await reject(job, GENERIC_ERROR).catch(() => {});
      else {
        const later = new Date(Date.now() + 2 ** job.attempts * 60_000).toISOString();
        await endJob(job.id, "status = 'queued', progress = NULL, run_after = $2", [later]).catch(() => {});
      }
    }
    // Whatever was sent of it goes: the next try makes it afresh, under a new id.
    await deletePrefix(folder).catch(() => {});
  } finally {
    clearInterval(beat);
    current = null;
    rmSync(dir, { recursive: true, force: true });
  }
  await tellSite();
}

// ---- Session recordings ----------------------------------------------------------------------------------------------

type Recording = { file_id: string; booking_id: string; owner_id: string; path: string; mime: string; size: number };

/** Takes the next recording whose session is over and that isn't ready yet, if there is one. */
async function claimRecording(): Promise<Recording | null> {
  const t = now();
  const [rec] = await q<{ file_id: string; booking_id: string }>(
    `UPDATE recordings SET preparing_until = $2, shrink_attempts = shrink_attempts + 1
      WHERE file_id = (
        SELECT r.file_id FROM recordings r JOIN bookings b ON b.id = r.booking_id JOIN files f ON f.id = r.file_id
         WHERE r.shrunk_at IS NULL AND r.shrink_attempts < 3
           AND (r.shrink_after IS NULL OR r.shrink_after <= $1)
           AND (r.preparing_until IS NULL OR r.preparing_until < $1)
           AND b.status <> 'confirmed' AND b.ends_at < $3 AND f.path NOT LIKE '%/${PLAYLIST}'
         ORDER BY b.ends_at, r.created_at LIMIT 1 FOR UPDATE OF r SKIP LOCKED)
      RETURNING file_id, booking_id`,
    [t, new Date(Date.now() + RECORDING_LEASE_MS).toISOString(), new Date(Date.now() - RECORDING_SETTLE_MS).toISOString()],
  );
  if (!rec) return null;
  const [file] = await q<{ owner_id: string; path: string; mime: string; size: number }>("SELECT owner_id, path, mime, size FROM files WHERE id = $1", [rec.file_id]);
  return file ? { ...rec, ...file } : null;
}

/** Lets go of a recording: `again` puts the try back (it gave way, or the worker is stopping), else it counts. */
const releaseRecording = (rec: Recording, again: boolean) =>
  q(`UPDATE recordings SET preparing_until = NULL${again ? ", shrink_attempts = GREATEST(shrink_attempts - 1, 0)" : ""} WHERE file_id = $1`, [rec.file_id]);

async function runRecording(rec: Recording) {
  const dir = join(WORK_DIR, `recording-${rec.file_id}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const stop = new AbortController();
  current = stop;
  let gaveWay = false;
  const newId = randomUUID();
  const folder = `${rec.owner_id}/recording/${rec.booking_id}-${newId}/`;
  // Keeps its claim, and gives way to any tutorial upload that comes in: artists are waiting for those.
  const beat = setInterval(() => {
    q("UPDATE recordings SET preparing_until = $2 WHERE file_id = $1", [rec.file_id, new Date(Date.now() + RECORDING_LEASE_MS).toISOString()])
      .then(() => q("SELECT 1 FROM video_jobs WHERE status = 'queued' AND (run_after IS NULL OR run_after <= $1) LIMIT 1", [now()]))
      .then((rows) => {
        if (rows.length && !stop.signal.aborted) {
          log("A tutorial upload came in: the recording gives way, and starts again after it.");
          gaveWay = true;
          stop.abort();
        }
      })
      .catch((err) => warn("Couldn't keep the claim on a recording.", err.message));
  }, 30_000);
  try {
    const pieces = (await listAll(`${rec.path}/`)).filter((o) => /\/\d{12}\.(webm|mp4)$/.test(o.key));
    if (!pieces.length || !pieces.reduce((s, p) => s + p.size, 0)) {
      // Nothing was recorded (the camera never started, say): there's nothing to make ready.
      await q("UPDATE recordings SET preparing_until = NULL, shrink_attempts = 3 WHERE file_id = $1", [rec.file_id]);
      return;
    }
    log(`Making a session recording ready (${pieces.length} pieces, ${Math.round(rec.size / 1024 ** 2)} MB).`);
    // Joined in the order they were recorded (their names say where each starts), into one file.
    const input = join(dir, `recording.${rec.mime === "video/mp4" ? "mp4" : "webm"}`);
    let t = Date.now();
    async function* inOrder() {
      for (const p of pieces) {
        stop.signal.throwIfAborted();
        const res = await getObject(p.key);
        // One that went missing is skipped: the rest still plays.
        if (!res?.body) continue;
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) yield chunk;
      }
    }
    await pipeline(Readable.from(inOrder()), createWriteStream(input), { signal: stop.signal });
    const steps = [`download ${took(t)}`];
    const probe = await probeVideo(input);
    if (!probe) {
      warn(`Recording ${rec.file_id} has no video ffmpeg can read, so it stays as it was sent.`);
      await q("UPDATE recordings SET preparing_until = NULL, shrink_attempts = 3 WHERE file_id = $1", [rec.file_id]);
      return;
    }
    const out = join(dir, "ready");
    t = Date.now();
    const made = await encodeHls(input, out, probe, { plan: RECORDING_PLAN, signal: stop.signal });
    if (!made.ok) {
      if (made.aborted) {
        await releaseRecording(rec, true);
        return;
      }
      warn(`ffmpeg couldn't make recording ${rec.file_id} ready:\n${made.detail}`);
      await releaseRecording(rec, false);
      return;
    }
    steps.push(`encode ${took(t)}`);
    t = Date.now();
    await uploadPlaylist(out, folder, made, stop.signal);
    steps.push(`upload ${took(t)}`);
    // Swapped in for the pieces, in one step, if the recording is still as it was (no piece came late, nobody deleted it).
    const client = await db.connect();
    let swapped = false;
    let failure: Error | undefined;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [TX_LOCK]);
      const same = await client.query("SELECT 1 FROM recordings r JOIN files f ON f.id = r.file_id WHERE r.file_id = $1 AND f.size = $2", [rec.file_id, rec.size]);
      if (same.rowCount) {
        await client.query("INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES ($1, $2, 'recording', $3, $4, $5)", [
          newId, rec.owner_id, `${folder}${PLAYLIST}`, HLS_MIME, made.bytes,
        ]);
        await client.query("UPDATE recordings SET file_id = $1, shrunk_at = $2, original_size = $3, preparing_until = NULL WHERE file_id = $4", [
          newId, now(), rec.size, rec.file_id,
        ]);
        await client.query("UPDATE bookings SET recording_file = $1 WHERE recording_file = $2", [newId, rec.file_id]);
        await client.query("DELETE FROM files WHERE id = $1", [rec.file_id]);
        swapped = true;
      }
      await client.query("COMMIT");
    } catch (err) {
      failure = err as Error;
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      // A connection that failed part way isn't used again: it may be one that died while the computer slept.
      client.release(failure);
    }
    if (!swapped) {
      log(`Recording ${rec.file_id} changed while it was being made ready: it'll be done again.`);
      await deletePrefix(folder).catch(() => {});
      await releaseRecording(rec, true);
      return;
    }
    await deletePrefix(`${rec.path}/`).catch((err) => warn(`Couldn't delete the pieces of recording ${rec.file_id}. The site's clean-up will.`, err.message));
    log(`Recording ${rec.file_id} is ready: ${Math.round(made.bytes / 1024 ** 2)} MB, from ${Math.round(rec.size / 1024 ** 2)} MB (${steps.join(", ")}).`);
  } catch (err) {
    await deletePrefix(folder).catch(() => {});
    if (stop.signal.aborted) await releaseRecording(rec, gaveWay || stopping).catch(() => {});
    else {
      warn(`Making recording ${rec.file_id} ready went wrong.`, err);
      await releaseRecording(rec, false).catch(() => {});
    }
  } finally {
    clearInterval(beat);
    current = null;
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- Joining a session's recording parts ------------------------------------------------------------------------------

type Part = { file_id: string; path: string; size: number; created_at: string };
type Joining = { booking_id: string; owner_id: string; parts: Part[] };

/** How long a claim on joining a session's parts holds without being renewed. */
const JOIN_LEASE_MS = 5 * 60_000;
/** The size of each piece a joined video is put in storage in. */
const UPLOAD_PIECE = 32 * 1024 ** 2;

/**
 * Takes the next session to join, if there is one: over and settled, recorded in two parts or more, each copied from
 * Cloudflare into our storage (lib/call-recordings.ts: one MP4 each) and none still on its way. After 3 tries the parts
 * stay as they are (the session page shows them one after the other).
 */
async function claimJoin(): Promise<Joining | null> {
  const t = now();
  const [b] = await q<{ id: string; expert_id: string }>(
    `UPDATE bookings SET recording_join_until = $2, recording_join_attempts = recording_join_attempts + 1
      WHERE id = (
        SELECT b.id FROM bookings b
         WHERE b.status <> 'confirmed' AND b.ends_at < $3 AND b.recording_join_attempts < 3
           AND (b.recording_join_until IS NULL OR b.recording_join_until < $1)
           AND (SELECT count(*) FROM recordings r WHERE r.booking_id = b.id) >= 2
           AND NOT EXISTS (SELECT 1 FROM recordings r JOIN files f ON f.id = r.file_id
                            WHERE r.booking_id = b.id AND (r.shrunk_at IS NULL OR f.mime <> 'video/mp4' OR f.path LIKE '%/${PLAYLIST}'))
           AND NOT EXISTS (SELECT 1 FROM call_recordings c WHERE c.booking_id = b.id AND c.status NOT IN ('copied','lost'))
         ORDER BY b.ends_at LIMIT 1 FOR UPDATE OF b SKIP LOCKED)
      RETURNING id, expert_id`,
    [t, new Date(Date.now() + JOIN_LEASE_MS).toISOString(), new Date(Date.now() - RECORDING_SETTLE_MS).toISOString()],
  );
  if (!b) return null;
  const parts = await q<Part>(
    "SELECT r.file_id, f.path, f.size, r.created_at FROM recordings r JOIN files f ON f.id = r.file_id WHERE r.booking_id = $1 ORDER BY r.created_at, r.file_id",
    [b.id],
  );
  return { booking_id: b.id, owner_id: b.expert_id, parts };
}

/** Lets go of a session to join: `again` puts the try back (it gave way, or the worker is stopping), else it counts. */
const releaseJoin = (j: Joining, again: boolean) =>
  q(`UPDATE bookings SET recording_join_until = NULL${again ? ", recording_join_attempts = GREATEST(recording_join_attempts - 1, 0)" : ""} WHERE id = $1`, [j.booking_id]);

/** Puts a file in storage at `key`, in UPLOAD_PIECE pieces. */
async function uploadFile(file: string, key: string, signal: AbortSignal) {
  const size = statSync(file).size;
  const uploadId = await startMultipart(key, "video/mp4");
  const fd = openSync(file, "r");
  try {
    const count = Math.max(1, Math.ceil(size / UPLOAD_PIECE));
    for (let n = 1; n <= count; n++) {
      signal.throwIfAborted();
      const length = Math.min(UPLOAD_PIECE, size - (n - 1) * UPLOAD_PIECE);
      const bytes = Buffer.alloc(length);
      readSync(fd, bytes, 0, length, (n - 1) * UPLOAD_PIECE);
      const put = await fetch(await presignPart(key, uploadId, n, 900), { method: "PUT", body: bytes, signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]) });
      if (!put.ok) throw new Error(`Storage answered ${put.status} for piece ${n}.`);
    }
    const parts = ((await listParts(key, uploadId)) ?? []).filter((p) => p.part <= count).sort((a, b) => a.part - b.part);
    if (parts.length !== count) throw new Error("Storage is missing pieces of the joined video.");
    await completeMultipart(key, uploadId, parts);
  } catch (err) {
    await abortMultipart(key, uploadId).catch(() => {});
    throw err;
  } finally {
    closeSync(fd);
  }
}

async function runJoin(j: Joining) {
  const dir = join(WORK_DIR, `join-${j.booking_id}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const stop = new AbortController();
  current = stop;
  let gaveWay = false;
  const newId = randomUUID();
  // Kept as a recording copied from Cloudflare is: a folder, with the one piece named by where it starts.
  const folder = `${j.owner_id}/recording/${j.booking_id}-${newId}`;
  const key = `${folder}/${"0".repeat(12)}.mp4`;
  const beat = setInterval(() => {
    q("UPDATE bookings SET recording_join_until = $2 WHERE id = $1", [j.booking_id, new Date(Date.now() + JOIN_LEASE_MS).toISOString()])
      .then(() => q("SELECT 1 FROM video_jobs WHERE status = 'queued' AND (run_after IS NULL OR run_after <= $1) LIMIT 1", [now()]))
      .then((rows) => {
        if (rows.length && !stop.signal.aborted) {
          log("A tutorial upload came in: joining a session's recording gives way, and starts again after it.");
          gaveWay = true;
          stop.abort();
        }
      })
      .catch((err) => warn("Couldn't keep the claim on joining a recording.", err.message));
  }, 30_000);
  try {
    log(`Joining the ${j.parts.length} parts of session ${j.booking_id}'s recording.`);
    let t = Date.now();
    const files: string[] = [];
    for (const [i, part] of j.parts.entries()) {
      const pieces = (await listAll(`${part.path}/`)).filter((o) => /\/\d{12}\.mp4$/.test(o.key)).sort((a, b) => a.key.localeCompare(b.key));
      if (!pieces.length) throw new Error(`Part ${part.file_id} has nothing in storage.`);
      const file = join(dir, `part-${i}.mp4`);
      async function* inOrder() {
        for (const p of pieces) {
          stop.signal.throwIfAborted();
          const res = await getObject(p.key);
          if (!res?.body) throw new Error(`A piece of part ${part.file_id} couldn't be read.`);
          for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) yield chunk;
        }
      }
      await pipeline(Readable.from(inOrder()), createWriteStream(file), { signal: stop.signal });
      files.push(file);
    }
    const steps = [`download ${took(t)}`];
    t = Date.now();
    const out = join(dir, "joined.mp4");
    const joined = await joinVideos(files, out, stop.signal);
    if (!joined.ok) {
      if (joined.aborted) {
        await releaseJoin(j, true);
        return;
      }
      warn(`ffmpeg couldn't join the recording of session ${j.booking_id}:\n${joined.detail}`);
      await releaseJoin(j, false);
      return;
    }
    steps.push(`${joined.copied ? "join" : "join, re-encoded"} ${took(t)}`);
    t = Date.now();
    const size = statSync(out).size;
    await uploadFile(out, key, stop.signal);
    steps.push(`upload ${took(t)}`);
    // Swapped in for the parts, in one step, if they're still the same parts (nobody deleted them meanwhile).
    const client = await db.connect();
    let swapped = false;
    let failure: Error | undefined;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [TX_LOCK]);
      const still = await client.query<{ file_id: string }>("SELECT file_id FROM recordings WHERE booking_id = $1 ORDER BY created_at, file_id", [j.booking_id]);
      const ids = j.parts.map((p) => p.file_id);
      if (still.rows.map((r) => r.file_id).join() === ids.join()) {
        await client.query("INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES ($1, $2, 'recording', $3, 'video/mp4', $4)", [newId, j.owner_id, folder, size]);
        await client.query("INSERT INTO recordings (file_id, booking_id, created_at, shrunk_at, original_size) VALUES ($1, $2, $3, $4, $5)", [
          newId, j.booking_id, j.parts[0].created_at, now(), j.parts.reduce((sum, p) => sum + Number(p.size), 0),
        ]);
        await client.query("UPDATE call_recordings SET file_id = $1 WHERE booking_id = $2 AND file_id = ANY($3)", [newId, j.booking_id, ids]);
        await client.query("UPDATE bookings SET recording_file = $1, recording_join_until = NULL WHERE id = $2", [newId, j.booking_id]);
        // Their recordings rows go with them.
        await client.query("DELETE FROM files WHERE id = ANY($1)", [ids]);
        swapped = true;
      }
      await client.query("COMMIT");
    } catch (err) {
      failure = err as Error;
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release(failure);
    }
    if (!swapped) {
      log(`Session ${j.booking_id}'s recording changed while it was being joined: it'll be done again.`);
      await deletePrefix(`${folder}/`).catch(() => {});
      await releaseJoin(j, true);
      return;
    }
    for (const p of j.parts) {
      await deletePrefix(`${p.path}/`).catch((err) => warn(`Couldn't delete part ${p.file_id} of session ${j.booking_id}'s recording. The site's clean-up will.`, err.message));
    }
    log(`Session ${j.booking_id}'s recording is one video: ${Math.round(joined.seconds)} s, ${Math.round(size / 1024 ** 2)} MB (${steps.join(", ")}).`);
  } catch (err) {
    await deletePrefix(`${folder}/`).catch(() => {});
    if (stop.signal.aborted) await releaseJoin(j, gaveWay || stopping).catch(() => {});
    else {
      warn(`Joining session ${j.booking_id}'s recording went wrong.`, err);
      await releaseJoin(j, false).catch(() => {});
    }
  } finally {
    clearInterval(beat);
    current = null;
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- The loop ---------------------------------------------------------------------------------------------------------

rmSync(WORK_DIR, { recursive: true, force: true });
mkdirSync(WORK_DIR, { recursive: true });
log(`The video worker is running (work folder ${WORK_DIR}). Ctrl+C stops it.`);
while (!stopping) {
  try {
    await markSeen();
    const job = await claimJob();
    if (job) {
      await runJob(job);
      continue;
    }
    const rec = await claimRecording();
    if (rec) {
      await runRecording(rec);
      continue;
    }
    const joining = await claimJoin();
    if (joining) {
      await runJoin(joining);
      continue;
    }
  } catch (err) {
    warn("Looking for work failed. Trying again shortly.", (err as Error).message);
  }
  const before = Date.now();
  await sleep(POLL_MS);
  // The clock jumped on while the wait barely moved: the computer slept. Its connections may have died meanwhile.
  const asleep = Date.now() - before - POLL_MS;
  if (asleep > 60_000 && !stopping) {
    log(`The computer was asleep for about ${Math.round(asleep / 60_000)} min: carrying on with new database connections.`);
    freshPool();
    seenAt = 0;
  }
}
// The database's connection pooler can take a minute to close its end of a connection; nothing is left to save by
// now (what was running went back in the queue), so it waits 5 seconds at most.
await Promise.race([db.end().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 5000).unref())]);
log("The video worker has stopped.");
process.exit(0);
