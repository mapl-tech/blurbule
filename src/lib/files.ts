import "server-only";
import { mkdirSync, createWriteStream, statSync, unlinkSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import { one, run, newId } from "./db";
import type { User } from "./auth";

export const STORAGE_DIR = join(process.cwd(), "storage");
/** Resized copies of photos, named <file id>-<width>.<format> (see photo-variants.ts). */
export const VARIANTS_DIR = join(process.cwd(), "storage", ".variants");

export type FileKind = "bare_photo" | "look_photo" | "video" | "recording";
export type StoredFile = {
  id: string;
  owner_id: string;
  kind: FileKind;
  path: string;
  mime: string;
  size: number;
};

// The most each kind of upload can be (the user, 2026-12-11: photos 10 MB; videos are compressed to 500 MB or less once
// they're in, see video-encode.ts, so an upload itself can be up to 4 GB).
const LIMITS: Record<FileKind, { maxBytes: number; mimes: string[] }> = {
  bare_photo: { maxBytes: 10 * 1024 ** 2, mimes: ["image/jpeg", "image/png", "image/webp"] },
  look_photo: { maxBytes: 10 * 1024 ** 2, mimes: ["image/jpeg", "image/png", "image/webp"] },
  video: { maxBytes: 4 * 1024 ** 3, mimes: ["video/mp4", "video/webm", "video/quicktime"] },
  recording: { maxBytes: 4 * 1024 ** 3, mimes: ["video/webm", "video/mp4"] },
};

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

export class UploadError extends Error {}

const tooLarge = (maxBytes: number) => `That file is too large (max ${Math.round(maxBytes / 1024 ** 2)} MB).`;

/** Photos are kept at most this many pixels on their longer side. */
const PHOTO_MAX_SIDE = 2400;

/** A photo's bytes, read into memory as they arrive, stopping as soon as it's bigger than `maxBytes`. */
async function readUpTo(file: File, maxBytes: number) {
  const parts: Buffer[] = [];
  let total = 0;
  for await (const part of Readable.fromWeb(file.stream() as import("node:stream/web").ReadableStream)) {
    total += (part as Buffer).length;
    if (total > maxBytes) throw new UploadError(tooLarge(maxBytes));
    parts.push(part as Buffer);
  }
  return Buffer.concat(parts);
}

/**
 * Every photo is checked and re-saved before it's kept (the user, 2026-12-11: automatic compression). It has to really
 * be a JPEG, PNG or WebP image; it's turned upright, kept at most 2400 pixels on its longer side, as a JPEG; and
 * re-saving drops everything hidden in the file, such as where it was taken. A JPEG our own pages already prepared (at
 * most 1600 pixels, nothing hidden in it) is kept exactly as it came, so it isn't compressed twice.
 */
async function preparePhoto(input: Buffer): Promise<Buffer> {
  const meta = await sharp(input, { failOn: "error" }).metadata().catch(() => null);
  if (!meta?.format || !["jpeg", "png", "webp"].includes(meta.format)) throw new UploadError("That file isn't a photo we can use. Try a JPG or PNG.");
  const ready =
    meta.format === "jpeg" && !meta.exif && !meta.icc && !meta.xmp && !meta.iptc && (meta.orientation ?? 1) === 1 &&
    Math.max(meta.width ?? 0, meta.height ?? 0) <= PHOTO_MAX_SIDE;
  if (ready) return input;
  try {
    return await sharp(input, { failOn: "error", limitInputPixels: 80_000_000 })
      .rotate()
      .resize({ width: PHOTO_MAX_SIDE, height: PHOTO_MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer();
  } catch {
    throw new UploadError("That photo couldn't be read. Try taking it again, or use a JPG or PNG.");
  }
}

/**
 * Keeps an uploaded file. Videos stream straight to disk (they can be large, so they're never held in memory); photos,
 * 10 MB at most, are read, checked and re-saved first (preparePhoto).
 */
export async function saveUpload(owner: User, kind: FileKind, file: File): Promise<StoredFile> {
  const limit = LIMITS[kind];
  const mime = file.type.split(";")[0];
  if (!limit.mimes.includes(mime)) {
    throw new UploadError(`That file type isn't supported. Use ${limit.mimes.map((m) => EXT[m].toUpperCase()).join(", ")}.`);
  }
  if (file.size > limit.maxBytes) throw new UploadError(tooLarge(limit.maxBytes));
  const id = newId();
  if (kind === "bare_photo" || kind === "look_photo") {
    const photo = await preparePhoto(await readUpTo(file, limit.maxBytes));
    const rel = `${owner.id}/${kind}/${id}.jpg`;
    const abs = join(STORAGE_DIR, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, photo);
    await run("INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, ?, ?, 'image/jpeg', ?)", id, owner.id, kind, rel, photo.length);
    return { id, owner_id: owner.id, kind, path: rel, mime: "image/jpeg", size: photo.length };
  }
  // A plain string rather than join(): a join() over request values made Turbopack trace the whole project into the
  // server output. The absolute path below is still built under STORAGE_DIR.
  const rel = `${owner.id}/${kind}/${id}.${EXT[mime]}`;
  const abs = join(STORAGE_DIR, rel);
  mkdirSync(dirname(abs), { recursive: true });
  await pipeline(Readable.fromWeb(file.stream() as import("node:stream/web").ReadableStream), createWriteStream(abs));
  const size = statSync(abs).size;
  if (size > limit.maxBytes || size === 0) {
    unlinkSync(abs);
    throw new UploadError(size === 0 ? "That file is empty." : tooLarge(limit.maxBytes));
  }
  await run("INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, ?, ?, ?, ?)", id, owner.id, kind, rel, mime, size);
  return { id, owner_id: owner.id, kind, path: rel, mime, size };
}

export async function getFile(id: string | null | undefined): Promise<StoredFile | undefined> {
  if (!id) return undefined;
  return await one<StoredFile>("SELECT id, owner_id, kind, path, mime, size FROM files WHERE id = ?", id);
}

export function absolutePath(file: StoredFile) {
  return join(STORAGE_DIR, file.path);
}

export async function deleteFile(id: string | null | undefined) {
  const file = await getFile(id);
  if (!file) return;
  const abs = absolutePath(file);
  if (existsSync(abs)) unlinkSync(abs);
  // Every resized copy goes too: deleting a face has to delete all of it.
  if (existsSync(VARIANTS_DIR)) {
    for (const name of readdirSync(VARIANTS_DIR)) if (name.startsWith(`${file.id}-`)) unlinkSync(join(VARIANTS_DIR, name));
  }
  await run("DELETE FROM files WHERE id = ?", id!);
}

export { mediaUrl } from "./media";

/**
 * Who may see a file:
 * - bare photos (face profiles): the owner, and staff when their work needs it (the user, 2026-12-11), on both sides:
 *   they're for matching and no learner or artist ever sees another's. An artist's looks carry their own before photos
 * - look photos (each look's before and finished photos): public once the look is published, unless its artist is hidden
 *   after missing a session; and always for learners who bought it
 * - tutorial videos: the expert who made them, and learners who bought the look
 * - session recordings: the two people in that session
 * Admins can see everything, to help people and look into problems.
 */
export async function canAccessFile(file: StoredFile, viewer: User | null): Promise<boolean> {
  if (viewer?.id === file.owner_id) return true;
  if (viewer?.role === "admin") return true;
  switch (file.kind) {
    case "bare_photo":
      return false;
    case "look_photo":
      return !!await one(
        // Not a hidden artist's (bookings.hideArtist), except for those who bought the look.
        `SELECT 1 FROM looks l JOIN expert_profiles e ON e.user_id = l.expert_id
          WHERE ? IN (l.photo_before, l.photo_front, l.photo_left, l.photo_right)
            AND ((l.status = 'published' AND e.hidden_at IS NULL) OR EXISTS (SELECT 1 FROM purchases p WHERE p.look_id = l.id AND p.user_id = ?))`,
        file.id,
        viewer?.id ?? "",
      );
    case "video":
      return (
        !!viewer &&
        !!await one(
          `SELECT 1 FROM looks l JOIN purchases p ON p.look_id = l.id WHERE l.video_file = ? AND p.user_id = ?`,
          file.id,
          viewer.id,
        )
      );
    case "recording":
      return (
        !!viewer &&
        !!await one(
          `SELECT 1 FROM recordings r JOIN bookings b ON b.id = r.booking_id WHERE r.file_id = ? AND (b.user_id = ? OR b.expert_id = ?)`,
          file.id,
          viewer.id,
          viewer.id,
        )
      );
  }
}
