import "server-only";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { all, one, run, newId, nowIso } from "./db";
import { STORAGE_DIR } from "./files";
import { LENGTH_GRACE_SECONDS, VIDEO_LIMITS } from "./video-limits";
import { freeBytes, queueVideo } from "./video-jobs";

// ---------------------------------------------------------------------------------------------
// Tutorial video uploads, sent in pieces (the user, 2026-12-11: "resume where supported"): a dropped connection, a
// closed laptop or a reload carries on from the last piece that arrived instead of starting again. When the last piece
// is in, the upload joins the queue to be compressed (video-jobs.ts). Unfinished uploads are cleared after a day.
// ---------------------------------------------------------------------------------------------

/** Pieces arrive here as <upload id>.part until the upload is complete. */
export const UPLOADS_DIR = `${STORAGE_DIR}/.uploads`;
/** The size of each piece the browser sends. */
export const CHUNK_BYTES = 8 * 1024 ** 2;
/** The most one piece can be. */
export const MAX_CHUNK_BYTES = 16 * 1024 ** 2;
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
};

const partOf = (id: string) => `${UPLOADS_DIR}/${id}.part`;

export async function getUpload(id: string) {
  return await one<Upload>("SELECT id, owner_id, look_id, name, size, mime, seconds, received, updated_at FROM uploads WHERE id = ?", id);
}

export async function removeUpload(id: string) {
  rmSync(partOf(id), { force: true });
  await run("DELETE FROM uploads WHERE id = ?", id);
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

/**
 * Starts an upload for a look, or finds the one its artist already began with the same file, to carry on. A look has
 * one upload at a time: an unfinished one for a different file is dropped.
 */
export async function startUpload(ownerId: string, lookId: string, file: { name: string; size: number; type: string; seconds?: number | null }):
  Promise<{ upload: Upload } | { error: string }> {
  const problem = videoProblem(file);
  if (problem) return { error: problem };
  const same = await one<{ id: string }>("SELECT id FROM uploads WHERE owner_id = ? AND look_id = ? AND name = ? AND size = ?", ownerId, lookId, file.name, file.size);
  if (same && existsSync(partOf(same.id))) {
    await run("UPDATE uploads SET updated_at = ? WHERE id = ?", nowIso(), same.id);
    return { upload: (await getUpload(same.id))! };
  }
  // Room for the upload and for its compressed copy, with some to spare.
  if (freeBytes() < file.size + VIDEO_LIMITS.storedBytes + 2 * 1024 ** 3) {
    console.error("[uploads] A video was turned away: the disk is nearly full.");
    return { error: "We can’t take new videos just now. Please try again later." };
  }
  for (const old of await all<{ id: string }>("SELECT id FROM uploads WHERE look_id = ?", lookId)) await removeUpload(old.id);
  const id = newId();
  mkdirSync(UPLOADS_DIR, { recursive: true });
  writeFileSync(partOf(id), "");
  await run(
    "INSERT INTO uploads (id, owner_id, look_id, name, size, mime, seconds) VALUES (?, ?, ?, ?, ?, ?, ?)",
    id, ownerId, lookId, file.name.slice(0, 255), file.size, videoType(file)!,
    file.seconds && file.seconds > 0 ? Math.round(file.seconds) : null,
  );
  return { upload: (await getUpload(id))! };
}

declare global {
  var __mmuUploadLocks: Set<string> | undefined;
}
const locks = (globalThis.__mmuUploadLocks ??= new Set());

export type ChunkResult =
  | { received: number; done?: boolean }
  | { conflict: number }
  | { error: string; status: number };

/**
 * Adds the next piece of an upload at `offset`, which has to be where the upload has got to (a piece sent twice, or
 * out of order, is turned away with where it has got to). With the last piece, the upload joins the queue.
 */
export async function addChunk(upload: Upload, offset: number, chunk: Uint8Array): Promise<ChunkResult> {
  if (locks.has(upload.id)) return { conflict: upload.received };
  locks.add(upload.id);
  try {
    const now = await getUpload(upload.id);
    if (!now) return { error: "That upload has expired. Choose the video again.", status: 404 };
    const part = partOf(now.id);
    if (!existsSync(part)) {
      await removeUpload(now.id);
      return { error: "That upload has expired. Choose the video again.", status: 404 };
    }
    // What's on disk is what counts, if the two ever disagree (the server stopped mid-write, say).
    const onDisk = statSync(part).size;
    if (onDisk < now.received) {
      await run("UPDATE uploads SET received = ? WHERE id = ?", onDisk, now.id);
      return { conflict: onDisk };
    }
    if (offset !== now.received) return { conflict: now.received };
    if (!chunk.length || chunk.length > MAX_CHUNK_BYTES || offset + chunk.length > now.size) {
      return { error: "That piece of the video doesn’t fit. Choose the video again.", status: 400 };
    }
    const fd = openSync(part, "r+");
    try {
      writeSync(fd, chunk, 0, chunk.length, offset);
    } finally {
      closeSync(fd);
    }
    const received = offset + chunk.length;
    await run("UPDATE uploads SET received = ?, updated_at = ? WHERE id = ?", received, nowIso(), now.id);
    if (received < now.size) return { received };
    await finishUpload({ ...now, received });
    return { received, done: true };
  } finally {
    locks.delete(upload.id);
  }
}

/** The whole video is in: it's kept as a file of the artist's and joins the queue to be compressed. */
async function finishUpload(u: Upload) {
  const fileId = newId();
  const rel = `${u.owner_id}/video/${fileId}.${VIDEO_TYPES[u.mime]}`;
  mkdirSync(`${STORAGE_DIR}/${u.owner_id}/video`, { recursive: true });
  renameSync(partOf(u.id), `${STORAGE_DIR}/${rel}`);
  await run(
    "INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, 'video', ?, ?, ?)",
    fileId, u.owner_id, rel, u.mime === "video/x-m4v" ? "video/mp4" : u.mime, u.size,
  );
  await run("DELETE FROM uploads WHERE id = ?", u.id);
  await queueVideo(u.look_id, fileId, u.seconds);
}

/** Clears uploads nobody has added to for a day, and any piece left without its upload. */
export async function sweepUploads() {
  for (const u of await all<{ id: string }>("SELECT id FROM uploads WHERE updated_at < ?", new Date(Date.now() - KEEP_MS).toISOString())) await removeUpload(u.id);
  if (!existsSync(UPLOADS_DIR)) return;
  const live = new Set((await all<{ id: string }>("SELECT id FROM uploads")).map((u) => u.id));
  for (const name of readdirSync(UPLOADS_DIR)) {
    const id = name.replace(/\.part$/, "");
    if (!live.has(id) && Date.now() - statSync(`${UPLOADS_DIR}/${name}`).mtimeMs > 3_600_000) rmSync(`${UPLOADS_DIR}/${name}`, { force: true });
  }
}
