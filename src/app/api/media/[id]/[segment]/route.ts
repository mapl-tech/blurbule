// Signed in on the site (cookie) or in the iPhone app (key): lib/app-auth.ts.
import { requestUser } from "@/lib/app-auth";
import { getFile, canAccessFile, isReadyVideo } from "@/lib/files";
import { headObject, presignGet } from "@/lib/storage";
import { SEGMENT_NAME, SPEECH, folderOf } from "@/lib/storage-keys";
import { countTraffic, saveTrafficSoon } from "@/lib/traffic";

/** How long the link to one piece of a video works for: the player fetches it at once, and asks here for the next. */
const LINK_SECONDS = 300;

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
const sendTo = (link: string) => new Response(null, { status: 302, headers: { Location: link, "Cache-Control": "private, no-store" } });

/**
 * One 6-second piece of a ready video (see ../route.ts): checked like the video itself, every time, then answered with a
 * link to the piece in storage that stops working after 5 minutes. Someone who loses access (a refund, say) is
 * stopped at their next piece.
 *
 * Also a tutorial video's sound on its own (SPEECH), which its captions are drafted from: only for the artist who made
 * it and our team. Buyers watch the video; they never get its sound as a file of its own.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/media/[id]/[segment]">) {
  const { id, segment } = await ctx.params;
  const named = SEGMENT_NAME.exec(segment);
  if (!named && segment !== SPEECH) return notFound();
  const [file, viewer] = await Promise.all([getFile(id), requestUser()]);
  if (!file || !isReadyVideo(file)) return notFound();

  if (!named) {
    if (file.kind !== "video" || !viewer || (viewer.id !== file.owner_id && viewer.role !== "admin")) return notFound();
    const key = folderOf(file.path) + SPEECH;
    // A video with no sound has none.
    const head = await headObject(key);
    if (!head) return notFound();
    countTraffic("video", head.size);
    saveTrafficSoon();
    return sendTo(await presignGet(key, LINK_SECONDS, { type: "audio/mpeg" }));
  }

  if (!(await canAccessFile(file, viewer))) return notFound();
  countTraffic(file.kind === "recording" ? "recording" : "video", Number(named[2]));
  saveTrafficSoon();
  return sendTo(await presignGet(folderOf(file.path) + segment, LINK_SECONDS, { type: "video/mp2t" }));
}
