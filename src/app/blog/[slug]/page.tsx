import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { livePost, livePosts, postDate } from "@/lib/blog";
import { parseBody, readingTime } from "@/lib/blog-markdown";
import { parseJson } from "@/lib/db";
import { SITE_URL } from "@/lib/site-url";
import { BlogBody } from "@/components/BlogBody";
import { BackLink } from "@/components/ui";
import { BlogCoverImage } from "@/components/BlogCover";
import { blogCover } from "@/lib/blog-covers";
import { CtaPanel, FindMatchesAction, MatchesPicture } from "@/components/CtaPanel";

export async function generateMetadata({ params }: PageProps<"/blog/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const post = await livePost(slug);
  if (!post) return { title: "Blog" };
  // A page's own openGraph replaces the site's whole block, share image included (shared posts showed no picture, the
  // Sentinel review, 2026-12-20), so it names it all again: the post's picture when it has one, else the site's share
  // image (app/opengraph-image.jpg, 1200x630, its alt from opengraph-image.alt.txt).
  const cover = blogCover(post.slug);
  const image = cover
    ? { url: cover.src.src, width: cover.src.width, height: cover.src.height, alt: cover.alt }
    : {
        url: "/opengraph-image.jpg",
        width: 1200,
        height: 630,
        alt: "Blurbule: find your makeup crush and steal their tricks. A face split down the middle, bare on one side and made up on the other.",
      };
  return {
    title: post.title,
    description: post.summary,
    alternates: { canonical: `/blog/${post.slug}`, types: { "application/rss+xml": "/blog/rss.xml" } },
    openGraph: {
      type: "article",
      siteName: "Blurbule",
      locale: "en_US",
      title: post.title,
      description: post.summary,
      publishedTime: post.publish_at ?? undefined,
      images: [image],
    },
    twitter: { card: "summary_large_image", images: [image] },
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
  // A line on every post pointing to the free shade finder (the user, 2026-12-19: yes), unless the post already links
  // to it in its own words.
  const findsShade = !/\]\(\/skin-tone(?:[?#)])/.test(post.body);
  const url = `${SITE_URL}/blog/${post.slug}`;
  const cover = blogCover(post.slug);
  const ld = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.summary,
    datePublished: post.publish_at,
    dateModified: post.updated_at > (post.publish_at ?? "") ? post.updated_at : post.publish_at,
    mainEntityOfPage: url,
    image: cover ? [`${SITE_URL}${cover.src.src}`] : undefined,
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
          {/* The post's picture, the one on its card (the user, 2026-12-20: "add pictures"); it parts the header from the
              words, so the line that does that without a picture isn't drawn under it. */}
          {cover && (
            <figure className="mt-8">
              <BlogCoverImage cover={cover} eager sizes="(min-width: 720px) 672px, calc(100vw - 40px)" />
              {cover.credit && <figcaption className="mt-2 text-small text-cocoa-2">{cover.credit}</figcaption>}
            </figure>
          )}
          <div className={cover ? "mt-4" : "mt-6 border-t border-line pt-2"}>
            <BlogBody
              blocks={blocks}
              refs={refs}
              live={all.map((p) => p.slug)}
              after={
                findsShade && (
                  <p className="mt-10 border-t border-line pt-6 text-[1.0625rem] leading-[1.75] text-pretty text-cocoa-2">
                    Still guessing your shade? Our{" "}
                    <Link href="/skin-tone" className="link font-semibold">
                      free shade finder
                    </Link>{" "}
                    works it out from one photo, or you can pick it yourself.
                  </p>
                )
              }
            />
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
          <CtaPanel picture={<MatchesPicture />}>
            <h2 id="post-next-h" className="display s-h2 mx-auto max-w-[36rem] text-white lg:mx-0">
              Learn from a face <span className="s-panel-accent">that works like yours</span>
            </h2>
            <p className="mx-auto mt-6 max-w-[32rem] text-[18px] leading-relaxed text-white lg:mx-0">
              One bare-face selfie finds the artists who share your skin tone, undertone and features.
            </p>
            <FindMatchesAction />
          </CtaPanel>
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
