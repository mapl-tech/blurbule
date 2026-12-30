import { appBody, appJson, appUser } from "@/lib/app-auth";
import { sendAfterChecklist } from "@/lib/checklists";

// The artist's checklist after a session, sent from the app, as the site's SessionAfterForm (actions/checklists.ts
// sendSessionChecklist): what they did, and a note on anything they didn't tick. The same function checks and keeps it.

export async function POST(req: Request, ctx: RouteContext<"/api/app/sessions/[id]/after">) {
  const { id } = await ctx.params;
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to send your checklist." }, 401);
  if (!user.teaches) return appJson({ error: "That session isn’t yours." }, 403);
  const read = await appBody(req);
  if (!read.ok) return read.response;
  const items = Array.isArray(read.body.items) ? read.body.items.filter((i): i is string => typeof i === "string").slice(0, 40) : [];
  const note = typeof read.body.note === "string" ? read.body.note : "";
  const res = await sendAfterChecklist(id, user.id, items, note);
  if ("error" in res) return appJson({ error: res.error }, 409);
  return appJson({ ok: "Sent. Thank you!" });
}
