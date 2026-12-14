import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { livePosts, postDate } from "@/lib/blog";
import { NewsletterForm } from "@/components/NewsletterForm";

export const metadata: Metadata = {
  title: "Blog",
  description: "Guides to skin tone, undertones, eye shapes and foundation, so you can pick what suits your face.",
  alternates: { types: { "application/rss+xml": "/blog/rss.xml" } },
};

export default function BlogPage() {
  return (
    <div className="sorbet-page">
      <section className="s-section !pb-0" aria-labelledby="blog-title">
        <div className="container-page">
          <div className="s-head">
            <p className="s-label s-label-nude">The Blurbule blog</p>
            <h1 id="blog-title" className="display s-h2 mt-5 text-cocoa md:text-[3.5rem]">
              Makeup, <span className="grad-words">minus the guesswork</span>
            </h1>
            <p className="s-lede mt-5 max-w-[36rem]">
              Guides to shades, undertones and eye shapes, so you can pick what suits your face.
            </p>
          </div>
        </div>
      </section>

      <section className="s-section" aria-label="Posts">
        <div className="container-page">
          <Suspense fallback={<ListSkeleton />}>
            <Posts />
          </Suspense>
        </div>
      </section>

      <section className="s-section !pt-0" aria-labelledby="newsletter-h">
        <div className="container-page">
          <div className="s-panel">
            <h2 id="newsletter-h" className="display s-h2 mx-auto max-w-[44rem] text-white">
              More tricks, in your inbox
            </h2>
            <p className="mx-auto mt-5 mb-8 max-w-[32rem] text-[18px] leading-relaxed text-white">
              New guides from the blog and the latest tutorials from our artists.
            </p>
            <NewsletterForm tone="panel" />
          </div>
        </div>
      </section>
    </div>
  );
}

/** Newest first: a quiet list, so the titles do the work. */
async function Posts() {
  const posts = await livePosts();
  if (!posts.length) {
    return (
      <div className="mx-auto max-w-[44rem] border-y border-line py-10 text-center">
        <h2 className="display s-h3 text-cocoa">The first guides are on their way</h2>
        <p className="s-body mx-auto mt-3 max-w-[32rem]">Subscribe below and we&apos;ll send them to you when they&apos;re out.</p>
      </div>
    );
  }
  return (
    <ol role="list" className="mx-auto max-w-[48rem] border-t border-line">
      {posts.map((p) => (
        <li key={p.slug} className="border-b border-line">
          {/* The whole entry is the link, its title the name. */}
          <Link href={`/blog/${p.slug}`} className="group block py-8 md:py-10" aria-describedby={`${p.slug}-about`}>
            <p className="text-small text-cocoa-2">
              <time dateTime={p.publishAt}>{postDate(p.publishAt)}</time>, {p.minutes}
            </p>
            <h2 className="display mt-2 text-[1.5rem] leading-[1.2] text-balance text-cocoa underline decoration-transparent decoration-2 underline-offset-[6px] transition-colors group-hover:decoration-rose-700 md:text-[1.875rem]">
              {p.title}
            </h2>
            <p id={`${p.slug}-about`} className="s-body mt-3 max-w-[40rem]">
              {p.summary}
            </p>
          </Link>
        </li>
      ))}
    </ol>
  );
}

function ListSkeleton() {
  return (
    <div className="mx-auto flex max-w-[48rem] flex-col gap-8" aria-busy="true" aria-label="Loading">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-3 border-b border-line pb-8">
          <div className="h-4 w-40 animate-pulse rounded bg-blush-100" />
          <div className="h-8 w-4/5 animate-pulse rounded bg-blush-100" />
          <div className="h-4 w-full animate-pulse rounded bg-blush-100" />
        </div>
      ))}
    </div>
  );
}
