import type { MetadataRoute } from "next";
import { cacheLife } from "next/cache";
import { SITE_URL } from "@/lib/site-url";
import { livePosts } from "@/lib/blog";

/**
 * The pages anyone can open: the public pages and the blog's posts. Rebuilt hourly. Artists' pages and looks aren't
 * listed: they need a face photo first (lib/face-gate.ts), so search engines would only ever find the gate.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  "use cache";
  cacheLife("hours");
  const pages: MetadataRoute.Sitemap = ["/", "/start", "/skin-tone", "/for-artists", "/signup", "/about", "/blog", "/faq", "/contact", "/privacy", "/terms", "/community-rules"].map((path) => ({
    url: `${SITE_URL}${path === "/" ? "" : path}`,
    changeFrequency: "monthly",
    priority: path === "/" ? 1 : 0.6,
  }));
  const posts = await livePosts();
  return [
    ...pages,
    ...posts.map((p) => ({ url: `${SITE_URL}/blog/${p.slug}`, lastModified: p.publishAt, changeFrequency: "yearly" as const, priority: 0.6 })),
  ];
}
