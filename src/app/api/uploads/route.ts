import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { getLook } from "@/lib/queries";
import { PART_BYTES, startUpload } from "@/lib/uploads";
import { tickBeforeUpload, tickForUpload } from "@/lib/checklists";

const startSchema = z.object({
  lookId: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive(),
  type: z.string().max(100).default(""),
  seconds: z.number().positive().max(86_400).nullable().optional(),
  /** The checklist items ticked, for a new video of a look on sale (lib/checklists.ts). */
  checklist: z.array(z.string().max(40)).max(20).optional(),
});

/**
 * Starts uploading a tutorial video for one of the artist's looks, or finds the upload they began with the same file
 * to carry on. Answers how big each piece is and which pieces storage already has (lib/uploads.ts).
 */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Please log in again." }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const parsed = startSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Choose the video again." }, { status: 400 });
  const look = await getLook(parsed.data.lookId);
  // A look deleted on another screen (the website, or the app left open) takes no new video (2026-12-30).
  if (!look || look.expert_id !== user.id || look.deleted_at) return Response.json({ error: "We couldn’t find that look. Refresh the page and try again." }, { status: 404 });
  // A video can be replaced even once the tutorial is bought: its buyers keep the one they bought (the user, 2026-12-17;
  // lib/snapshots.ts keepVideoForBuyers, run when the new one is ready).
  if (tickBeforeUpload(look)) {
    const ticked = await tickForUpload(look.id, user.id, parsed.data.checklist);
    if ("error" in ticked) return Response.json({ error: ticked.error }, { status: 400 });
  }
  const started = await startUpload(user.id, look.id, parsed.data);
  if ("error" in started) return Response.json({ error: started.error }, { status: 400 });
  return Response.json({ id: started.upload.id, size: started.upload.size, partBytes: PART_BYTES, parts: started.parts, received: started.received });
}
