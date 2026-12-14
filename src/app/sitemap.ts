import type { MetadataRoute } from "next";
import { cacheLife } from "next/cache";
import { all } from "@/lib/db";
import { SITE_URL } from "@/lib/site-url";
import { livePosts } from "@/lib/blog";

/** The pages anyone can open: the public pages, the blog's posts, every published look, and the artists who have one. Rebuilt hourly. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  "use cache";
  cacheLife("hours");
  const pages: MetadataRoute.Sitemap = ["/", "/start", "/skin-tone", "/signup", "/about", "/blog", "/faq", "/contact", "/privacy", "/terms"].map((path) => ({
    url: `${SITE_URL}${path === "/" ? "" : path}`,
    changeFrequency: "monthly",
    priority: path === "/" ? 1 : 0.6,
  }));
  // Not a hidden artist's page or looks (bookings.hideArtist): learners can't open those.
  const looks = await all<{ id: string; published_at: string | null }>(
    `SELECT l.id, l.published_at FROM looks l JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE l.status = 'published' AND e.hidden_at IS NULL`,
  );
  const artists = await all<{ id: string; latest: string | null }>(
    `SELECT l.expert_id AS id, MAX(l.published_at) AS latest FROM looks l JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE l.status = 'published' AND e.hidden_at IS NULL GROUP BY l.expert_id`,
  );
  const posts = await livePosts();
  return [
    ...pages,
    ...posts.map((p) => ({ url: `${SITE_URL}/blog/${p.slug}`, lastModified: p.publishAt, changeFrequency: "yearly" as const, priority: 0.6 })),
    ...artists.map((a) => ({ url: `${SITE_URL}/experts/${a.id}`, lastModified: a.latest ?? undefined, changeFrequency: "weekly" as const, priority: 0.8 })),
    ...looks.map((l) => ({ url: `${SITE_URL}/looks/${l.id}`, lastModified: l.published_at ?? undefined, changeFrequency: "monthly" as const, priority: 0.7 })),
  ];
}
