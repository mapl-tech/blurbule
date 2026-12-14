import { getCurrentUser } from "@/lib/auth";
import { MAX_CHUNK_BYTES, addChunk, getUpload, removeUpload, type Upload } from "@/lib/uploads";

const signedOut = () => Response.json({ error: "Please log in again, then choose the same video to carry on." }, { status: 401 });
const gone = () => Response.json({ error: "That upload has expired. Choose the video again." }, { status: 404 });

/** The upload, if it's this person's, or the answer to give instead. */
async function ownUpload(ctx: RouteContext<"/api/uploads/[id]">): Promise<Upload | Response> {
  const [{ id }, user] = await Promise.all([ctx.params, getCurrentUser()]);
  if (!user) return signedOut();
  const upload = await getUpload(id);
  return upload && upload.owner_id === user.id ? upload : gone();
}

/** Where an upload has got to, to carry on from there. */
export async function GET(_req: Request, ctx: RouteContext<"/api/uploads/[id]">) {
  const upload = await ownUpload(ctx);
  if (upload instanceof Response) return upload;
  return Response.json({ received: upload.received, size: upload.size });
}

/**
 * The next piece of an upload, sent as the request body, with "Upload-Offset" saying where it starts. A piece that
 * doesn't start where the upload has got to is turned away with where that is, so the browser can carry on from there.
 */
export async function PUT(req: Request, ctx: RouteContext<"/api/uploads/[id]">) {
  const upload = await ownUpload(ctx);
  if (upload instanceof Response) return upload;
  const at = req.headers.get("upload-offset") ?? "";
  const offset = /^\d{1,15}$/.test(at) ? Number(at) : NaN;
  if (!Number.isSafeInteger(offset)) return Response.json({ error: "Missing Upload-Offset" }, { status: 400 });
  const length = Number(req.headers.get("content-length"));
  if (!length) return Response.json({ error: "Missing Content-Length" }, { status: 411 });
  if (length > MAX_CHUNK_BYTES) return Response.json({ error: "Piece too large" }, { status: 413 });
  let chunk: Uint8Array;
  try {
    chunk = new Uint8Array(await req.arrayBuffer());
  } catch {
    // The connection dropped part-way through the piece: none of it is kept, and the browser sends it again.
    return Response.json({ received: upload.received }, { status: 409 });
  }
  if (chunk.length !== length) return Response.json({ received: upload.received }, { status: 409 });
  const added = await addChunk(upload, offset, chunk);
  if ("conflict" in added) return Response.json({ received: added.conflict }, { status: 409 });
  if ("error" in added) return Response.json({ error: added.error }, { status: added.status });
  return Response.json(added);
}

/** Stops an upload and throws away what arrived. */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/uploads/[id]">) {
  const upload = await ownUpload(ctx);
  if (!(upload instanceof Response)) await removeUpload(upload.id);
  return Response.json({ ok: true });
}
