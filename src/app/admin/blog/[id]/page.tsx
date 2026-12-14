import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { adminZone, zoneAbbr } from "@/lib/zones";
import { requireUser } from "@/lib/auth";
import { all, nowIso, one, parseJson } from "@/lib/db";
import { nextSlot, postDate, type PostRow } from "@/lib/blog";
import { checkPost, parseBody, readingTime } from "@/lib/blog-markdown";
import { approveBlogPost, withdrawBlogPost } from "@/app/actions/blog";
import { BlogBody } from "@/components/BlogBody";
import { BlogPostForm } from "@/components/AdminBlogForms";
import { BackLink, PageSkeleton } from "@/components/ui";

export const metadata = { title: "Edit post" };

async function EditPost({ params }: { params: PageProps<"/admin/blog/[id]">["params"] }) {
  const admin = await requireUser(["admin"], "/admin/blog");
  const { id } = await params;
  const post = await one<PostRow>("SELECT * FROM blog_posts WHERE id = ?", id);
  if (!post) notFound();
  const problems = checkPost(post, post.body);
  const { blocks, refs, words } = parseBody(post.body);
  // In the preview every post counts as out, so its links to other posts can be followed and checked.
  const slugs = (await all<{ slug: string }>("SELECT slug FROM blog_posts")).map((p) => p.slug);
  const now = nowIso();
  const isOut = post.status === "scheduled" && post.publish_at! <= now;
  const isQueued = post.status === "scheduled" && !isOut;
  const zone = adminZone(admin.timezone);
  const zoneName = zoneAbbr(zone);

  return (
    <div className="container-page pt-8">
      <BackLink href="/admin/blog">All posts</BackLink>
      <header className="max-w-[44rem]">
        <h2 className="display display-3 text-ink">{post.title}</h2>
        <p className="mt-3 text-small text-ink-2">
          {isOut ? (
            <>
              Published {postDate(post.publish_at!)}.{" "}
              <Link href={`/blog/${post.slug}`} className="link">
                See it on the blog
              </Link>
            </>
          ) : isQueued ? (
            `Approved: goes out ${postDate(post.publish_at!)}.`
          ) : (
            "A draft: nobody else can see it."
          )}{" "}
          {readingTime(words)}.
        </p>
      </header>

      <div className="mt-10 grid gap-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:gap-16">
        <section aria-label="Edit">
          <BlogPostForm post={{ id: post.id, title: post.title, summary: post.summary, tags: parseJson<string[]>(post.tags, []), body: post.body }} problems={problems} />
        </section>

        <aside className="flex flex-col gap-8 lg:sticky lg:top-24 lg:self-start" aria-label="Approve">
          {post.status === "draft" ? (
            problems.length ? (
              <p className="notice notice-warn">Fix what&apos;s listed under the post, save, and you can approve it.</p>
            ) : (
              <div className="flex flex-col gap-4">
                <h3 className="display display-4 text-ink">Approve it</h3>
                <form action={approveBlogPost.bind(null, post.id, "next", undefined)}>
                  <button className="btn btn-primary w-full">Approve for {postDate(await nextSlot())}</button>
                </form>
                <form action={approveBlogPost.bind(null, post.id, "now", undefined)}>
                  <button className="btn btn-secondary w-full">Publish now</button>
                </form>
                <form action={approveBlogPost.bind(null, post.id, "at")} className="flex flex-col gap-2 border-t border-line pt-4">
                  <label htmlFor="b-at" className="field-label">
                    Or choose a time ({zoneName})
                  </label>
                  <input id="b-at" name="at" type="datetime-local" required className="input" />
                  <button className="btn btn-ghost btn-sm self-start">Approve for that time</button>
                </form>
              </div>
            )
          ) : (
            <form action={withdrawBlogPost.bind(null, post.id)} className="flex flex-col gap-3">
              <p className="text-small text-ink-2">
                {isOut ? "Taking it down returns it to the drafts straight away." : "Withdrawing it takes it out of the queue and back to the drafts."}
              </p>
              <button className="btn btn-secondary self-start">{isOut ? "Take down" : "Withdraw"}</button>
            </form>
          )}
        </aside>
      </div>

      <section className="mt-16 border-t border-line pt-10" aria-labelledby="preview-h">
        <h3 id="preview-h" className="text-small font-semibold text-ink-2">
          Preview, as saved
        </h3>
        <div className="sorbet-page mt-6 rounded-[24px] px-5 py-10 md:px-10">
          <div className="mx-auto max-w-[42rem]">
            <p className="display s-h2 text-cocoa">{post.title}</p>
            <p className="s-lede mt-5">{post.summary}</p>
            <BlogBody blocks={blocks} refs={refs} live={slugs} />
          </div>
        </div>
      </section>
    </div>
  );
}

export default function EditPostPage(props: PageProps<"/admin/blog/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <EditPost params={props.params} />
    </Suspense>
  );
}
