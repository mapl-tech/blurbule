// Copies the photos and videos the site kept on its computer's disk (the storage/ folder) into the storage bucket,
// once, when the site moves to Netlify: after scripts/sqlite-to-postgres.ts has copied the database across, before the
// new site opens. Every file keeps its id, so looks, checklists, Verified badges and watch records still point at it.
//
//   node --env-file=<the new site's settings> --conditions=react-server scripts/copy-storage.ts --from storage [--go]
//
// The settings file needs DATABASE_URL (the database just copied) and STORAGE_ENDPOINT, STORAGE_BUCKET,
// STORAGE_ACCESS_KEY_ID and STORAGE_SECRET_ACCESS_KEY. Without --go it only says what it would do. Running it again
// skips what's already in place, so it can carry on after a stop.
//
// - Photos are copied as they are (their smaller copies are made again when first asked for).
// - Tutorial videos and session recordings are made ready to stream, as the video worker makes new ones: 6-second
//   pieces and a playlist (and a tutorial's sound on its own, for captions). Each keeps its file id.
// - An upload still waiting to be processed is copied as it is, and the video worker takes it from the queue.
// - Unfinished uploads can't carry on in the new storage: their records go, and the artist uploads again.
// --owner <user id> (repeatable) limits it to those people's files, for a test.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import pg from "pg";
import { SUPABASE_ROOT_CA } from "../src/lib/supabase-ca.ts";
import { completeMultipart, deletePrefix, headObject, presignPart, putObject, startMultipart, storageReady, type Part } from "../src/lib/storage.ts";
import { HLS_MIME, PLAYLIST } from "../src/lib/storage-keys.ts";
import { VIDEO_LIMITS } from "../src/lib/video-limits.ts";
import { RECORDING_PLAN, encodeHls, ffmpegAvailable, probeVideo } from "../worker/encode.ts";
import { uploadPlaylist } from "../worker/playlist.ts";

const { values: args } = parseArgs({
  options: {
    from: { type: "string" },
    go: { type: "boolean", default: false },
    owner: { type: "string", multiple: true },
  },
});
if (!args.from || !existsSync(args.from)) {
  console.error("Usage: node --env-file=<settings> --conditions=react-server scripts/copy-storage.ts --from <storage folder> [--go]");
  process.exit(1);
}
const FROM = args.from;
const GO = args.go;
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL isn't set.");
if (!storageReady()) throw new Error("Storage isn't set up: STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID and STORAGE_SECRET_ACCESS_KEY.");
if (!(await ffmpegAvailable())) throw new Error("ffmpeg with H.264 (libx264) and MP3 (libmp3lame) isn't available (npm ci installs it).");

pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL);
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: local ? undefined : { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true }, max: 2 });
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];

const where = (await q<{ who: string; schema: string }>("SELECT current_user AS who, current_schema() AS schema"))[0];
console.log(`Database: ${new URL(process.env.DATABASE_URL).hostname}, as ${where.who}, schema ${where.schema}`);
console.log(`Storage:  ${process.env.STORAGE_ENDPOINT} bucket ${process.env.STORAGE_BUCKET}`);
console.log(`From:     ${FROM}${GO ? "" : "\n(Only saying what it would do: add --go to copy.)"}\n`);

type FileRow = { id: string; owner_id: string; kind: string; path: string; mime: string; size: number };
const owners = args.owner?.length ? args.owner : null;
const files = await q<FileRow>(
  `SELECT id, owner_id, kind, path, mime, size FROM files ${owners ? "WHERE owner_id = ANY($1)" : ""} ORDER BY created_at, id`,
  owners ? [owners] : [],
);
const WORK = join(tmpdir(), "blurbule-copy-storage");
const tally: Record<string, number> = {};
const count = (what: string) => (tally[what] = (tally[what] ?? 0) + 1);
const PART = 64 * 1024 ** 2;

/** Puts a file from disk in storage: in one go, or in 64 MB parts when it's bigger than that. */
async function putFile(key: string, file: string, type: string) {
  const size = statSync(file).size;
  if (size <= PART) return await putObject(key, readFileSync(file), type);
  const uploadId = await startMultipart(key, type);
  const parts: Part[] = [];
  const fd = openSync(file, "r");
  try {
    for (let part = 1, at = 0; at < size; part++, at += PART) {
      const chunk = Buffer.alloc(Math.min(PART, size - at));
      readSync(fd, chunk, 0, chunk.length, at);
      const res = await fetch(await presignPart(key, uploadId, part, 3600), { method: "PUT", body: chunk });
      if (!res.ok) throw new Error(`Storage answered ${res.status} to part ${part} of ${key}.`);
      parts.push({ part, size: chunk.length, etag: res.headers.get("etag") ?? "" });
    }
  } finally {
    closeSync(fd);
  }
  await completeMultipart(key, uploadId, parts);
}

/** Copies a file as it is, unless storage already has it, the same size. */
async function copyAsIs(row: FileRow, file: string, what: string) {
  const size = statSync(file).size;
  if ((await headObject(row.path))?.size === size) return count(`${what}: already in storage`);
  if (GO) await putFile(row.path, file, row.mime);
  count(`${what}: ${GO ? "copied" : "to copy"}`);
}

/** Makes a tutorial video or a recording ready to stream, in place of the single file it was, keeping its id. */
async function makeReady(row: FileRow, file: string) {
  const recording = row.kind === "recording";
  const what = recording ? "recordings" : "tutorial videos";
  const booking = recording ? (await q<{ booking_id: string }>("SELECT booking_id FROM recordings WHERE file_id = $1", [row.id]))[0]?.booking_id : null;
  const folder = recording ? `${row.owner_id}/recording/${booking ? `${booking}-` : ""}${row.id}/` : `${row.owner_id}/video/${row.id}/`;
  if (!GO) return count(`${what}: to make ready`);
  const probe = await probeVideo(file);
  if (!probe) {
    // Not a video ffmpeg can read: copied as it was, to look at by hand.
    console.warn(`  ${row.id} (${row.path}) isn't a video ffmpeg can read: copied as it is.`);
    await copyAsIs(row, file, `${what} that couldn't be read`);
    return;
  }
  const out = join(WORK, row.id);
  let made = await encodeHls(file, out, probe, recording ? { plan: RECORDING_PLAN } : { speech: true });
  if (!recording && made.ok && made.bytes > VIDEO_LIMITS.storedBytes) made = await encodeHls(file, out, probe, { squeeze: 0.8, speech: true });
  if (!made.ok) throw new Error(`ffmpeg couldn't make ${row.path} ready:\n${made.detail}`);
  // Anything left there by a run that stopped part way goes first (nothing points at the folder until the row changes).
  await deletePrefix(folder);
  await uploadPlaylist(out, folder, made);
  rmSync(out, { recursive: true, force: true });
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const moved = await client.query("UPDATE files SET path = $2, mime = $3, size = $4 WHERE id = $1 AND path = $5", [
      row.id, `${folder}${PLAYLIST}`, HLS_MIME, made.bytes, row.path,
    ]);
    if (!moved.rowCount) throw new Error(`${row.id} changed while it was being made ready.`);
    if (recording) {
      await client.query(
        "UPDATE recordings SET shrunk_at = COALESCE(shrunk_at, $2), original_size = COALESCE(original_size, $3), preparing_until = NULL WHERE file_id = $1",
        [row.id, new Date().toISOString(), row.size],
      );
    } else {
      await client.query("UPDATE looks SET video_seconds = $2 WHERE video_file = $1 AND video_seconds IS NULL", [row.id, Math.round(probe.seconds)]);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  console.log(`  ${row.id}: ${Math.round(row.size / 1024 ** 2)} MB made ready, ${Math.round(made.bytes / 1024 ** 2)} MB in ${made.files.length} pieces`);
  count(`${what}: made ready`);
}

mkdirSync(WORK, { recursive: true });
let failed = 0;
for (const row of files) {
  try {
    if (row.mime === HLS_MIME) {
      // Made ready already (an earlier run, or by the video worker): it only has to be there.
      if (await headObject(row.path)) count("ready videos: already in storage");
      else {
        console.warn(`  ${row.id}: its playlist ${row.path} isn't in storage.`);
        count("ready videos: MISSING from storage");
      }
      continue;
    }
    const file = join(FROM, row.path);
    if (!existsSync(file) || !statSync(file).isFile()) {
      console.warn(`  ${row.id} (${row.kind}): ${row.path} isn't on disk.`);
      count("MISSING on disk");
      continue;
    }
    const isVideo = (row.kind === "video" || row.kind === "recording") && row.mime.startsWith("video/");
    if (!isVideo) {
      await copyAsIs(row, file, row.kind.endsWith("photo") ? "photos" : `other files (${row.kind})`);
      continue;
    }
    // An upload still waiting its turn goes in as it is: the video worker processes it like any new upload.
    const waiting = (await q("SELECT 1 FROM video_jobs WHERE source_file = $1 AND status IN ('queued','running')", [row.id])).length > 0;
    if (waiting) {
      await copyAsIs(row, file, "uploads waiting to be processed");
      continue;
    }
    await makeReady(row, file);
  } catch (err) {
    failed++;
    console.error(`  ${row.id} (${row.path}) went wrong:`, (err as Error).message);
  }
}

// A job the old site was running when it stopped starts again with the video worker.
if (!owners) {
  const [{ n: running }] = await q<{ n: number }>("SELECT COUNT(*)::int AS n FROM video_jobs WHERE status = 'running'");
  if (running && GO) await q("UPDATE video_jobs SET status = 'queued', progress = NULL, heartbeat_at = NULL WHERE status = 'running'");
  if (running) tally[`video jobs ${GO ? "put back in the queue" : "to put back in the queue"}`] = running;
  // Unfinished uploads were on the old computer's disk: they can't carry on in the new storage.
  const [{ n: stale }] = await q<{ n: number }>("SELECT COUNT(*)::int AS n FROM uploads WHERE storage_upload_id IS NULL");
  if (stale && GO) await q("DELETE FROM uploads WHERE storage_upload_id IS NULL");
  if (stale) tally[`unfinished upload records ${GO ? "removed" : "to remove"}`] = stale;
}

rmSync(WORK, { recursive: true, force: true });
await db.end();
console.log(`\n${files.length} files looked at:`);
for (const [what, n] of Object.entries(tally).sort()) console.log(`  ${what}: ${n}`);
if (failed) console.log(`  went wrong: ${failed} (run it again to carry on; what's done is skipped)`);
process.exit(failed ? 1 : 0);
