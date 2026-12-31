import { appJson, appUser } from "@/lib/app-auth";
import { removeComment } from "@/lib/tries";

/** Removes a comment on a Try in the iPhone app: one's own, or one on one's own Try (lib/tries.ts removeComment). */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/app/tries/comments/[id]">) {
  const { id } = await ctx.params;
  const me = await appUser();
  if (!me) return appJson({ error: "Please log in again." }, 401);
  if (!(await removeComment(me, id))) return appJson({ error: "That comment isn’t here any more." }, 404);
  return appJson({ ok: true });
}
