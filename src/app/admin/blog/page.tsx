import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { all, nowIso } from "@/lib/db";
import { importBundledDrafts, nextSlot, postDate, type PostRow } from "@/lib/blog";
import { checkPost } from "@/lib/blog-markdown";
import { approveBlogPost, withdrawBlogPost } from "@/app/actions/blog";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Admin: Blog" };

type Row = Pick<PostRow, "id" | "slug" | "title" | "summary" | "body" | "source" | "status" | "publish_at">;

async function AdminBlog() {
  await requireUser(["admin"], "/admin/blog");
  // Articles shipped with the site arrive here as drafts the first time this page opens.
  await importBundledDrafts();
  const posts = await all<Row>("SELECT id, slug, title, summary, body, source, status, publish_at FROM blog_posts ORDER BY created_at, slug");
  const now = nowIso();
  const drafts = posts.filter((p) => p.status === "draft");
  const queued = posts.filter((p) => p.status === "scheduled" && p.publish_at! > now).sort((a, b) => a.publish_at!.localeCompare(b.publish_at!));
  const out = posts.filter((p) => p.status === "scheduled" && p.publish_at! <= now).sort((a, b) => b.publish_at!.localeCompare(a.publish_at!));
  const slot = postDate(await nextSlot());

  return (
    <div className="container-page pt-10">
      <header className="max-w-[44rem]">
        <p className="lede">
          Nothing is published until you approve it. Approved posts go out one a week, on Tuesday mornings, in the order you
          approve them, or straight away if you choose.
        </p>
      </header>

      <section className="mt-12" aria-labelledby="drafts-h">
        <h2 id="drafts-h" className="display display-4 text-ink">
          Waiting for approval
        </h2>
        {drafts.length === 0 ? (
          <p className="mt-4 border-y border-line py-5 text-small text-ink-2">No drafts. New articles and the monthly round-up appear here.</p>
        ) : (
          <ul role="list" className="mt-4 border-t border-line">
            {drafts.map((p) => {
              const fix = checkPost(p, p.body);
              return (
                <li key={p.id} className="flex flex-col gap-4 border-b border-line py-6 lg:flex-row lg:items-start lg:justify-between lg:gap-10">
                  <div className="min-w-0 max-w-[40rem]">
                    <Link href={`/admin/blog/${p.id}`} className="font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
                      {p.title}
                    </Link>
                    <p className="mt-1 text-small text-ink-2">{p.summary}</p>
                    <p className={`mt-2 text-small font-semibold ${fix.length ? "text-danger" : "text-sage"}`}>
                      {fix.length ? `${fix.length} thing${fix.length === 1 ? "" : "s"} to fix before it can go out` : "Ready to approve"}
                      {p.source === "roundup" ? ", made from last month’s verified tutorials" : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-3">
                    <Link href={`/admin/blog/${p.id}`} className="btn btn-ghost btn-sm">
                      Read and edit
                    </Link>
                    {fix.length === 0 && (
                      <form action={approveBlogPost.bind(null, p.id, "next", undefined)}>
                        <button className="btn btn-secondary btn-sm" aria-label={`Approve “${p.title}” for ${slot}`}>
                          Approve for {slot}
                        </button>
                      </form>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mt-14" aria-labelledby="queued-h">
        <h2 id="queued-h" className="display display-4 text-ink">
          Coming up
        </h2>
        {queued.length === 0 ? (
          <p className="mt-4 border-y border-line py-5 text-small text-ink-2">Nothing queued.</p>
        ) : (
          <PostList posts={queued} label={(p) => `Goes out ${postDate(p.publish_at!)}`} action="Withdraw" />
        )}
      </section>

      <section className="mt-14 mb-4" aria-labelledby="out-h">
        <h2 id="out-h" className="display display-4 text-ink">
          Published
        </h2>
        {out.length === 0 ? (
          <p className="mt-4 border-y border-line py-5 text-small text-ink-2">Nothing published yet.</p>
        ) : (
          <PostList posts={out} label={(p) => `Published ${postDate(p.publish_at!)}`} action="Take down" live />
        )}
      </section>
    </div>
  );
}

function PostList({ posts, label, action, live }: { posts: Row[]; label: (p: Row) => string; action: string; live?: boolean }) {
  return (
    <ul role="list" className="mt-4 border-t border-line">
      {posts.map((p) => (
        <li key={p.id} className="flex flex-col gap-3 border-b border-line py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
          <div className="min-w-0">
            <Link
              href={live ? `/blog/${p.slug}` : `/admin/blog/${p.id}`}
              className="font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700"
            >
              {p.title}
            </Link>
            <p className="mt-1 text-small text-ink-2">{label(p)}</p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {live && (
              <Link href={`/admin/blog/${p.id}`} className="btn btn-ghost btn-sm">
                Edit
              </Link>
            )}
            <form action={withdrawBlogPost.bind(null, p.id)}>
              <button className="btn btn-ghost btn-sm" aria-label={`${action}: “${p.title}”`}>
                {action}
              </button>
            </form>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function AdminBlogPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminBlog />
    </Suspense>
  );
}
