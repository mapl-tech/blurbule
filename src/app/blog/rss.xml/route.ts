import { livePosts } from "@/lib/blog";
import { SITE_URL } from "@/lib/site-url";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The blog as an RSS feed, for feed readers: the newest 30 posts. */
export async function GET() {
  const posts = (await livePosts()).slice(0, 30);
  const items = posts
    .map(
      (p) =>
        `<item><title>${esc(p.title)}</title><link>${SITE_URL}/blog/${p.slug}</link>` +
        `<guid isPermaLink="true">${SITE_URL}/blog/${p.slug}</guid><pubDate>${new Date(p.publishAt).toUTCString()}</pubDate>` +
        `<description>${esc(p.summary)}</description></item>`,
    )
    .join("");
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>` +
    `<title>Blurbule blog</title><link>${SITE_URL}/blog</link>` +
    `<atom:link href="${SITE_URL}/blog/rss.xml" rel="self" type="application/rss+xml"/>` +
    `<description>Guides to skin tone, undertones, eye shapes and foundation.</description>` +
    `<language>en-gb</language>${items}</channel></rss>`;
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}
