import "server-only";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cacheLife, cacheTag } from "next/cache";
import { DateTime } from "luxon";
import { all, newId, nowIso, one, run } from "./db";
import { TEAM_ZONE } from "./zones";
import { excerpt, parseBody, parseFrontMatter, readingTime, smartQuotes } from "./blog-markdown";

// The blog. Every post starts as a draft, from the articles in src/content/blog (the monthly round-up of newly verified
// tutorials stopped, the user, 2026-12-17), and goes out only once someone at Blurbule has read and approved it. Approved posts are queued
// one a week, or published straight away; a post is public once its time has come.

/** The cache tag on everything the public blog reads: approving, editing or withdrawing a post refreshes it. */
export const BLOG_TAG = "blog";

export type PostStatus = "draft" | "scheduled";

export type PostRow = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  tags: string;
  body: string;
  source: "article" | "roundup";
  status: PostStatus;
  publish_at: string | null;
  approved_by: string | null;
  created_at: string;
  updated_at: string;
};

export type PostListing = {
  slug: string; title: string; summary: string; publishAt: string; minutes: string;
  /** The post's opening words, ending in "…", for the blog's list. */
  excerpt: string;
  /** A longer opening, for the newest post, which leads the list across its full width. */
  lead: string;
};

/** Approved, and its time has come. Takes the time now as its one parameter. */
const LIVE = "status = 'scheduled' AND publish_at <= ?";

/**
 * The posts anyone can read, newest first. Cached for up to an hour, so a post queued for 09:00 is up by 10:00 at the
 * latest; approving or withdrawing one refreshes it at once.
 */
export async function livePosts(): Promise<PostListing[]> {
  "use cache";
  cacheTag(BLOG_TAG);
  cacheLife("hours");
  return (await all<Pick<PostRow, "slug" | "title" | "summary" | "body" | "publish_at">>(
    `SELECT slug, title, summary, body, publish_at FROM blog_posts WHERE ${LIVE} ORDER BY publish_at DESC`,
    nowIso(),
  )).map((p) => {
    const body = parseBody(p.body);
    return {
      slug: p.slug,
      title: smartQuotes(p.title),
      summary: smartQuotes(p.summary),
      publishAt: p.publish_at!,
      minutes: readingTime(body.words),
      excerpt: excerpt(body.blocks),
      lead: excerpt(body.blocks, 520),
    };
  });
}

/** One post anyone can read, or null when there's no such post or it isn't out yet. */
export async function livePost(slug: string): Promise<PostRow | null> {
  "use cache";
  cacheTag(BLOG_TAG);
  cacheLife("hours");
  const post = await one<PostRow>(`SELECT * FROM blog_posts WHERE slug = ? AND ${LIVE}`, slug, nowIso());
  return post ? { ...post, title: smartQuotes(post.title), summary: smartQuotes(post.summary) } : null;
}

const POST_DATE = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: TEAM_ZONE });

/** "December 15, 2026" (month first, as emails and notices have it: the user, 2026-12-18), on our own clock (Eastern). Plain Intl, which never reads the clock, so the blog's pages can be prerendered. */
export const postDate = (iso: string) => POST_DATE.format(new Date(iso));

const CONTENT = join(process.cwd(), "src", "content", "blog");

/**
 * Adds each article in src/content/blog that isn't in the database yet, as a draft, so new articles shipped with the
 * site wait for approval like any other. One already there is never overwritten: it may have been edited since.
 */
export async function importBundledDrafts(): Promise<number> {
  let files: string[];
  try {
    files = readdirSync(CONTENT).filter((f) => f.endsWith(".md"));
  } catch {
    return 0;
  }
  let added = 0;
  for (const f of files.sort()) {
    const post = parseFrontMatter(readFileSync(join(CONTENT, f), "utf8"));
    if (!post) continue;
    const { meta, body } = post;
    const r = await run(
      "INSERT OR IGNORE INTO blog_posts (id, slug, title, summary, tags, body) VALUES (?, ?, ?, ?, ?, ?)",
      newId(), meta.slug, meta.title, meta.summary, JSON.stringify(meta.tags), body,
    );
    added += Number(r.changes);
  }
  return added;
}

/** Approved posts go out one a week, on Tuesdays at 9:00 on our own clock (Eastern, TEAM_ZONE), in the order they were approved. */
const SLOT = { weekday: 2, hour: 9 };

/** The next free weekly slot: the first Tuesday morning after now, and after the last post already queued. */
export async function nextSlot(now = new Date()): Promise<string> {
  const latest = (await one<{ at: string | null }>("SELECT MAX(publish_at) AS at FROM blog_posts WHERE status = 'scheduled'"))?.at;
  let after = DateTime.fromJSDate(now, { zone: TEAM_ZONE });
  const queued = latest ? DateTime.fromISO(latest, { zone: TEAM_ZONE }) : null;
  if (queued && queued >= after) after = queued;
  let slot = after.startOf("day").set({ hour: SLOT.hour }).plus({ days: (SLOT.weekday - after.weekday + 7) % 7 });
  if (slot <= after) slot = slot.plus({ weeks: 1 });
  return slot.toJSDate().toISOString();
}
