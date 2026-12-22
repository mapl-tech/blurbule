"use server";

import { updateTag } from "next/cache";
import { refresh } from "@/lib/refresh";
import { adminZone } from "@/lib/zones";
import { DateTime } from "luxon";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { nowIso, one, run } from "@/lib/db";
import { BLOG_TAG, nextSlot } from "@/lib/blog";
import { checkPost } from "@/lib/blog-markdown";
import { logAdmin } from "@/lib/admin-log";
import { formFields } from "@/lib/form-text";

// Someone at Blurbule looking after the blog: editing a draft, approving it to go out (in the next weekly slot, at a
// time they choose, or now), and taking a post back down. Each is written to the activity log (lib/admin-log.ts).

export type PostFormState = { error?: string; problems?: string[]; saved?: boolean } | undefined;

const postSchema = z.object({
  title: z.string().trim().min(1, "Add a title.").max(140, "Keep the title to 140 characters."),
  summary: z.string().trim().min(1, "Add a summary.").max(200, "Keep the summary to 200 characters."),
  tags: z.string().trim().max(200, "Keep the topics to 200 characters."),
  body: z.string().trim().min(1, "The post has no text yet.").max(60_000, "Keep the post to 60,000 characters."),
});

export async function saveBlogPost(id: string, _prev: PostFormState, formData: FormData): Promise<PostFormState> {
  const admin = await requireUser(["admin"]);
  const parsed = postSchema.safeParse(formFields(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { title, summary, tags, body } = parsed.data;
  const topics = tags.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 8);
  await run(
    "UPDATE blog_posts SET title = ?, summary = ?, tags = ?, body = ?, updated_at = ? WHERE id = ?",
    title, summary, JSON.stringify(topics), body, nowIso(), id,
  );
  await logAdmin(admin.id, "blog_saved", `Edited the blog post “${title}”`, { type: "post", id });
  updateTag(BLOG_TAG);
  const problems = checkPost({ title, summary }, body);
  return { saved: true, problems };
}

/**
 * Approves a post to go out: "next" queues it in the next free weekly slot, "now" publishes it at once, and "at" at
 * the date and time given, read in the admin's own time zone. A post with something to fix can't be approved.
 */
export async function approveBlogPost(id: string, when: "next" | "now" | "at", formData?: FormData) {
  const admin = await requireUser(["admin"]);
  const post = await one<{ title: string; summary: string; body: string }>("SELECT title, summary, body FROM blog_posts WHERE id = ?", id);
  if (!post || checkPost(post, post.body).length) return;
  let at = when === "now" ? nowIso() : await nextSlot();
  if (when === "at") {
    const picked = DateTime.fromISO(String(formData?.get("at") ?? ""), { zone: adminZone(admin.timezone) });
    if (!picked.isValid) return;
    at = picked.toUTC().toJSDate().toISOString();
  }
  await run(
    "UPDATE blog_posts SET status = 'scheduled', publish_at = ?, approved_by = ?, updated_at = ? WHERE id = ?",
    at, admin.id, nowIso(), id,
  );
  const day = DateTime.fromISO(at, { zone: adminZone(admin.timezone) }).setLocale("en-US").toFormat("LLLL d, yyyy 'at' h:mm a ZZZZ");
  await logAdmin(admin.id, "blog_approved", when === "now" ? `Published the blog post “${post.title}”` : `Approved the blog post “${post.title}” to go out on ${day}`, { type: "post", id });
  updateTag(BLOG_TAG);
}

/** Back to a draft: off the blog straight away if it was out, or out of the queue if it was waiting. */
export async function withdrawBlogPost(id: string) {
  const admin = await requireUser(["admin"]);
  const post = await one<{ title: string; status: string; publish_at: string | null }>("SELECT title, status, publish_at FROM blog_posts WHERE id = ?", id);
  if (!post) return;
  // Out already: scheduled, and its time has come (lib/blog.ts).
  const wasOut = post.status === "scheduled" && !!post.publish_at && post.publish_at <= nowIso();
  await run("UPDATE blog_posts SET status = 'draft', publish_at = NULL, approved_by = NULL, updated_at = ? WHERE id = ?", nowIso(), id);
  await logAdmin(
    admin.id,
    "blog_withdrawn",
    wasOut ? `Took the blog post “${post.title}” off the blog, back to a draft` : `Took the blog post “${post.title}” out of the queue, back to a draft`,
    { type: "post", id },
  );
  updateTag(BLOG_TAG);
  refresh();
}
