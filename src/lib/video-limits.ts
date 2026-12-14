/** Tutorial videos (the user, 2026-12-11), for the server and the artist's browser alike. */
export const VIDEO_LIMITS = {
  /** The most an upload can be, as it comes off a phone or camera. */
  uploadBytes: 4 * 1024 ** 3,
  /** The longest a tutorial can be. */
  seconds: 45 * 60,
  /** The most the copy we keep can be: every upload is compressed to this or less (worker/encode.ts). */
  storedBytes: 500 * 1024 ** 2,
} as const;

/** Lengths are read a little differently by phones, editors and ffmpeg: this much over 45 minutes still counts as 45. */
export const LENGTH_GRACE_SECONDS = 5;
