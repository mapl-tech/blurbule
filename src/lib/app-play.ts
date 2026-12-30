import "server-only";
import { seal, unseal } from "./sealed";
import { userForSession, type User } from "./auth";
import { canAccessFile, getFile, isReadyVideo, type StoredFile } from "./files";

// Playing a video in the iPhone app. Its player (AVPlayer) fetches a video's playlist and then each 6-second piece by
// itself, and can't add the app's sign-in key to those requests. So the app asks for a play pass: the video, the person,
// their app sign-in and an end time, sealed (lib/sealed.ts: AES-256-GCM, so it can't be read or changed) into the path of
// the video's address. Every piece is then checked as the site's own player is (api/media/[id]/[segment]): the sign-in
// must still work and the person must still have the video, so logging out, a refund or a paused purchase stops it at
// the next piece. A pass lasts PASS_HOURS; the app asks for a new one when it starts playing again.

const PURPOSE = "app-play";
export const PASS_HOURS = 4;

/** `l`: the look whose tutorial it is, for its captions; none for a session recording. */
type Pass = { p: typeof PURPOSE; f: string; s: string; e: number; l?: string };

/** A pass to play file `fileId` (look `lookId`'s tutorial) with the app sign-in `sessionKey`, for PASS_HOURS. URL-safe. */
export function makePass(fileId: string, sessionKey: string, lookId?: string, now = Date.now()): string {
  const pass: Pass = { p: PURPOSE, f: fileId, s: sessionKey, e: now + PASS_HOURS * 3600_000, ...(lookId ? { l: lookId } : {}) };
  return Buffer.from(seal(JSON.stringify(pass)), "utf8").toString("base64url");
}

/**
 * The video and person a pass is for, if it's genuine, unexpired, its sign-in still works and they still have the
 * video; otherwise null.
 */
export async function readPass(text: string, now = Date.now()): Promise<{ file: StoredFile; user: User; lookId: string | null } | null> {
  let pass: Pass;
  try {
    pass = JSON.parse(unseal(Buffer.from(text, "base64url").toString("utf8")));
  } catch {
    return null;
  }
  if (pass?.p !== PURPOSE || typeof pass.f !== "string" || typeof pass.s !== "string" || !(pass.e > now)) return null;
  const [file, user] = await Promise.all([getFile(pass.f), userForSession(pass.s)]);
  if (!file || !user || (file.kind !== "video" && file.kind !== "recording")) return null;
  return (await canAccessFile(file, user)) ? { file, user, lookId: typeof pass.l === "string" ? pass.l : null } : null;
}

/**
 * The address the app plays: a ready video's playlist, with its captions as a second playlist beside it when it has
 * any (`captioned`), or the video file itself while it's being made ready.
 */
export const playPath = (pass: string, file: Pick<StoredFile, "path">, captioned: boolean) =>
  `/api/app/play/${pass}/${!isReadyVideo(file) ? "video" : captioned ? "main.m3u8" : "index.m3u8"}`;
