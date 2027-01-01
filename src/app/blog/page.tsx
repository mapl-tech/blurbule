import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { livePosts, postDate, type PostListing } from "@/lib/blog";
import { NewsletterForm } from "@/components/NewsletterForm";
import { ArrowRight } from "@/components/icons";
import { BlogCoverImage } from "@/components/BlogCover";
import { blogCover } from "@/lib/blog-covers";
import { CtaPanel } from "@/components/CtaPanel";
import { NewsletterPicture, NewsletterPictureFallback } from "@/components/NewsletterPicture";

export const metadata: Metadata = {
  title: "Blog",
  description: "Guides to skin tone, undertones, eye shapes and foundation, so you can pick what suits your face.",
  alternates: { canonical: "/blog", types: { "application/rss+xml": "/blog/rss.xml" } },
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
          {/* Beside the words, what the newsletter brings: an issue with the newest guides in it (NewsletterPicture). */}
          <CtaPanel
            newsletter
            picture={
              <Suspense fallback={<NewsletterPictureFallback />}>
                <NewsletterPicture />
              </Suspense>
            }
          >
            <h2 id="newsletter-h" className="display s-h2 mx-auto max-w-[44rem] text-white lg:mx-0">
              More tricks, <span className="s-panel-accent">in your inbox</span>
            </h2>
            {/* Tutorials are for members, so the newsletter promises only what anyone can read (the user, 2026-12-17). */}
            <p className="mx-auto mt-6 mb-12 max-w-[32rem] text-[18px] leading-relaxed text-white lg:mx-0">
              New guides from the blog: shades, undertones, eye shapes and more.
            </p>
            <NewsletterForm tone="panel" />
          </CtaPanel>
        </div>
      </section>
    </div>
  );
}

/** The cards' grid: as wide as the newsletter panel under it, one card a row on a phone, two on a tablet, three from 1024px. */
const GRID = "grid gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 lg:gap-6";

const CARD =
  "group s-card flex w-full transition-[transform,border-color,box-shadow] duration-150 ease-out hover:-translate-y-[3px] hover:border-[var(--edge-peach)] hover:shadow-[var(--shadow-soft)] motion-reduce:transition-none motion-reduce:hover:translate-y-0";
/** No underline, not even on hover (the user, 2026-12-20: "Do not make title underline on hover"): the card's lift and its
 *  "Read" arrow show it's a link. */
const TITLE = "display leading-[1.2] text-balance text-cocoa";

/** The date and reading time under a post's opening words, and the card's "Read". */
function PostFoot({ post }: { post: PostListing }) {
  return (
    <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-6 text-small">
      <p id={`${post.slug}-when`} className="text-cocoa-2">
        <time dateTime={post.publishAt}>{postDate(post.publishAt)}</time>
        <span aria-hidden> · </span>
        <span className="sr-only">, </span>
        {post.minutes}
      </p>
      <span aria-hidden className="inline-flex items-center gap-1.5 font-semibold text-tangerine-ink">
        Read
        <ArrowRight className="size-4 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none" />
      </span>
    </div>
  );
}

/**
 * Newest first, as most blogs show them: the newest post across the full width with a longer opening (the user,
 * 2026-12-17: "look like what blog pages usually look like"), then the rest as cards: the title, the post's opening words
 * ending in "…", then its date and how long it takes to read. Each whole card is the link, named by its title
 * (aria-labelledby: without it the name was the whole card, opening words included, and aria-describedby read them a
 * second time); the opening words, date and reading time describe it.
 */
async function Posts() {
  const posts = await livePosts();
  if (!posts.length) {
    return (
      <div className="s-card mx-auto max-w-[44rem] px-5 py-10 text-center">
        <h2 className="display s-h3 text-cocoa">The first guides are on their way</h2>
        <p className="s-body mx-auto mt-3 max-w-[32rem]">Subscribe below and we’ll send them to you when they’re out.</p>
      </div>
    );
  }
  const [newest, ...rest] = posts;
  // A grid for three a row, until there are three to fill it: two share the row, and one on its own goes across it
  // like the newest (design review, 2026-12-19: a lone card left two-thirds of its row empty).
  const lone = rest.length === 1;
  return (
    <ol role="list" className={rest.length >= 3 ? GRID : "grid gap-4 sm:grid-cols-2 sm:gap-5 lg:gap-6"}>
      {/* Span every column the grid has: lg:col-span-3 in the two-column grid would add an empty third column and leave the cards below 24px short. */}
      <li className={rest.length >= 3 ? "flex sm:col-span-2 lg:col-span-3" : "flex sm:col-span-2"}>
        <PostCard post={newest} words={newest.lead || newest.excerpt || newest.summary} wide first />
      </li>
      {rest.map((p) => (
        <li key={p.slug} className={lone ? "flex sm:col-span-2" : "flex"}>
          <PostCard post={p} words={p.excerpt || p.summary} wide={lone} />
        </li>
      ))}
    </ol>
  );
}

/**
 * One post's card. With a picture (lib/blog-covers.ts; the user, 2026-12-20: "add pictures"): the picture on top, then
 * the title, the opening words and the date; a card across the list puts the picture beside the words from 1024px.
 * Without one, the card as it was: the title, and from 1024px the words beside it on a card across the list.
 */
function PostCard({ post, words, wide, first = false }: { post: PostListing; words: string; wide: boolean; first?: boolean }) {
  const cover = blogCover(post.slug);
  // The same size as every other post's title (the user, 2026-12-20: "fix the mismatch in heading font sizes").
  const title = (
    <h2 id={`${post.slug}-title`} className={`${TITLE} text-[1.25rem] md:text-[1.375rem]`}>
      {post.title}
    </h2>
  );
  const about = (gap: string) => (
    <p id={`${post.slug}-about`} className={`s-body ${gap}`}>
      {words}
    </p>
  );
  const across = cover
    ? "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-center lg:gap-12"
    : "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:gap-12";
  return (
    <Link
      href={`/blog/${post.slug}`}
      aria-labelledby={`${post.slug}-title`}
      aria-describedby={`${post.slug}-about ${post.slug}-when`}
      // Every card across the list has the newest one's padding, so their pictures and words line up one under another.
      className={`${CARD} flex-col ${wide ? "!p-6 md:!p-9" : "!p-6 md:!p-7"} ${wide ? across : ""}`}
    >
      {cover ? (
        <>
          <BlogCoverImage
            cover={cover}
            decorative
            eager={first}
            sizes={wide ? "(min-width: 1024px) 520px, 90vw" : "(min-width: 1024px) 340px, (min-width: 640px) 45vw, 90vw"}
          />
          <div className={`mt-5 flex flex-1 flex-col ${wide ? "lg:mt-0" : ""}`}>
            {title}
            {about("mt-3")}
            <PostFoot post={post} />
          </div>
        </>
      ) : (
        <>
          {title}
          <div className="flex flex-1 flex-col">
            {about(`${first ? "mt-4" : "mt-3"} ${wide ? "lg:mt-1" : ""}`)}
            <PostFoot post={post} />
          </div>
        </>
      )}
    </Link>
  );
}

function ListSkeleton() {
  return (
    <div className={GRID} aria-busy="true" aria-label="Loading">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className={`s-card flex flex-col gap-3 !p-6 md:!p-7 ${i === 0 ? "sm:col-span-2 lg:col-span-3 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-center lg:gap-12" : ""}`}
        >
          <div className="aspect-[3/2] animate-pulse rounded-[22px] bg-blush-100" />
          <div className="flex flex-col gap-3">
            <div className="h-6 w-4/5 animate-pulse rounded bg-blush-100" />
            <div className="h-6 w-3/5 animate-pulse rounded bg-blush-100" />
            <div className="mt-2 h-4 w-full animate-pulse rounded bg-blush-100" />
            <div className="h-4 w-full animate-pulse rounded bg-blush-100" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-blush-100" />
            <div className="mt-6 h-4 w-40 animate-pulse rounded bg-blush-100" />
          </div>
        </div>
      ))}
    </div>
  );
}
