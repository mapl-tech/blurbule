import { readFileSync } from "node:fs";
import { join } from "node:path";
import { putObject } from "../src/lib/storage.ts";
import { HLS_MIME, PLAYLIST, SPEECH } from "../src/lib/storage-keys.ts";
import type { Encoded } from "./encode.ts";

/**
 * Puts a finished playlist and its pieces (and a tutorial's sound on its own) in storage under `folder`, four at a
 * time, the playlist last: what's in storage is never a playlist missing pieces. Used by the video worker, and by
 * scripts/copy-storage.ts for the videos the site had before storage moved.
 */
export async function uploadPlaylist(dir: string, folder: string, made: Extract<Encoded, { ok: true }>, signal?: AbortSignal) {
  const pieces = made.files.map((name) => ({ name, type: "video/mp2t" }));
  if (made.speech) pieces.push({ name: SPEECH, type: "audio/mpeg" });
  const send = async () => {
    for (let piece = pieces.shift(); piece; piece = pieces.shift()) {
      signal?.throwIfAborted();
      await putObject(`${folder}${piece.name}`, readFileSync(join(dir, piece.name)), piece.type);
    }
  };
  await Promise.all([send(), send(), send(), send()]);
  signal?.throwIfAborted();
  await putObject(`${folder}${PLAYLIST}`, readFileSync(join(dir, PLAYLIST)), HLS_MIME);
}
