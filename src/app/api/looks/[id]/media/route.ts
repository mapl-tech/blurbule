import { getCurrentUser } from "@/lib/auth";
import { run } from "@/lib/db";
import { getLook } from "@/lib/queries";
import { saveUpload, deleteFile, UploadError } from "@/lib/files";

// A look is a before and a finished photo (the user, 2026-12-12): side views are no longer taken.
const SLOTS = { before: "photo_before", front: "photo_front" } as const;

// Upload a look's before photo (the artist bare-faced) or its finished photo (front), as the raw request body. Its
// tutorial video goes straight from the artist's browser to storage instead, in pieces (/api/uploads).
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
    const saved = await saveUpload(user, "look_photo", file);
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
