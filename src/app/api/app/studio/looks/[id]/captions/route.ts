import { appBody, appJson, appUser } from "@/lib/app-auth";
import { appFees, artistTabGate } from "@/lib/app-studio";
import { appAnswer, appLookEditor } from "@/lib/app-look-editor";
import { getLook } from "@/lib/queries";
import { allTicked, editAsksTicks, EDIT_TICKS_MISSING } from "@/lib/checklists";
import { deleteTranscript, saveTranscript } from "@/app/actions/studio";

// A look's captions in the iPhone app: the lines the artist checked, saved, or the captions deleted, through the very
// actions the site's captions step uses (app/actions/studio.ts saveTranscript, deleteTranscript), answered as the
// editor's own route answers (api/app/studio/looks/[id]): how it went, and the editor as it is now. A route of its own
// for the size: a long video's lines weigh far more than any other change, though never more than the site's own form
// may send (a server action takes up to 1 MB). On a tutorial on sale, `checklist` carries the ticks.

const NOT_FOUND = "We couldn’t find that look. It may have been deleted.";
const MAX_LENGTH = 1024 * 1024;

export async function POST(req: Request, ctx: RouteContext<"/api/app/studio/looks/[id]/captions">) {
  const { id } = await ctx.params;
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to change this look." }, 401);
  const gate = await artistTabGate(user, "looks");
  if (gate) return gate;
  const read = await appBody(req, MAX_LENGTH);
  if (!read.ok) return read.response;
  const body = read.body;
  const look = await getLook(id);
  if (!look || look.expert_id !== user.id || look.deleted_at) return appJson({ error: NOT_FOUND }, 404);

  // The form the site's own form would send: the ticks once each, and the lines as one JSON list.
  const ticks = Array.isArray(body.checklist) ? body.checklist.map(String) : [];
  const form = new FormData();
  for (const t of ticks) form.append("checklist", t);

  let state: { error?: string; fieldErrors?: Record<string, string>; ok?: string } | undefined;
  if (body.do === "save") {
    form.set("lines", JSON.stringify(Array.isArray(body.lines) ? body.lines : []));
    // The captions as the app's screen opened them (lib/studio.ts captionsBase).
    if (typeof body.base === "string") form.set("base", body.base);
    state = await saveTranscript(id, undefined, form);
  } else if (body.do === "delete") {
    // The site's form is only sent once the checklist is ticked; the action itself says nothing when it isn't.
    if (editAsksTicks(look, user.id) && !allTicked(ticks)) state = { error: EDIT_TICKS_MISSING };
    else {
      await deleteTranscript(id, form);
      state = {};
    }
  } else {
    return appJson({ error: "That change isn’t one we know. Update the app and try again." }, 400);
  }
  const fees = appFees(req);
  const editor = await appLookEditor(user, id, fees, typeof body.step === "string" && body.step ? body.step : "captions");
  return appJson({ ...appAnswer(state, fees), editor });
}
