import { appendFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { getCurrentUser } from "@/lib/auth";
import { run, newId } from "@/lib/db";
import { getBooking } from "@/lib/bookings";
import { getFile, STORAGE_DIR } from "@/lib/files";

// The expert's browser records the call (the artist full frame, the learner in a corner) and streams chunks here every
// few seconds, so a dropped connection loses at most the last few seconds.
export async function POST(req: Request, ctx: RouteContext<"/api/rooms/[id]/recording">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  const b = await getBooking(id);
  if (!user || !b || user.id !== b.expert_id || !b.recording_consent) return Response.json({ error: "Not allowed" }, { status: 403 });
  // The last few seconds can arrive just after the session is settled at its booked end: taken for a minute after it.
  const justEnded = (b.status === "completed" || b.status === "no_show_user") && Date.now() <= Date.parse(b.ends_at) + 60_000;
  if (b.status !== "confirmed" && !justEnded) return Response.json({ error: "Session is not active" }, { status: 409 });

  const mime = (req.headers.get("content-type") ?? "video/webm").split(";")[0];
  if (!["video/webm", "video/mp4"].includes(mime)) return Response.json({ error: "Unsupported format" }, { status: 415 });
  const chunk = Buffer.from(await req.arrayBuffer());
  if (chunk.length > 50 * 1024 ** 2) return Response.json({ error: "Chunk too large" }, { status: 413 });

  let file = await getFile(b.recording_file);
  // A new segment starts each time the expert (re)joins; every segment stays available to both people.
  if (!file || req.headers.get("x-recording-start") === "1") {
    const fid = newId();
    const rel = join(b.expert_id, "recording", `${id}-${fid}.${mime === "video/mp4" ? "mp4" : "webm"}`);
    mkdirSync(dirname(join(STORAGE_DIR, rel)), { recursive: true });
    await run("INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, 'recording', ?, ?, 0)", fid, b.expert_id, rel, mime);
    await run("UPDATE bookings SET recording_file = ? WHERE id = ?", fid, id);
    await run("INSERT INTO recordings (file_id, booking_id) VALUES (?, ?)", fid, id);
    file = (await getFile(fid))!;
  }
  appendFileSync(join(STORAGE_DIR, file.path), chunk);
  await run("UPDATE files SET size = size + ? WHERE id = ?", chunk.length, file.id);
  return Response.json({ ok: true });
}
