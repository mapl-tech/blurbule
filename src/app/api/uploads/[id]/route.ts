import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { finishUpload, getUpload, partLinks, removeUpload, uploadProgress, type Upload } from "@/lib/uploads";
import { videoLocked } from "@/lib/studio";

const signedOut = () => Response.json({ error: "Please log in again, then choose the same video to carry on." }, { status: 401 });
const gone = () => Response.json({ error: "That upload has expired. Choose the video again." }, { status: 404 });

/** The upload, if it's this person's, or the answer to give instead. */
async function ownUpload(ctx: RouteContext<"/api/uploads/[id]">): Promise<Upload | Response> {
  const [{ id }, user] = await Promise.all([ctx.params, getCurrentUser()]);
  if (!user) return signedOut();
  const upload = await getUpload(id);
  return upload && upload.owner_id === user.id ? upload : gone();
}

/** Which pieces storage has, to carry on with the rest. */
export async function GET(_req: Request, ctx: RouteContext<"/api/uploads/[id]">) {
  const upload = await ownUpload(ctx);
  if (upload instanceof Response) return upload;
  const progress = await uploadProgress(upload);
  if (!progress) {
    await removeUpload(upload);
    return gone();
  }
  return Response.json({ ...progress, size: upload.size });
}

const linksSchema = z.object({ parts: z.array(z.number().int().positive()).min(1).max(20) });

/** Links to send the next pieces to, straight to storage: { parts: [3, 4, 5] } → { links: { 3: "https://…", … } }. */
export async function POST(req: Request, ctx: RouteContext<"/api/uploads/[id]">) {
  const upload = await ownUpload(ctx);
  if (upload instanceof Response) return upload;
  const parsed = linksSchema.safeParse(await req.json().catch(() => null));
  const links = parsed.success ? await partLinks(upload, parsed.data.parts) : null;
  if (!links) return Response.json({ error: "Choose the video again." }, { status: 400 });
  return Response.json({ links });
}

/**
 * Every piece is sent: the video is joined up and queued to be made ready. Pieces storage doesn't have are named
 * ({ missing: [...] }, 409), to send again.
 */
export async function PATCH(_req: Request, ctx: RouteContext<"/api/uploads/[id]">) {
  const upload = await ownUpload(ctx);
  if (upload instanceof Response) return upload;
  // A learner bought the tutorial while it was uploading: they keep the video they paid for (the user, 2026-12-15).
  if (await videoLocked(upload.look_id)) {
    await removeUpload(upload);
    return Response.json(
      {
        error: "A learner bought this tutorial while your video was uploading, so its video can’t be replaced now. If something in it needs fixing, contact us and our team will help.",
        locked: true,
      },
      { status: 409 },
    );
  }
  const result = await finishUpload(upload);
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
  if ("missing" in result) return Response.json(result, { status: 409 });
  if ("busy" in result) return Response.json(result, { status: 409 });
  return Response.json(result);
}

/** Stops an upload and throws away what arrived. */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/uploads/[id]">) {
  const upload = await ownUpload(ctx);
  if (!(upload instanceof Response)) await removeUpload(upload);
  return Response.json({ ok: true });
}
