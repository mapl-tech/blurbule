import "server-only";
import { Readable } from "node:stream";
import sharp from "sharp";
import { afterCommit, one, run, newId } from "./db";
import type { User } from "./auth";
import { deleteObject, deletePrefix, putObject } from "./storage";
import { SPEECH, folderOf, isPlaylist, variantsPrefix } from "./storage-keys";
import { mediaUrl } from "./media";
import { PAUSED_SQL, TAX_GIVEN } from "./card-sql";
import { canSeeTryPhoto } from "./try-access";

export type FileKind = "bare_photo" | "look_photo" | "video" | "recording" | "try_photo";
export type StoredFile = {
  id: string;
  owner_id: string;
  kind: FileKind;
  /** Its key in storage (lib/storage-keys.ts). */
  path: string;
  mime: string;
  size: number;
};

/**
 * The most a photo can be when it arrives. Our pages make every photo a JPEG of 1600 pixels or less before sending it
 * (PhotoSlot's prepareImage), usually well under 2 MB, whatever was chosen (the user, 2026-12-11: photos up to 10 MB).
 * Netlify takes requests of about 4.5 MB at most, so this is the most that can arrive anyway.
 */
const PHOTO_MAX_BYTES = 4 * 1024 ** 2;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

export class UploadError extends Error {}

/** Photos are kept at most this many pixels on their longer side. */
const PHOTO_MAX_SIDE = 2400;

/** A photo's bytes, read into memory as they arrive, stopping as soon as it's bigger than `maxBytes`. */
async function readUpTo(file: File, maxBytes: number) {
  const parts: Buffer[] = [];
  let total = 0;
  for await (const part of Readable.fromWeb(file.stream() as import("node:stream/web").ReadableStream)) {
    total += (part as Buffer).length;
    if (total > maxBytes) throw new UploadError(tooLarge());
    parts.push(part as Buffer);
  }
  return Buffer.concat(parts);
}

const tooLarge = () => `That photo is too large (max ${PHOTO_MAX_BYTES / 1024 ** 2} MB). Try taking it again.`;

/**
 * Every photo is checked and re-saved before it's kept (the user, 2026-12-11: automatic compression). It has to really
 * be a JPEG, PNG or WebP image; it's turned upright, kept at most 2400 pixels on its longer side, as a JPEG; and
 * re-saving drops everything hidden in the file, such as where it was taken. A JPEG our own pages already prepared (at
 * most 1600 pixels, nothing hidden in it) is kept exactly as it came, so it isn't compressed twice.
 */
async function preparePhoto(input: Buffer): Promise<Buffer> {
  const meta = await sharp(input, { failOn: "error" }).metadata().catch(() => null);
  if (!meta?.format || !["jpeg", "png", "webp"].includes(meta.format)) throw new UploadError("That file isn’t a photo we can use. Try a JPG, PNG or WebP.");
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
    throw new UploadError("That photo couldn’t be read. Try taking it again, or use a JPG, PNG or WebP.");
  }
}

/**
 * Keeps a photo: checked and re-saved (preparePhoto), then put in storage. Tutorial videos don't come through here:
 * they go straight from the artist's browser to storage, in pieces (lib/uploads.ts).
 */
export async function saveUpload(owner: Pick<User, "id">, kind: "bare_photo" | "look_photo" | "try_photo", file: File): Promise<StoredFile> {
  const mime = file.type.split(";")[0];
  if (!PHOTO_TYPES.includes(mime)) throw new UploadError("That file type isn’t supported. Use a JPG, PNG or WebP.");
  if (file.size > PHOTO_MAX_BYTES) throw new UploadError(tooLarge());
  const photo = await preparePhoto(await readUpTo(file, PHOTO_MAX_BYTES));
  const id = newId();
  const path = `${owner.id}/${kind}/${id}.jpg`;
  await putObject(path, photo, "image/jpeg");
  await run("INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, ?, ?, 'image/jpeg', ?)", id, owner.id, kind, path, photo.length);
  return { id, owner_id: owner.id, kind, path, mime: "image/jpeg", size: photo.length };
}

export async function getFile(id: string | null | undefined): Promise<StoredFile | undefined> {
  if (!id) return undefined;
  return await one<StoredFile>("SELECT id, owner_id, kind, path, mime, size FROM files WHERE id = ?", id);
}

/** Whether a file is a video ready to watch: a playlist of short pieces (lib/storage-keys.ts). */
export const isReadyVideo = (file: Pick<StoredFile, "path">) => isPlaylist(file.path);

/**
 * Whether a recording is kept whole, as one MP4 in its folder (storage-keys chunkKey at 0): one Cloudflare recorded
 * (lib/call-recordings.ts), or the video worker's join of a session's parts. Both are marked shrunk when they're kept,
 * so the worker never makes them a playlist, and they're watched as they are: the website joins them up through
 * api/media, the iPhone app's player gets a link to the file (api/app/play). A recording still in the pieces an artist's
 * browser sent (before 2026-12-18) isn't, until the worker has made it ready.
 */
export async function isWholeRecording(file: Pick<StoredFile, "id" | "kind" | "mime" | "path">): Promise<boolean> {
  if (file.kind !== "recording" || file.mime !== "video/mp4" || isPlaylist(file.path)) return false;
  return !!(await one<{ x: number }>("SELECT 1 AS x FROM recordings WHERE file_id = ? AND shrunk_at IS NOT NULL", file.id));
}

/**
 * What a page needs to play a stored video (components/StoredVideo.tsx): its address, and whether it's a playlist of
 * pieces. For a tutorial, also where its captions are drafted from: its sound on its own once it's ready to watch
 * (SPEECH), else the video file itself.
 */
export type VideoSource = { url: string; hls: boolean; soundUrl: string; soundOnly: boolean };

export async function videoSource(id: string | null | undefined): Promise<VideoSource | null> {
  const file = await getFile(id);
  if (!file) return null;
  const url = mediaUrl(file.id)!;
  const hls = isReadyVideo(file);
  return { url, hls, soundUrl: hls ? `${url}/${SPEECH}` : url, soundOnly: hls };
}

/**
 * Removes what a file keeps in storage: the photo and every smaller copy of it, an upload, or a video's or recording's
 * whole folder of pieces. A failure is logged, and the clean-up removes what's left (lib/cleanup.ts).
 */
export async function removeStored(file: Pick<StoredFile, "id" | "kind" | "path" | "mime">) {
  try {
    if (isPlaylist(file.path)) await deletePrefix(folderOf(file.path));
    // A recording still in the pieces it arrived in: its key is their folder.
    else if (file.kind === "recording") await deletePrefix(`${file.path}/`);
    else {
      await deleteObject(file.path);
      // Every resized copy goes too: deleting a face has to delete all of it.
      if (file.kind === "bare_photo" || file.kind === "look_photo" || file.kind === "try_photo") await deletePrefix(variantsPrefix(file.id));
    }
  } catch (err) {
    console.error(`[files] Couldn't remove file ${file.id} from storage. The clean-up will.`, err);
  }
}

/**
 * Deletes a file: its row first, so nothing serves it from then on, then what it keeps in storage, once the change is
 * committed if this is part of a transaction (afterCommit).
 */
export async function deleteFile(id: string | null | undefined) {
  const file = await getFile(id);
  if (!file) return;
  await run("DELETE FROM files WHERE id = ?", file.id);
  await afterCommit(() => removeStored(file));
}

export { mediaUrl };

/**
 * Who may see a file:
 * - bare photos (face profiles): the owner, and staff when their work needs it (the user, 2026-12-11), on both sides:
 *   they're for matching and no learner or artist ever sees another's. An artist's looks carry their own before photos
 * - look photos (each look's before and finished photos): public once the look is published, unless its artist is hidden
 *   after missing a session or hasn't given their tax information yet; and always for learners who bought it, or bought
 *   or booked it before they were replaced
 * - tutorial videos: the expert who made them, and learners who bought the look: its video now, and the one in the
 *   version they bought, which they keep after the artist replaces it (lib/snapshots.ts)
 * - session recordings: the two people in that session
 * - Tries' photos (lib/tries.ts): members only, signed in, while the Try is on a look that shows Tries, not hidden by our
 *   team, and neither member has blocked the other
 * A learner's tutorial or recording is paused while a bank dispute of what they paid for it, ruled theirs, is unpaid.
 * Admins can see everything, to help people and look into problems.
 */
export async function canAccessFile(file: StoredFile, viewer: User | null): Promise<boolean> {
  if (viewer && viewer.id === file.owner_id) return true;
  if (viewer?.role === "admin") return true;
  switch (file.kind) {
    case "bare_photo":
      return false;
    case "look_photo":
      return !!await one(
        // Not a hidden artist's (bookings.hideArtist), except for those who bought the look. A photo the artist has
        // since replaced stays for the learners who paid for the look as it was (lib/snapshots.ts).
        `SELECT 1 FROM looks l JOIN expert_profiles e ON e.user_id = l.expert_id
          WHERE ? IN (l.photo_before, l.photo_front, l.photo_left, l.photo_right)
            AND ((l.status = 'published' AND e.hidden_at IS NULL AND ${TAX_GIVEN("e")}) OR EXISTS (SELECT 1 FROM purchases p WHERE p.look_id = l.id AND p.user_id = ?))
         UNION ALL
         SELECT 1 FROM look_snapshots s JOIN payments pay ON pay.snapshot_id = s.id
          WHERE ? IN (s.photo_before, s.photo_front) AND pay.user_id = ? AND pay.status IN ('paid','authorized','released','refunded')
         LIMIT 1`,
        file.id,
        viewer?.id ?? "",
        file.id,
        viewer?.id ?? "",
      );
    case "video":
      return (
        !!viewer &&
        !!await one(
          // Not while a bank dispute of the payment, ruled theirs, is unpaid (PAUSED_SQL).
          `SELECT 1 FROM looks l JOIN purchases p ON p.look_id = l.id WHERE l.video_file = ? AND p.user_id = ? AND NOT ${PAUSED_SQL("p.payment_id")}
           UNION ALL
           SELECT 1 FROM purchases p JOIN payments pay ON pay.id = p.payment_id JOIN look_snapshots s ON s.id = pay.snapshot_id
            WHERE s.video_file = ? AND p.user_id = ? AND NOT ${PAUSED_SQL("p.payment_id")}
           LIMIT 1`,
          file.id,
          viewer.id,
          file.id,
          viewer.id,
        )
      );
    case "try_photo":
      return !!viewer && (await canSeeTryPhoto(file.id, viewer.id));
    case "recording":
      return (
        !!viewer &&
        !!await one(
          // The learner's, not while a bank dispute of the session's payment, ruled theirs, is unpaid (PAUSED_SQL).
          `SELECT 1 FROM recordings r JOIN bookings b ON b.id = r.booking_id
            WHERE r.file_id = ? AND (b.expert_id = ? OR (b.user_id = ? AND NOT ${PAUSED_SQL("b.payment_id")}))`,
          file.id,
          viewer.id,
          viewer.id,
        )
      );
  }
}
