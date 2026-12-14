import "server-only";
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { PHOTO_WIDTHS } from "./media";
import { VARIANTS_DIR, absolutePath, type StoredFile } from "./files";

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
 * The photo at `width` in `format`, made on the first request and kept in storage/.variants under the file's id, so
 * deleteFile can find and remove every copy of a face. Never enlarged; turned upright from its EXIF; and, like every
 * sharp output, stripped of metadata such as the location a phone photo was taken at.
 * Quality is set high on purpose: these photos exist to show makeup, and banding on a blended shadow is a lie.
 */
export async function photoVariant(file: StoredFile, width: number, format: PhotoFormat): Promise<string> {
  const source = absolutePath(file);
  const out = join(VARIANTS_DIR, `${file.id}-${width}.${format}`);
  if (existsSync(out) && statSync(out).mtimeMs >= statSync(source).mtimeMs) return out;
  const resized = sharp(source).rotate().resize({ width, withoutEnlargement: true });
  const encoded =
    format === "avif"
      ? resized.avif({ quality: 62, effort: 4 })
      : format === "webp"
        ? resized.webp({ quality: 82 })
        : resized.jpeg({ quality: 84, mozjpeg: true });
  const bytes = await encoded.toBuffer();
  mkdirSync(VARIANTS_DIR, { recursive: true });
  // Written aside and renamed into place, so a request that arrives mid-write never reads half a photo.
  const temp = `${out}.${process.pid}-${Date.now()}.tmp`;
  writeFileSync(temp, bytes);
  renameSync(temp, out);
  return out;
}
