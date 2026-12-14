import "server-only";
import { all, one, run, newId, nowIso } from "./db";
import { LENGTH_GRACE_SECONDS, VIDEO_LIMITS } from "./video-limits";
import { queueVideo } from "./video-jobs";
import { abortMultipart, completeMultipart, headObject, listMultipartUploads, listParts, presignPart, startMultipart, type Part } from "./storage";

// ---------------------------------------------------------------------------------------------
// Tutorial video uploads (the user, 2026-12-11: "resume where supported"). The artist's browser sends the video
// straight to storage in 8 MB pieces, each to a link from here that works for an hour; storage keeps the pieces until
// the last one is in, so a dropped connection, a closed laptop or a reload carries on with the pieces still to send.
// Then storage joins them into one file, and it joins the queue to be compressed and made ready to watch
// (lib/video-jobs.ts). Unfinished uploads are thrown away after a day.
// ---------------------------------------------------------------------------------------------

/** The size of each piece the browser sends (the last can be smaller). Storage wants them all the same size. */
export const PART_BYTES = 8 * 1024 ** 2;
/** How long a link to send a piece works for. */
const LINK_SECONDS = 3600;
/** How long an unfinished upload waits to be carried on. */
const KEEP_MS = 24 * 3_600_000;

/** Video types an upload can be, and the file ending each is saved with. */
const VIDEO_TYPES: Record<string, string> = { "video/mp4": "mp4", "video/x-m4v": "mp4", "video/quicktime": "mov", "video/webm": "webm" };
/** When a browser doesn't say what a file is, its name does. */
const BY_ENDING: Record<string, string> = { mp4: "video/mp4", m4v: "video/x-m4v", mov: "video/quicktime", qt: "video/quicktime", webm: "video/webm" };

export type Upload = {
  id: string;
  owner_id: string;
  look_id: string;
  name: string;
  size: number;
  mime: string;
  seconds: number | null;
  received: number;
  updated_at: string;
  /** Storage's id for the upload, the key the video will have there, and the id its file will have. */
  storage_upload_id: string;
  storage_key: string;
  file_id: string;
  finishing_at: string | null;
};

const COLUMNS = "id, owner_id, look_id, name, size, mime, seconds, received, updated_at, storage_upload_id, storage_key, file_id, finishing_at";

/** An upload, if it's one storage holds the pieces of (one carried over from the old server, whose pieces were on its disk, isn't). */
export async function getUpload(id: string) {
  return await one<Upload>(`SELECT ${COLUMNS} FROM uploads WHERE id = ? AND storage_upload_id IS NOT NULL`, id);
}

/** How many pieces an upload of `size` bytes is sent in. */
export const partCount = (size: number) => Math.ceil(size / PART_BYTES);
/** How big piece `n` (from 1) is. */
const partSize = (size: number, n: number) => Math.min(PART_BYTES, size - (n - 1) * PART_BYTES);

/** Throws away an upload and the pieces storage has of it. */
export async function removeUpload(upload: Pick<Upload, "id" | "storage_key" | "storage_upload_id">) {
  await run("DELETE FROM uploads WHERE id = ?", upload.id);
  if (!upload.storage_upload_id || !upload.storage_key) return;
  await abortMultipart(upload.storage_key, upload.storage_upload_id).catch((err) =>
    console.error(`[uploads] Couldn't throw away upload ${upload.id} in storage. Storage drops it after a few days.`, err),
  );
}

/** Why a video can't be uploaded, before any of it is sent: its type, its size or its length. Null when it can. */
export function videoProblem(file: { size: number; type: string; name: string; seconds?: number | null }): string | null {
  if (!videoType(file)) return "That file type isn’t supported. Use MP4, MOV or WebM.";
  if (!(file.size > 0)) return "That file is empty.";
  if (file.size > VIDEO_LIMITS.uploadBytes) return "That video is over 4 GB. Export it at a lower quality, or trim it, and upload it again.";
  if (file.seconds && file.seconds > VIDEO_LIMITS.seconds + LENGTH_GRACE_SECONDS) {
    return `That video is ${Math.round(file.seconds / 60)} minutes long. Tutorials can be up to 45 minutes, so trim it and upload it again.`;
  }
  return null;
}

function videoType(file: { type: string; name: string }) {
  const type = file.type.split(";")[0].trim().toLowerCase();
  if (VIDEO_TYPES[type]) return type;
  return BY_ENDING[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

/** The pieces storage has, as the browser needs them: their numbers and sizes, and how much that is. */
function summary(parts: Part[]) {
  return { parts: parts.map((p) => ({ part: p.part, size: p.size })), received: parts.reduce((s, p) => s + p.size, 0) };
}

/**
 * Starts an upload for a look, or finds the one its artist already began with the same file, to carry on with the
 * pieces storage doesn't have yet. A look has one upload at a time: an unfinished one for a different file is dropped.
 */
export async function startUpload(ownerId: string, lookId: string, file: { name: string; size: number; type: string; seconds?: number | null }):
  Promise<{ upload: Upload; parts: { part: number; size: number }[]; received: number } | { error: string }> {
  const problem = videoProblem(file);
  if (problem) return { error: problem };
  const same = await one<Upload>(
    `SELECT ${COLUMNS} FROM uploads WHERE owner_id = ? AND look_id = ? AND name = ? AND size = ? AND storage_upload_id IS NOT NULL`,
    ownerId, lookId, file.name.slice(0, 255), file.size,
  );
  if (same) {
    const parts = await listParts(same.storage_key, same.storage_upload_id);
    if (parts) {
      const s = summary(parts);
      await run("UPDATE uploads SET received = ?, updated_at = ? WHERE id = ?", s.received, nowIso(), same.id);
      return { upload: same, ...s };
    }
    // Storage no longer has it (thrown away after a few days): it starts again.
    await removeUpload(same);
  }
  for (const old of await all<Upload>(`SELECT ${COLUMNS} FROM uploads WHERE look_id = ?`, lookId)) await removeUpload(old);
  const mime = videoType(file)!;
  const id = newId();
  const fileId = newId();
  const key = `${ownerId}/video/${fileId}.${VIDEO_TYPES[mime]}`;
  const uploadId = await startMultipart(key, mime === "video/x-m4v" ? "video/mp4" : mime);
  await run(
    `INSERT INTO uploads (id, owner_id, look_id, name, size, mime, seconds, storage_upload_id, storage_key, file_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, ownerId, lookId, file.name.slice(0, 255), file.size, mime,
    file.seconds && file.seconds > 0 ? Math.round(file.seconds) : null, uploadId, key, fileId,
  );
  return { upload: (await getUpload(id))!, parts: [], received: 0 };
}

/** Links to send pieces of an upload to, each working for an hour. Null if a piece number doesn't belong to it. */
export async function partLinks(upload: Upload, numbers: number[]): Promise<Record<number, string> | null> {
  const count = partCount(upload.size);
  if (!numbers.length || numbers.some((n) => !Number.isInteger(n) || n < 1 || n > count)) return null;
  await run("UPDATE uploads SET updated_at = ? WHERE id = ?", nowIso(), upload.id);
  const links: Record<number, string> = {};
  for (const n of numbers) links[n] = await presignPart(upload.storage_key, upload.storage_upload_id, n, LINK_SECONDS);
  return links;
}

/** Which pieces storage has of an upload, to carry on; null when storage no longer has it. */
export async function uploadProgress(upload: Upload) {
  const parts = await listParts(upload.storage_key, upload.storage_upload_id);
  if (!parts) return null;
  const s = summary(parts);
  await run("UPDATE uploads SET received = ?, updated_at = ? WHERE id = ?", s.received, nowIso(), upload.id);
  return s;
}

export type FinishResult =
  | { done: true }
  | { missing: number[] }
  | { busy: true }
  | { error: string; status: number };

/**
 * Every piece has been sent: storage joins them into the video, which is kept as a file of the artist's and joins the
 * queue to be made ready (lib/video-jobs.ts). Pieces storage doesn't have, or has at the wrong size, are named, to send
 * again. Asked twice at once (two tabs, or the answer lost and asked again), only one of them finishes it.
 */
export async function finishUpload(upload: Upload): Promise<FinishResult> {
  const now = nowIso();
  const claimed = await run(
    "UPDATE uploads SET finishing_at = ? WHERE id = ? AND (finishing_at IS NULL OR finishing_at < ?)",
    now, upload.id, new Date(Date.now() - 5 * 60_000).toISOString(),
  );
  if (!claimed.changes) return { busy: true };
  try {
    const parts = await listParts(upload.storage_key, upload.storage_upload_id);
    if (parts) {
      const count = partCount(upload.size);
      const byNumber = new Map(parts.map((p) => [p.part, p]));
      const missing: number[] = [];
      for (let n = 1; n <= count; n++) if (byNumber.get(n)?.size !== partSize(upload.size, n)) missing.push(n);
      if (missing.length) {
        await run("UPDATE uploads SET finishing_at = NULL, received = ? WHERE id = ?", summary(parts).received, upload.id);
        return { missing };
      }
      await completeMultipart(upload.storage_key, upload.storage_upload_id, parts.filter((p) => p.part <= count));
    } else if ((await headObject(upload.storage_key))?.size !== upload.size) {
      // Neither the pieces nor the joined video: it's gone.
      await run("DELETE FROM uploads WHERE id = ?", upload.id);
      return { error: "That upload has expired. Choose the video again.", status: 404 };
    }
    // Joined (just now, or by a finish that stopped before it got this far, which may have kept its file too).
    await run(
      "INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, 'video', ?, ?, ?) ON CONFLICT (id) DO NOTHING",
      upload.file_id, upload.owner_id, upload.storage_key, upload.mime === "video/x-m4v" ? "video/mp4" : upload.mime, upload.size,
    );
    await run("DELETE FROM uploads WHERE id = ?", upload.id);
    await queueVideo(upload.look_id, upload.file_id, upload.seconds);
    return { done: true };
  } catch (err) {
    await run("UPDATE uploads SET finishing_at = NULL WHERE id = ?", upload.id).catch(() => {});
    throw err;
  }
}

/**
 * Throws away uploads nobody has added to for a day, and anything storage still holds of an upload the site no longer
 * knows (its look was deleted, say). Run by the clean-up (lib/cleanup.ts).
 */
export async function sweepUploads() {
  const cutoff = new Date(Date.now() - KEEP_MS).toISOString();
  for (const u of await all<Upload>(`SELECT ${COLUMNS} FROM uploads WHERE updated_at < ?`, cutoff)) await removeUpload(u);
  const known = new Set((await all<{ storage_upload_id: string }>("SELECT storage_upload_id FROM uploads")).map((u) => u.storage_upload_id));
  for (const u of await listMultipartUploads()) {
    if (!known.has(u.uploadId) && Date.parse(u.started) < Date.now() - KEEP_MS) {
      await abortMultipart(u.key, u.uploadId).catch((err) => console.error("[uploads] Couldn't throw away an abandoned upload.", err));
    }
  }
}
