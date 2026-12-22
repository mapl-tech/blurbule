// Where each kind of file is kept in storage (lib/storage.ts). Shared by the site and the video worker
// (worker/video-worker.ts), which runs this file in plain Node, so it imports nothing and uses no TypeScript-only syntax.
//
//   <owner>/bare_photo/<file id>.jpg, <owner>/look_photo/<file id>.jpg    photos, as checked and saved (lib/files.ts)
//   .variants/<file id>-<width>.<format>                                   a photo's smaller copies (lib/photo-variants.ts)
//   <owner>/video/<file id>.<mp4|mov|webm>                                 a tutorial video as the artist uploaded it
//   <owner>/video/<file id>/index.m3u8 and its pieces                      a tutorial video ready to watch
//   <owner>/video/<file id>/speech.mp3                                     its sound, for drafting its captions
//   <owner>/recording/<booking id>-<file id>/<offset>.<webm|mp4>          a session recording in pieces: one, as Cloudflare
//                                                                          recorded it (lib/call-recordings.ts), or as the
//                                                                          artist's browser sent it (before 2026-12-18)
//   <owner>/recording/<booking id>-<file id>/index.m3u8 and its pieces    a session recording ready to watch
//
// A file's row in the database (files.path) holds its key: the photo or upload itself, a playlist, or for a recording
// still in the pieces it arrived in, the folder they're in.

/** What a video that's ready to watch is stored as: a playlist (HLS) of short pieces. */
export const HLS_MIME = "application/vnd.apple.mpegurl";
/** A ready video's playlist, in its folder. */
export const PLAYLIST = "index.m3u8";
/** How long each piece of a ready video is, in seconds. */
export const SEGMENT_SECONDS = 6;
/** A piece of a ready video: its number, then its size in bytes ("00012-834512.ts"), so what's watched can be added up. */
export const SEGMENT_NAME = /^(\d{5})-(\d{1,10})\.ts$/;
/**
 * A ready tutorial video's sound on its own, next to its pieces: mono, 16 kHz, the form speech-to-text takes, as an MP3,
 * which every browser decodes. The artist's captions are drafted from it (components/TranscriptEditor.tsx).
 */
export const SPEECH = "speech.mp3";

/** A photo's smaller copy. */
export const variantKey = (fileId: string, width: number, format: string) => `.variants/${fileId}-${width}.${format}`;
/** The start of every smaller copy of a photo. */
export const variantsPrefix = (fileId: string) => `.variants/${fileId}-`;

/** Whether a file's key is a ready video's playlist. */
export const isPlaylist = (path: string) => path.endsWith(`/${PLAYLIST}`);
/** The folder a ready video's pieces are in, with its closing slash. */
export const folderOf = (playlistPath: string) => playlistPath.slice(0, playlistPath.lastIndexOf("/") + 1);

/** Where a piece of a recording goes, by where it starts in the recording, so the pieces list in order. */
export const chunkKey = (folder: string, offset: number, ext: string) => `${folder}/${String(offset).padStart(12, "0")}.${ext}`;

const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/**
 * The file a stored key belongs to, read from the key itself (see the layout above), or null when the key doesn't
 * follow it. The clean-up uses this to find what no file in the database owns (lib/cleanup.ts).
 */
export function fileIdOfKey(key: string): string | null {
  const parts = key.split("/");
  if (parts[0] === ".variants") return parts[1]?.match(ID)?.[0] ?? null;
  if (parts.length < 3) return null;
  // The last id in the third part: "<id>.jpg", "<id>", or "<booking id>-<id>".
  return parts[2].match(ID)?.at(-1) ?? null;
}
