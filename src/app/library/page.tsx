import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { EMPTY_LIBRARY, libraryLede, ownedLooks, replays } from "@/lib/library";
import { settleBookings } from "@/lib/bookings";
import { BeforeAfter, EmptyState, PageSkeleton, formatWhen } from "@/components/ui";
import { videoLength } from "@/lib/video";
import { ChevronRight, PlaySquare } from "@/components/icons";
import { mediaUrl, photoSrcSet } from "@/lib/media";

export const metadata = { title: "Library" };

/** A white card that lifts a little when pointed at, as the blog's posts do. */
const CARD =
  "card rounded-[28px] transition-[transform,border-color,box-shadow] duration-150 ease-out hover:-translate-y-[3px] hover:border-[var(--edge-peach)] hover:shadow-[var(--shadow-soft)] motion-reduce:transition-none motion-reduce:hover:translate-y-0";

async function Library() {
  const user = await requireUser(["learner"], "/library");
  await settleBookings();
  const [looks, recordings] = await Promise.all([ownedLooks(user.id), replays(user.id)]);

  return (
    <div className="container-page pt-8 md:pt-14">
      <header className="max-w-[760px]">
        <h1 className="display display-2 text-ink">Your library</h1>
        <p className="lede mt-4">
          {libraryLede(looks.length, recordings.length)}
          {/* Ad-free (the user, 2026-12-21 and 2026-12-30: "across the site, where appropriate, include that the videos
              unlocked are uninterrupted, ad-free"). On this page only: the app's library has its own words. */}
          {" "}Every one plays uninterrupted and <span className="whitespace-nowrap">ad-free</span>.
        </p>
      </header>

      {looks.length === 0 && recordings.length === 0 ? (
        <div className="mt-10">
          <EmptyState
            title={EMPTY_LIBRARY.title}
            body={EMPTY_LIBRARY.body}
            action={{ href: "/matches", label: EMPTY_LIBRARY.button }}
          />
        </div>
      ) : (
        <div className="mt-10 flex flex-col gap-16 md:mt-12 md:gap-20">
          {/* No "Pick up where you left off" panel above the list (the user, 2026-12-20: "remove this"): the tutorial
              opened last is simply the first card. */}
          {looks.length > 0 && (
            <section aria-labelledby="all-h">
              <h2 id="all-h" className="display display-4 text-ink">
                Tutorials
              </h2>
              {/* A white card for each look (the user, 2026-12-17: the list felt flat; the Payments page is the model). */}
              <ul role="list" className="mt-6 grid gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 lg:gap-6">
                {looks.map((l, i) => (
                  <li key={l.id} className="flex">
                    <Link href={`/looks/${l.id}#tutorial`} className={`look-link w-full ${CARD} p-3`}>
                      <BeforeAfter before={l.before} after={l.after} name={l.name} size="sm" priority={i === 0} />
                      <div className="flex flex-1 flex-col px-2 pt-4 pb-2">
                        {/* 19px on computers and 17px on phones, as on the artists' Looks page (the user, 2026-12-18: "yes"). */}
                        <h3 className="look-title display text-[17px] leading-tight text-ink md:text-[19px]">{l.title}</h3>
                        <p className="mt-1.5 text-small text-ink-2">
                          {l.name}
                          {l.video_seconds ? `, ${videoLength(l.video_seconds)} video` : ""}
                        </p>
                        <span className="mt-auto inline-flex items-center gap-1 pt-4 text-small font-semibold text-rose-700">
                          Watch
                          <ChevronRight className="size-4" />
                        </span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {recordings.length > 0 && (
            <section aria-labelledby="rec-h">
              <h2 id="rec-h" className="display display-4 text-ink">
                Live session replays
              </h2>
              <ul role="list" className="mt-6 flex flex-col gap-3">
                {recordings.map((r) => (
                  <li key={r.id}>
                    <Link
                      href={`/sessions/${r.id}`}
                      className={`group flex min-h-16 items-center gap-4 ${r.after ? "py-3 pr-5 pl-3" : "px-5 py-4"} ${CARD}`}
                    >
                      {r.after ? (
                        // The look's finished photo, with a play mark on it: it's a recording to watch.
                        <span aria-hidden className="relative aspect-[3/4] w-14 shrink-0 overflow-hidden rounded-[12px] bg-blush-100 md:w-16">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={mediaUrl(r.after)!}
                            srcSet={photoSrcSet(mediaUrl(r.after))}
                            sizes="64px"
                            alt=""
                            className="size-full object-cover"
                            loading="lazy"
                            decoding="async"
                          />
                          <span className="absolute right-1 bottom-1 grid size-6 place-items-center rounded-full bg-white/90 text-rose-700 shadow-[0_1px_4px_color-mix(in_srgb,var(--cocoa)_28%,transparent)]">
                            <svg viewBox="0 0 12 12" className="size-3 translate-x-px">
                              <path d="M3.2 1.9v8.2L10 6z" fill="currentColor" />
                            </svg>
                          </span>
                        </span>
                      ) : (
                        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-blush-100 text-rose-700">
                          <PlaySquare className="size-5" />
                        </span>
                      )}
                      {/* The look's title, then who with, as on the Live sessions list ("Live session" for one booked without a
                          look). */}
                      <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                        <span className="min-w-0">
                          <span
                            title={r.title ?? undefined}
                            className="line-clamp-2 font-semibold text-ink [overflow-wrap:anywhere] group-hover:underline group-hover:decoration-rose-700/40 group-hover:underline-offset-4"
                          >
                            {r.title ?? "Live session"}
                          </span>
                          <span className="block text-small text-ink-2">With {r.name}</span>
                        </span>
                        <span className="text-small text-ink-2 sm:shrink-0">{formatWhen(r.starts_at, user.timezone)}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

export default function LibraryPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Library />
    </Suspense>
  );
}
