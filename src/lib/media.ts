export const mediaUrl = (id: string | null | undefined) => (id ? `/api/media/${id}` : null);

/** The widths the media route makes of a photo. The sample photos are 640px wide; a larger upload stops at 960. */
export const PHOTO_WIDTHS = [160, 320, 480, 640, 960] as const;

/**
 * A srcset for a photo the media route serves. The browser picks the narrowest width that covers the slot, and each one
 * comes back as AVIF or WebP where the browser takes it, so a face in a 56px circle costs a few kilobytes, not the
 * whole original. Anything that is not a media-route URL (a local preview, say) gets no srcset.
 */
export function photoSrcSet(url: string | null | undefined) {
  if (!url?.startsWith("/api/media/")) return undefined;
  return PHOTO_WIDTHS.map((w) => `${url}?w=${w} ${w}w`).join(", ");
}
