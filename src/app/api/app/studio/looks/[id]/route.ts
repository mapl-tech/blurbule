import { appBody, appJson, appUser } from "@/lib/app-auth";
import { appFees, artistTabGate } from "@/lib/app-studio";
import { appAnswer, appLookEditor } from "@/lib/app-look-editor";
import { getLook } from "@/lib/queries";
import { draftOf, removeLook } from "@/lib/look-spots";
import { FIX_READY_WORDS, PUBLISH_WORDS } from "@/lib/look-editor-words";
import { allTicked, editAsksTicks, EDIT_TICKS_MISSING } from "@/lib/checklists";
import { addProduct, deleteProduct, haveLookChecked, updateProduct, noteVideoLength, publishLook, recheckProduct, saveChapters, saveLookDetails, unpublishLook } from "@/app/actions/studio";
import { tickTutorialChecklist } from "@/app/actions/checklists";
import { sayFixed } from "@/app/actions/fixes";

// A look's editor in the iPhone app (lib/app-look-editor.ts): GET is the editor, as the site's /studio/looks/[id] shows
// it; POST saves one change, through the very actions the site's forms use (app/actions/studio.ts), and answers with
// how it went and the editor as it is now. `do` says which change; on a tutorial on sale, `checklist` carries the ticks.

const NOT_FOUND = "We couldn’t find that look. It may have been deleted.";

export async function GET(req: Request, ctx: RouteContext<"/api/app/studio/looks/[id]">) {
  const { id } = await ctx.params;
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see this look." }, 401);
  const gate = await artistTabGate(user, "looks");
  if (gate) return gate;
  const editor = await appLookEditor(user, id, appFees(req), new URL(req.url).searchParams.get("step"));
  return editor ? appJson(editor) : appJson({ error: NOT_FOUND }, 404);
}

/** The form the site's own form would send: each value once, and lists (style tags, ticks) once per item. */
function formOf(body: Record<string, unknown>, keys: string[]) {
  const form = new FormData();
  for (const k of keys) {
    const v = body[k];
    if (Array.isArray(v)) for (const item of v) form.append(k, String(item));
    else if (typeof v === "boolean") {
      if (v) form.set(k, "on");
    } else if (v !== undefined && v !== null) form.set(k, String(v));
  }
  return form;
}

const asString = (v: unknown) => (typeof v === "string" ? v : "");
const ticks = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

export async function POST(req: Request, ctx: RouteContext<"/api/app/studio/looks/[id]">) {
  const { id } = await ctx.params;
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to change this look." }, 401);
  const gate = await artistTabGate(user, "looks");
  if (gate) return gate;
  const read = await appBody(req, 16384);
  if (!read.ok) return read.response;
  const body = read.body;
  const fees = appFees(req);
  const look = await getLook(id);
  if (!look || look.expert_id !== user.id || look.deleted_at) return appJson({ error: NOT_FOUND }, 404);

  let state: { error?: string; fieldErrors?: Record<string, string>; ok?: string } | undefined;
  switch (body.do) {
    case "details":
      state = await saveLookDetails(
        id,
        undefined,
        formOf({ title: "", ...body, checklist: ticks(body.checklist) }, ["title", "kind", "difficulty", "tags", "sellTutorial", "sellLive", "price", "liveMinutes", "livePrice", "checklist", "base"]),
      );
      break;
    case "addProduct":
      // The site's form sends every field, an empty one as "" (Shade, if any, most often).
      state = await addProduct(
        id,
        undefined,
        formOf({ category: "", brand: "", shade: "", name: "", url: "", ...body, checklist: ticks(body.checklist) }, ["category", "brand", "shade", "name", "chapterId", "url", "checklist"]),
      );
      break;
    case "editProduct":
      // Changing a product already on the look, as the site's Edit does (the same fields as addProduct, and which one).
      state = await updateProduct(
        id,
        asString(body.product),
        undefined,
        formOf({ category: "", brand: "", shade: "", name: "", url: "", ...body, checklist: ticks(body.checklist) }, ["category", "brand", "shade", "name", "chapterId", "url", "checklist"]),
      );
      break;
    case "removeProduct": {
      // The site's form is only sent once the checklist is ticked; the action itself says nothing when it isn't.
      if (editAsksTicks(look, user.id) && !allTicked(ticks(body.checklist))) {
        state = { error: EDIT_TICKS_MISSING };
        break;
      }
      await deleteProduct(id, asString(body.product), formOf({ checklist: ticks(body.checklist) }, ["checklist"]));
      state = {};
      break;
    }
    case "recheckProduct":
      await recheckProduct(id, asString(body.product));
      state = {};
      break;
    case "publish":
      state = await publishLook(id, undefined);
      break;
    case "unpublish": {
      await unpublishLook(id);
      // Still published: another draft is in the way (an artist has one at a time), as the site's Publish step says.
      const other = (await getLook(id))?.status === "published" ? await draftOf(user.id, id) : undefined;
      state = other ? { error: `${PUBLISH_WORDS.otherDraft.before}“${other.title}”${PUBLISH_WORDS.otherDraft.after}` } : {};
      break;
    }
    case "chapters":
      // The whole list at once, as the site's timestamps form sends it.
      state = await saveChapters(
        id,
        undefined,
        formOf({ chapters: JSON.stringify(Array.isArray(body.chapters) ? body.chapters : []), seconds: body.seconds ?? "", checklist: ticks(body.checklist), base: body.base }, ["chapters", "seconds", "checklist", "base"]),
      );
      break;
    case "videoLength":
      // The length the phone's player read, so learners see how long the tutorial is (as the site's player notes it).
      if (typeof body.seconds === "number" && Number.isFinite(body.seconds)) await noteVideoLength(id, body.seconds);
      state = {};
      break;
    case "checkVideo":
      state = await tickTutorialChecklist(id, undefined, formOf({ item: ticks(body.items) }, ["item"]));
      break;
    case "fixed": {
      const fixed = await sayFixed(id, undefined, formOf({ note: asString(body.note) }, ["note"]));
      state = fixed?.error ? { error: fixed.error } : { ok: FIX_READY_WORDS.thanks };
      break;
    }
    case "checkAgain":
      state = await haveLookChecked(id, undefined, formOf({ again: "1" }, ["again"]));
      break;
    case "delete":
      // As the site's Delete look, without its trip back to the Looks page: the app goes back itself.
      await removeLook(id, user.id);
      return appJson({ deleted: true });
    default:
      return appJson({ error: "That change isn’t one we know. Update the app and try again." }, 400);
  }
  const editor = await appLookEditor(user, id, fees, asString(body.step) || null);
  return appJson({ ...appAnswer(state, fees), editor });
}
