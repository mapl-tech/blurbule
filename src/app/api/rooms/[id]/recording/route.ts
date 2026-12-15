import { getCurrentUser } from "@/lib/auth";
import { one, run, newId } from "@/lib/db";
import { getBooking, sessionEnd } from "@/lib/bookings";
import { getFile } from "@/lib/files";
import { putObject } from "@/lib/storage";
import { chunkKey, isPlaylist } from "@/lib/storage-keys";

/** The most one piece can be: the browser sends about 1 MB every 4 seconds (VideoRoom), and Netlify takes about 4.5 MB. */
const MAX_PIECE = 4 * 1024 ** 2;

// The expert's browser records the call (the artist full frame, the learner in a corner) and sends a piece here every
// few seconds, so a dropped connection loses at most the last few seconds. Each piece is kept in storage as it comes,
// named by where it starts in the recording, so the pieces join up in order (lib/storage-keys.ts). Once the session
// is over, the video worker joins them and makes the recording ready to watch (worker/video-worker.ts); until then
// /api/media sends them joined up as they are.
export async function POST(req: Request, ctx: RouteContext<"/api/rooms/[id]/recording">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  const b = await getBooking(id);
  if (!user || !b || user.id !== b.expert_id || !b.recording_consent) return Response.json({ error: "Not allowed" }, { status: 403 });
  // The last few seconds can arrive just after the session is settled: taken for a minute after it really ended, which
  // is later than booked when the look took longer (sessionEnd).
  const justEnded = (b.status === "completed" || b.status === "no_show_user") && Date.now() <= Date.parse(sessionEnd(b)) + 60_000;
  if (b.status !== "confirmed" && !justEnded) return Response.json({ error: "Session is not active" }, { status: 409 });

  const mime = (req.headers.get("content-type") ?? "video/webm").split(";")[0];
  if (!["video/webm", "video/mp4"].includes(mime)) return Response.json({ error: "Unsupported format" }, { status: 415 });
  const chunk = Buffer.from(await req.arrayBuffer());
  if (!chunk.length) return Response.json({ error: "Empty piece" }, { status: 400 });
  if (chunk.length > MAX_PIECE) return Response.json({ error: "Chunk too large" }, { status: 413 });

  let file = await getFile(b.recording_file);
  // A new part starts each time the expert (re)joins; every part stays available to both people. One already made
  // ready to watch takes no more pieces.
  if (!file || isPlaylist(file.path) || req.headers.get("x-recording-start") === "1") {
    const fid = newId();
    const folder = `${b.expert_id}/recording/${id}-${fid}`;
    await run("INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, 'recording', ?, ?, 0)", fid, b.expert_id, folder, mime);
    await run("UPDATE bookings SET recording_file = ? WHERE id = ?", fid, id);
    await run("INSERT INTO recordings (file_id, booking_id) VALUES (?, ?)", fid, id);
    file = (await getFile(fid))!;
  }
  // Where this piece starts: what the recording held before it. Taken in one step, so two pieces never get the same place.
  const end = (await one<{ size: number }>("UPDATE files SET size = size + ? WHERE id = ? RETURNING size", chunk.length, file.id))!.size;
  const offset = end - chunk.length;
  try {
    await putObject(chunkKey(file.path, offset, file.mime === "video/mp4" ? "mp4" : "webm"), chunk, file.mime);
  } catch (err) {
    // Not kept: the size goes back if nothing came after it, and the browser sends the piece again.
    await run("UPDATE files SET size = size - ? WHERE id = ? AND size = ?", chunk.length, file.id, end).catch(() => {});
    console.error(`[recording] Couldn't keep a piece of the recording of session ${id}.`, err);
    return Response.json({ error: "Not saved. Send it again." }, { status: 503 });
  }
  return Response.json({ ok: true });
}
