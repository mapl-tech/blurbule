import { getCurrentUser } from "@/lib/auth";
import { run } from "@/lib/db";
import { getLook } from "@/lib/queries";
import { saveUpload, UploadError } from "@/lib/files";
import { deleteReplacedPhoto } from "@/lib/snapshots";
import { allTicked, editAsksTicks, keepEditTicks, EDIT_TICKS_MISSING } from "@/lib/checklists";

// A look is a before and a finished photo (the user, 2026-12-12): side views are no longer taken.
const SLOTS = { before: "photo_before", front: "photo_front" } as const;

// Upload a look's before photo (the artist bare-faced) or its finished photo (front), as the raw request body. Its
// tutorial video goes straight from the artist's browser to storage instead, in pieces (/api/uploads). On a tutorial on
// sale, every item of the checklist is ticked first, sent as "checklist" (lib/checklists.ts). A look can change at any
// time, even once bought or booked: learners keep the look as it was at their checkout (lib/snapshots.ts), so a photo
// one of them saw stays stored after it's replaced.
export async function POST(req: Request, ctx: RouteContext<"/api/looks/[id]/media">) {
  const { id } = await ctx.params;
  const query = new URL(req.url).searchParams;
  const slot = query.get("slot") as keyof typeof SLOTS | null;
  const user = await getCurrentUser();
  const look = await getLook(id);
  // Shown under the photo as it is (StudioForms.tsx), so it says what to do.
  if (!user) return Response.json({ error: "Please log in again, then add the photo." }, { status: 401 });
  // A look deleted on another screen takes no new photo (2026-12-30).
  if (!look || look.expert_id !== user.id || look.deleted_at) return Response.json({ error: "We couldn’t find that look. Refresh the page and try again." }, { status: 404 });
  if (!slot || !Object.hasOwn(SLOTS, slot)) return Response.json({ error: "Upload failed. Refresh the page and try again." }, { status: 400 });
  const asks = editAsksTicks(look, user.id);
  if (asks && !allTicked((query.get("checklist") ?? "").split(","))) return Response.json({ error: EDIT_TICKS_MISSING }, { status: 400 });

  const type = req.headers.get("content-type") ?? "";
  const size = Number(req.headers.get("content-length") ?? 0);
  if (!req.body) return Response.json({ error: "Choose a photo first." }, { status: 400 });
  // Wrap the streamed body as a File-like object for saveUpload.
  const file = { type, size, stream: () => req.body! } as unknown as File;

  try {
    const saved = await saveUpload(user, "look_photo", file);
    const column = SLOTS[slot];
    const old = look[column];
    await run(`UPDATE looks SET ${column} = ? WHERE looks.id = ?`, saved.id, id);
    await deleteReplacedPhoto(old);
    if (asks) await keepEditTicks(look, user.id, slot === "before" ? "Before photo" : "After photo");
    return Response.json({ ok: true, id: saved.id });
  } catch (err) {
    if (err instanceof UploadError) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
