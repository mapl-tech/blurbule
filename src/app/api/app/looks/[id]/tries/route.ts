import { appJson, appUser } from "@/lib/app-auth";
import { appLookTries } from "@/lib/app-tries";
import { canSeeLookPage } from "@/lib/face-gate";
import { getLook } from "@/lib/queries";
import { postTry } from "@/lib/tries";

/**
 * A look's Tries in the iPhone app (lib/app-tries.ts): GET lists them as the viewer may see them, with the screens'
 * words; POST posts one, as the site's api/looks/<id>/tries: the photo (a JPEG the app made, at most 1600 pixels across,
 * re-saved here like every photo, with nothing hidden in it), the note, and "commentsOff" = "yes" to turn comments off.
 * Only behind the look page's own face-photo-first rule, as on the site.
 */
async function gate(id: string) {
  const viewer = await appUser();
  if (!viewer) return { response: appJson({ error: "Log in again to see Tries." }, 401) };
  const look = await getLook(id);
  if (!look || !(await canSeeLookPage(viewer, look))) return { response: appJson({ error: "We couldn’t find that look." }, 404) };
  return { viewer };
}

export async function GET(_req: Request, ctx: RouteContext<"/api/app/looks/[id]/tries">) {
  const { id } = await ctx.params;
  const g = await gate(id);
  if (!g.viewer) return g.response;
  const page = await appLookTries(id, g.viewer);
  if (!page) return appJson({ error: "Tries aren’t open on this look." }, 404);
  return appJson(page);
}

export async function POST(req: Request, ctx: RouteContext<"/api/app/looks/[id]/tries">) {
  const { id } = await ctx.params;
  const g = await gate(id);
  if (!g.viewer) return g.response;
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return appJson({ error: "That didn’t send. Try again." }, 400);
  }
  const photo = form.get("photo");
  const done = await postTry(g.viewer, id, photo instanceof File ? photo : null, String(form.get("note") ?? ""), form.get("commentsOff") === "yes");
  if ("error" in done) return appJson({ error: done.error }, done.status);
  return appJson({ ok: true, id: done.id });
}
