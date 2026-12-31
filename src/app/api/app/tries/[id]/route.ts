import { appBody, appJson, appUser } from "@/lib/app-auth";
import { addComment, deleteTry, isTryReportReason, reportTry, setCommentsOff, setHeart } from "@/lib/tries";

/**
 * What a member does to one Try in the iPhone app, as the site's actions/tries.ts (lib/tries.ts decides everything):
 *   POST { action: "heart", on }            hearts it, or takes the heart back
 *   POST { action: "comment", body }        a comment, or the artist's reply
 *   POST { action: "comments", off }        turns comments on or off, on one's own Try
 *   POST { action: "report", reason, details, comment? }   reports it, or one of its comments, to our team
 *   DELETE                                  deletes one's own Try, its photo with it
 */
export async function POST(req: Request, ctx: RouteContext<"/api/app/tries/[id]">) {
  const { id } = await ctx.params;
  const me = await appUser();
  if (!me) return appJson({ error: "Please log in again." }, 401);
  const read = await appBody(req, 4096);
  if (!read.ok) return read.response;
  const b = read.body;
  switch (b.action) {
    case "heart":
      return (await setHeart(me, id, b.on === true)) ? appJson({ ok: true }) : appJson({ error: "That Try isn’t here any more." }, 404);
    case "comment": {
      const done = await addComment(me, id, typeof b.body === "string" ? b.body : "");
      return "error" in done ? appJson({ error: done.error }, 400) : appJson({ ok: true });
    }
    case "comments":
      return (await setCommentsOff(me, id, b.off === true)) ? appJson({ ok: true }) : appJson({ error: "That Try isn’t here any more." }, 404);
    case "report": {
      if (!isTryReportReason(b.reason)) return appJson({ error: "Choose what’s wrong first." }, 400);
      const done = await reportTry(
        me,
        { tryId: id, commentId: typeof b.comment === "string" && b.comment ? b.comment : null },
        b.reason,
        typeof b.details === "string" ? b.details : "",
      );
      return "error" in done ? appJson({ error: done.error }, 400) : appJson({ ok: true });
    }
    default:
      return appJson({ error: "That request couldn’t be read. Try again." }, 400);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/app/tries/[id]">) {
  const { id } = await ctx.params;
  const me = await appUser();
  if (!me) return appJson({ error: "Please log in again." }, 401);
  if (!(await deleteTry(me, id))) return appJson({ error: "That Try isn’t here any more." }, 404);
  return appJson({ ok: true });
}
