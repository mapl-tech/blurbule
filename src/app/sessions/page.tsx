import Link from "next/link";
import { PortalFrame } from "@/components/PortalFrame";
import { Suspense } from "react";
import { currentSide, requireUser } from "@/lib/auth";
import { settleBookings, bookingLabel } from "@/lib/bookings";
import { LEARNER_SESSIONS_LEDE, NOTHING_BOOKED, NO_ARTIST_SESSIONS, NO_LIVE_MATCHES, NO_PROFILE_SESSIONS, liveMatches, sessionRows, strongChip, type SessionRow } from "@/lib/sessions-list";
import { mediaUrl, photoSrcSet } from "@/lib/media";
import { EmptyState, PageSkeleton, formatLearnerPrice, formatWhen } from "@/components/ui";
import { LiveLooks } from "@/components/LiveLooks";
import { PORTAL_ICONS } from "@/components/portal-icons";

export const metadata = { title: "Live sessions" };

type Row = SessionRow;

/** A white card that lifts a little when pointed at, as the blog's posts do. */
const CARD =
  "card rounded-[28px] transition-[transform,border-color,box-shadow] duration-150 ease-out hover:-translate-y-[3px] hover:border-[var(--edge-peach)] hover:shadow-[var(--shadow-soft)] motion-reduce:transition-none motion-reduce:hover:translate-y-0";

/**
 * One session on its own white card (the user, 2026-12-17: one for each booking, confirmed or not, the Payments page as
 * the model), laid out like the Library's replays (the user, 2026-12-20, of a replay row: "i prefer this design for
 * here"): the look's finished photo (the user, 2026-12-20: "pretty sure we talked about putting the picture of the look
 * here"), with the replays' play mark once there's a recording to watch; then the look's title (the user, 2026-12-18:
 * "put the title here too"; as booked, like the session's own page, and "Live session" for one booked without a look)
 * and who with; then when it starts and where it stands. The session's own page has the end time.
 */
function SessionList({ items, timezone, viewer }: { items: Row[]; timezone: string; viewer: "learner" | "artist" }) {
  return (
    <ul role="list" className="flex flex-col gap-3">
      {items.map((b) => (
        <li key={b.id}>
          <Link href={`/sessions/${b.id}`} className={`group flex min-h-16 items-center gap-4 ${b.look_after ? "py-3 pr-5 pl-3" : "px-5 py-4"} ${CARD}`}>
            {b.look_after ? (
              // The look as booked (else as it is now).
              <span aria-hidden className="relative aspect-[3/4] w-14 shrink-0 overflow-hidden rounded-[12px] bg-blush-100 md:w-16">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={mediaUrl(b.look_after)!}
                  srcSet={photoSrcSet(mediaUrl(b.look_after))}
                  sizes="64px"
                  alt=""
                  className="size-full object-cover"
                  loading="lazy"
                  decoding="async"
                />
                {b.recording_file && (
                  <span className="absolute right-1 bottom-1 grid size-6 place-items-center rounded-full bg-white/90 text-rose-700 shadow-[0_1px_4px_color-mix(in_srgb,var(--cocoa)_28%,transparent)]">
                    <svg viewBox="0 0 12 12" className="size-3 translate-x-px">
                      <path d="M3.2 1.9v8.2L10 6z" fill="currentColor" />
                    </svg>
                  </span>
                )}
              </span>
            ) : (
              <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-blush-100 text-rose-700">
                <PORTAL_ICONS.sessions className="size-5" />
              </span>
            )}
            <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <span className="min-w-0">
                <span
                  title={b.look_title ?? undefined}
                  className="line-clamp-2 font-semibold text-ink [overflow-wrap:anywhere] group-hover:underline group-hover:decoration-rose-700/40 group-hover:underline-offset-4"
                >
                  {b.look_title ?? "Live session"}
                </span>
                <span className="block text-small text-ink-2">With {b.other_name}</span>
              </span>
              <span className="flex flex-col items-start gap-2 sm:shrink-0 sm:items-end">
                <span className="text-small text-ink-2">{formatWhen(b.starts_at, timezone)}</span>
                <span className={strongChip(b) ? "chip chip-strong" : "chip"}>{bookingLabel(b, viewer)}</span>
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** For a learner with nothing booked: the closest matches who teach live, one tap from their open times. */
async function Bookable({ userId }: { userId: string }) {
  const { hasProfile, live } = await liveMatches(userId);
  // Sessions are booked with a match who teaches live: say which of the two is missing.
  if (live.length === 0) {
    return hasProfile ? (
      <EmptyState title={NO_LIVE_MATCHES.title} body={NO_LIVE_MATCHES.body} action={{ href: "/matches", label: NO_LIVE_MATCHES.button }} />
    ) : (
      <EmptyState title={NO_PROFILE_SESSIONS.title} body={NO_PROFILE_SESSIONS.body} action={{ href: "/start", label: NO_PROFILE_SESSIONS.button }} />
    );
  }
  return (
    <section aria-labelledby="book-h" className="flex flex-col gap-6">
      <div>
        <h2 id="book-h" className="display display-4 text-ink">
          Book your first session
        </h2>
        <p className="mt-2 text-ink-2">Your closest matches who teach live.</p>
      </div>
      <ul role="list" className="flex flex-col gap-3">
        {live.map((m) => (
          <li key={m.id} className="card flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[28px] p-4 sm:px-6 sm:py-5">
            <span className="block size-16 shrink-0 overflow-hidden rounded-full bg-blush-100">
              {/* The artist in their top finished look: their face profile photo is private. */}
              {m.cover_after && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={mediaUrl(m.cover_after)!}
                  srcSet={photoSrcSet(mediaUrl(m.cover_after))}
                  sizes="96px"
                  alt=""
                  className="size-full origin-[50%_46%] scale-[1.5] object-cover"
                  loading="lazy"
                />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <Link href={`/experts/${m.id}`} className="display text-[22px] leading-tight text-ink hover:underline hover:decoration-rose-700/40 hover:underline-offset-4">
                {m.name}
              </Link>
              <span className="block text-small text-ink-2">
                {m.score}% match, live from <span className="font-semibold text-ink tabular-nums">{formatLearnerPrice(m.live_from_cents!)}</span>
              </span>
            </span>
            <Link href={`/experts/${m.id}#live`} className="btn btn-secondary btn-sm w-full sm:w-auto">
              See their live looks
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function Sessions() {
  const user = await requireUser(undefined, "/sessions");
  await settleBookings();
  // Sessions they teach in the Artist portal, sessions they booked in the Learner portal (someone on both has both).
  const isExpert = (await currentSide(user)) === "artist";
  const { rows, upcoming, past } = await sessionRows(user.id, isExpert ? "artist" : "learner");
  const viewer = isExpert ? "artist" : "learner";

  // The page's sessions keep a column 860px wide for reading. The looks they teach live, with the sessions booked from
  // them (the user, 2026-12-19: "move this into the artist live session tab"), after what's coming up, have a container of
  // their own: beside the portal's menu it's as wide as the Looks page's, so their boxes are the same size as the Looks
  // page's (the user, 2026-12-31: "live session box should be similar size as looks boxes"; .sessions-looks in
  // globals.css); anywhere else it's the same 860px.
  const liveLooks = isExpert && (
    <div className={`container-page sessions-looks ${rows.length === 0 ? "mt-10" : "mt-14"}`}>
      <LiveLooks artistId={user.id} artistName={user.name} tz={user.timezone || "UTC"} />
    </div>
  );
  return (
    <>
      <div className="container-page max-w-[860px] pt-8 md:pt-14">
        <header>
          <h1 className="display display-2 text-ink">Your live sessions</h1>
          {!isExpert && (
            <p className="lede mt-4">{LEARNER_SESSIONS_LEDE}</p>
          )}
        </header>
        <div className="mt-10 md:mt-12">
          {rows.length === 0 ? (
            isExpert ? (
              <EmptyState
                title={NO_ARTIST_SESSIONS.title}
                body={NO_ARTIST_SESSIONS.body}
                action={{ href: NO_ARTIST_SESSIONS.href, label: NO_ARTIST_SESSIONS.button }}
              />
            ) : (
              <Bookable userId={user.id} />
            )
          ) : (
            <section aria-labelledby="up-h">
              <h2 id="up-h" className="display display-4 mb-4 text-ink">
                Coming up
              </h2>
              {upcoming.length ? (
                <SessionList items={upcoming} timezone={user.timezone} viewer={viewer} />
              ) : (
                // In a white box like the sessions' own, the height of one without a photo (the user, 2026-12-20: "put
                // 'nothing booked...' in white box").
                <p className="card flex min-h-16 items-center rounded-[28px] px-5 py-4 text-ink-2">{NOTHING_BOOKED}</p>
              )}
            </section>
          )}
        </div>
      </div>
      {liveLooks}
      {rows.length > 0 && past.length > 0 && (
        <div className="container-page mt-14 max-w-[860px]">
          <section aria-labelledby="past-h">
            <h2 id="past-h" className="display display-4 mb-4 text-ink">
              Past and cancelled
            </h2>
            <SessionList items={past} timezone={user.timezone} viewer={viewer} />
          </section>
        </div>
      )}
    </>
  );
}

export default function SessionsPage() {
  return (
    <PortalFrame>
      <Suspense fallback={<PageSkeleton />}>
        <Sessions />
      </Suspense>
    </PortalFrame>
  );
}
