import { getCurrentUser } from "@/lib/auth";
import { run } from "@/lib/db";
import { getLook } from "@/lib/queries";
import { saveUpload, deleteFile, UploadError } from "@/lib/files";
import { queueVideo } from "@/lib/video-jobs";

// A look is a before and a finished photo (the user, 2026-12-12): side views are no longer taken.
const SLOTS = { before: "photo_before", front: "photo_front", video: "video_file" } as const;

// Upload a look's before photo (the artist bare-faced), its finished photo (front)
// or its tutorial video, as the raw request body. Videos are normally sent in pieces through /api/uploads, so a dropped
// connection can carry on; one sent here whole takes the same path afterwards: it's compressed before the look uses it.
export async function POST(req: Request, ctx: RouteContext<"/api/looks/[id]/media">) {
  const { id } = await ctx.params;
  const slot = new URL(req.url).searchParams.get("slot") as keyof typeof SLOTS | null;
  const user = await getCurrentUser();
  const look = await getLook(id);
  if (!user || !look || look.expert_id !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  if (!slot || !Object.hasOwn(SLOTS, slot)) return Response.json({ error: "Unknown slot" }, { status: 400 });

  const type = req.headers.get("content-type") ?? "";
  const size = Number(req.headers.get("content-length") ?? 0);
  if (!req.body) return Response.json({ error: "No file" }, { status: 400 });
  // Wrap the streamed body as a File-like object for saveUpload.
  const file = { type, size, stream: () => req.body! } as unknown as File;

  try {
    const saved = await saveUpload(user, slot === "video" ? "video" : "look_photo", file);
    if (slot === "video") {
      // The length the artist's browser read from the file, if it could, for when ffmpeg can't read it here.
      const seconds = Math.round(Number(new URL(req.url).searchParams.get("seconds")));
      await queueVideo(id, saved.id, seconds > 0 && seconds <= 86_400 ? seconds : null);
      return Response.json({ ok: true, id: saved.id, processing: true });
    }
    const column = SLOTS[slot];
    const old = look[column];
    await run(`UPDATE looks SET ${column} = ? WHERE id = ?`, saved.id, id);
    await deleteFile(old);
    return Response.json({ ok: true, id: saved.id });
  } catch (err) {
    if (err instanceof UploadError) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
