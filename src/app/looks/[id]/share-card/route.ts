import { renderShareCard, shareableLook, shareCardVersion } from "@/lib/share-card";

/**
 * A look's link preview picture (lib/share-card.tsx), for the chat apps and social sites that fetch it when its link is
 * shared: they never sign in, so it's open to all, and it only ever shows a shareable look's finished photo. Anything
 * else is "Not found", so nothing about a draft, or a hidden artist's look, can be had from here.
 *
 * Kept for 10 minutes by browsers and the CDN: long enough that a busy chat doesn't redraw it for every phone, short
 * enough that a look taken down stops showing here soon after. Its address carries its version (?v=), so a new photo or
 * name is fetched afresh.
 */
export async function GET(req: Request, ctx: RouteContext<"/looks/[id]/share-card">) {
  const { id } = await ctx.params;
  const look = await shareableLook(id);
  const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  if (!look) return notFound();
  const etag = `"${shareCardVersion(look)}"`;
  const headers = {
    "Content-Type": "image/jpeg",
    "Cache-Control": "public, max-age=600, s-maxage=600",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    // The picture is for previews, not for search results.
    "X-Robots-Tag": "noindex",
  };
  if (req.headers.get("if-none-match")?.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) {
    return new Response(null, { status: 304, headers });
  }
  const jpeg = await renderShareCard(look);
  if (!jpeg) return notFound();
  return new Response(new Uint8Array(jpeg), { headers: { ...headers, "Content-Length": String(jpeg.length) } });
}
