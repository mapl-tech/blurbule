import { appBody, appJson, appUser } from "@/lib/app-auth";
import { markReady } from "@/lib/checklists";

// The artist's "I'm ready" in the app, as the site's SessionReadyForm (actions/checklists.ts readyForSession): they've
// read the before-session checklist, ticked the box, and can join once the room opens.

export async function POST(req: Request, ctx: RouteContext<"/api/app/sessions/[id]/ready">) {
  const { id } = await ctx.params;
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to say you’re ready." }, 401);
  if (!user.teaches) return appJson({ error: "That session isn’t yours." }, 403);
  const read = await appBody(req);
  if (!read.ok) return read.response;
  if (read.body.ready !== true) return appJson({ error: "Tick the box to say you’ve read it and you’re ready." }, 400);
  const res = await markReady(id, user.id);
  if ("error" in res) return appJson({ error: res.error }, 409);
  return appJson({ ok: "You’re ready. Join when the room opens." });
}
