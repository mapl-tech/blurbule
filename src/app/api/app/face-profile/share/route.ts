import { appBody, appJson, appUser } from "@/lib/app-auth";
import { hasSide } from "@/lib/auth";
import { shareFace } from "@/lib/queries";

// The iPhone app's "Use my photo and see my matches" and "Use my photo and continue" (components/ShareFace.tsx on the
// site; the action is shareFacePhoto in app/actions/sides.ts): someone adding their second profile uses the face photo
// they took for the first, once they've ticked the box to agree. Nothing is measured again. `to`: the profile it's for,
// learner (as the app first sent it, without one) or artist.

export async function POST(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to use your photo." }, 401);
  const read = await appBody(req);
  if (!read.ok) return read.response;
  const to = read.body.to === "artist" ? "artist" : "learner";
  // As the site's action: their side first, then the box.
  if (!hasSide(user, to)) return appJson({ error: to === "artist" ? "Start teaching first, then use your photo." : "Start learning first, then use your photo." }, 403);
  if (read.body.consent !== true) return appJson({ error: "Tick the box to agree to how your photo is used." }, 400);
  // Nothing to share (no photo on the other profile, or this one already there): the app fetches the profile again and
  // shows what's true now, as the site's pages do after this.
  const shared = await shareFace(user.id, to);
  return appJson({ ok: true, shared });
}
