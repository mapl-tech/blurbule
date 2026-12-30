import { appJson, appSessionKey, appUser } from "@/lib/app-auth";
import { one } from "@/lib/db";
import { PAUSED_SQL } from "@/lib/card-sql";
import { getFile, isReadyVideo } from "@/lib/files";
import { mediaUrl } from "@/lib/media";
import { getLook, getProducts, hasPurchased } from "@/lib/queries";
import { makePass, playPath, PASS_HOURS } from "@/lib/app-play";
import { tutorialFor } from "@/lib/snapshots";
import { videoTime } from "@/lib/video";

// Playing a look's tutorial in the iPhone app: the address its player opens (a play pass, lib/app-play.ts), and what
// the site's TutorialPlayer shows beside it: the steps with the products used in each, and the captions. Only for those
// the site's look page plays it to: a buyer (not while it's paused), its artist, and our team.

export async function GET(_req: Request, ctx: RouteContext<"/api/app/looks/[id]/play">) {
  const { id } = await ctx.params;
  const [viewer, key] = await Promise.all([appUser(), appSessionKey()]);
  if (!viewer || !key) return appJson({ error: "Log in again to watch this tutorial." }, 401);
  const look = await getLook(id);
  const none = () => appJson({ error: "This tutorial isn’t yours to watch. Unlock it on its look page." }, 403);
  if (!look) return appJson({ error: "We couldn’t find that look. Its artist may have stopped selling it." }, 404);
  const isOwner = look.expert_id === viewer.id;
  const staff = viewer.role === "admin";
  const owned = await hasPurchased(viewer.id, look.id);
  if (!isOwner && !staff && !owned) return none();
  if (owned && !isOwner) {
    const bought = await one<{ payment_id: string | null }>("SELECT payment_id FROM purchases WHERE user_id = ? AND look_id = ?", viewer.id, look.id);
    if (bought?.payment_id && (await one(`SELECT 1 AS x WHERE ${PAUSED_SQL("?")}`, bought.payment_id)))
      return appJson({ error: "This tutorial is paused. Your bank took back what you paid for it, so it’s paused until you pay what you owe. Once it’s paid, it’s yours again." }, 403);
  }
  const tutorial = await tutorialFor(viewer.id, look);
  const file = await getFile(tutorial.video_file);
  if (!file) return appJson({ error: "The video isn’t here yet." }, 404);
  const lines = tutorial.transcript ?? [];
  const pass = makePass(file.id, key, look.id);
  const url = playPath(pass, file, lines.length > 0);
  const products = await getProducts(look.id);
  return appJson({
    title: look.title,
    url,
    // Shown until the video's first picture arrives, as on the look page.
    poster: mediaUrl(look.photo_front),
    validHours: PASS_HOURS,
    seconds: tutorial.video_seconds,
    // A buyer's progress is kept for their purchase's record (api/looks/[id]/watched), as on the site.
    track: owned && !isOwner,
    chapters: tutorial.chapters.map((c) => ({
      id: c.id,
      start: c.start_sec,
      time: videoTime(c.start_sec),
      title: c.title,
      products: products.filter((p) => p.chapter_id === c.id).map((p) => `${p.brand} ${p.name}${p.shade ? ` in ${p.shade}` : ""}`),
    })),
    // Captions are part of a ready video's playlist (the phone shows them as its own); while the video is still being
    // made ready the app shows them itself.
    captionsInVideo: lines.length > 0 && isReadyVideo(file),
    captions: isReadyVideo(file) ? [] : lines,
  });
}
