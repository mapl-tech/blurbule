import "server-only";
import sharp from "sharp";
import { PHOTO_WIDTHS } from "./media";
import { one } from "./db";
import type { StoredFile } from "./files";
import { deleteObject, getBytes, putObject } from "./storage";
import { variantKey } from "./storage-keys";

export type PhotoFormat = "avif" | "webp" | "jpeg";

/** The most compact format the browser says it accepts. */
export function pickFormat(accept: string | null): PhotoFormat {
  if (accept?.includes("image/avif")) return "avif";
  if (accept?.includes("image/webp")) return "webp";
  return "jpeg";
}

export function isPhotoWidth(w: number): boolean {
  return (PHOTO_WIDTHS as readonly number[]).includes(w);
}

/**
 * The photo at `width` in `format`, made on the first request and kept in storage under the file's id
 * (.variants/<id>-<width>.<format>), so deleting the photo finds and removes every copy of a face. Never enlarged;
 * turned upright from its EXIF; and, like every sharp output, stripped of metadata such as the location a phone photo
 * was taken at. Null when the photo itself isn't in storage.
 * Quality is set high on purpose: these photos exist to show makeup, and banding on a blended shadow is a lie.
 * A photo is never changed once kept (a new one gets a new id), so a copy, once made, stays right.
 */
export async function photoVariant(file: StoredFile, width: number, format: PhotoFormat): Promise<Buffer | null> {
  const key = variantKey(file.id, width, format);
  const kept = await getBytes(key);
  if (kept) return kept;
  const source = await getBytes(file.path);
  if (!source) return null;
  const resized = sharp(source).rotate().resize({ width, withoutEnlargement: true });
  const encoded =
    format === "avif"
      ? resized.avif({ quality: 62, effort: 4 })
      : format === "webp"
        ? resized.webp({ quality: 82 })
        : resized.jpeg({ quality: 84, mozjpeg: true });
  const bytes = await encoded.toBuffer();
  // Kept for next time. If that fails, this one is still answered, and the copy is made again on the next request.
  try {
    await putObject(key, bytes, `image/${format}`);
    // Deleted while the copy was being made: the copy goes too, rather than waiting for the clean-up.
    if (!(await one("SELECT 1 FROM files WHERE id = ?", file.id))) await deleteObject(key);
  } catch (err) {
    console.error(`[photos] Couldn't keep a smaller copy of ${file.id}.`, err);
  }
  return bytes;
}
