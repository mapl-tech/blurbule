import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { livePost, livePosts, postDate } from "@/lib/blog";
import { parseBody, readingTime } from "@/lib/blog-markdown";
import { parseJson } from "@/lib/db";
import { SITE_URL } from "@/lib/site-url";
import { BlogBody } from "@/components/BlogBody";
import { ArrowRight } from "@/components/icons";
import { BackLink } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/blog/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const post = await livePost(slug);
  if (!post) return { title: "Blog" };
  return {
    title: post.title,
    description: post.summary,
    alternates: { canonical: `/blog/${post.slug}`, types: { "application/rss+xml": "/blog/rss.xml" } },
    openGraph: { type: "article", title: post.title, description: post.summary, publishedTime: post.publish_at ?? undefined },
  };
}

export default function BlogPostPage(props: PageProps<"/blog/[slug]">) {
  return (
    <div className="sorbet-page">
      <Suspense fallback={<PostSkeleton />}>
        <Post params={props.params} />
      </Suspense>
    </div>
  );
}

async function Post({ params }: { params: PageProps<"/blog/[slug]">["params"] }) {
  const { slug } = await params;
  const post = await livePost(slug);
  if (!post) notFound();
  const all = await livePosts();
  const { blocks, refs, words } = parseBody(post.body);
  const more = all.filter((p) => p.slug !== post.slug).slice(0, 2);
  const url = `${SITE_URL}/blog/${post.slug}`;
  const ld = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.summary,
    datePublished: post.publish_at,
    dateModified: post.updated_at > (post.publish_at ?? "") ? post.updated_at : post.publish_at,
    mainEntityOfPage: url,
    url,
    keywords: parseJson<string[]>(post.tags, []).join(", "),
    author: { "@type": "Organization", name: "Blurbule", url: SITE_URL },
    publisher: { "@type": "Organization", name: "Blurbule", url: SITE_URL },
    citation: refs.filter((r) => r.url).map((r) => r.url),
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <article className="container-page pt-6 pb-16 md:pt-10 md:pb-24">
        <div className="mx-auto max-w-[42rem]">
          <BackLink href="/blog">Blog</BackLink>
          <header>
            <h1 className="display s-h2 text-cocoa">{post.title}</h1>
            <p className="s-lede mt-5">{post.summary}</p>
            <p className="mt-5 text-small text-cocoa-2">
              <time dateTime={post.publish_at!}>{postDate(post.publish_at!)}</time>, {readingTime(words)}
              {refs.length > 0 && (
                <>
                  {". "}
                  {/* 44px tall to tap, with the extra 10px above and below taken back by the margins, so the line keeps its height. */}
                  <a href="#refs-h" className="link -my-2.5 inline-flex min-h-11 items-center">
                    Jump to the sources
                  </a>
                </>
              )}
            </p>
          </header>
          <div className="mt-6 border-t border-line pt-2">
            <BlogBody blocks={blocks} refs={refs} live={all.map((p) => p.slug)} />
          </div>
        </div>
      </article>

      {more.length > 0 && (
        <nav aria-labelledby="post-more-h" className="container-page pb-16 md:pb-20">
          <div className="mx-auto max-w-[42rem]">
            <h2 id="post-more-h" className="display s-h3 text-cocoa">
              More to read
            </h2>
            <ul role="list" className="mt-4 border-t border-line">
              {more.map((p) => (
                <li key={p.slug} className="border-b border-line">
                  <Link href={`/blog/${p.slug}`} className="group block py-5">
                    <span className="display block text-[1.125rem] leading-snug text-cocoa underline decoration-transparent decoration-2 underline-offset-4 transition-colors group-hover:decoration-rose-700">
                      {p.title}
                    </span>
                    <span className="mt-1 block text-small text-cocoa-2">{p.minutes}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </nav>
      )}

      <section className="s-section !pt-0" aria-labelledby="post-next-h">
        <div className="container-page">
          <div className="s-panel">
            <h2 id="post-next-h" className="display s-h2 mx-auto max-w-[36rem] text-white">
              Learn from a face that works like yours
            </h2>
            <p className="mx-auto mt-5 max-w-[32rem] text-[18px] leading-relaxed text-white">
              One bare-face selfie finds the artists who share your skin tone, undertone and features.
            </p>
            <Link href="/start" className="btn btn-light btn-lg mt-8 w-full sm:w-auto">
              Find my matches
              <ArrowRight />
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}

function PostSkeleton() {
  return (
    <div className="container-page pt-10" aria-busy="true" aria-label="Loading">
      <div className="mx-auto flex max-w-[42rem] flex-col gap-4">
        <div className="h-10 w-4/5 animate-pulse rounded bg-blush-100" />
        <div className="h-5 w-full animate-pulse rounded bg-blush-100" />
        <div className="h-5 w-2/3 animate-pulse rounded bg-blush-100" />
        <div className="mt-6 h-64 animate-pulse rounded-[14px] bg-blush-100" />
      </div>
    </div>
  );
}
