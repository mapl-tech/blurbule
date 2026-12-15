import Link from "next/link";
import { Suspense } from "react";
import { currentSide, requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { settleBookings, hasEnded, inOvertime, bookingLabel, type Booking } from "@/lib/bookings";
import { getFaceProfile, shortlist, toMatchProfile } from "@/lib/queries";
import { mediaUrl, photoSrcSet } from "@/lib/media";
import { formatInZone } from "@/lib/zones";
import { EmptyState, PageSkeleton, formatAllIn } from "@/components/ui";

export const metadata = { title: "Live sessions" };

type Row = Booking & { other_name: string };

/** One session as an agenda line: the date set like a desk calendar, then who, when, and where it stands. */
function SessionList({ items, timezone, viewer }: { items: Row[]; timezone: string; viewer: "learner" | "artist" }) {
  const part = (iso: string, opts: Intl.DateTimeFormatOptions) => formatInZone(iso, timezone, opts);
  return (
    <ul role="list" className="border-t border-line">
      {items.map((b) => {
        const end = new Date(new Date(b.starts_at).getTime() + b.minutes * 60_000).toISOString();
        return (
          <li key={b.id} className="border-b border-line">
            <Link href={`/sessions/${b.id}`} className="group flex items-center gap-5 py-5 sm:gap-7">
              <span className="flex w-14 shrink-0 flex-col items-center rounded-[16px] bg-card py-2 text-center ring-1 ring-line" aria-hidden>
                <span className="text-[12px] font-semibold text-rose-700">{part(b.starts_at, { weekday: "short" })}</span>
                <span className="display text-[24px] leading-tight tabular-nums text-ink">{part(b.starts_at, { day: "numeric" })}</span>
                <span className="text-[12px] text-ink-2">{part(b.starts_at, { month: "short" })}</span>
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <span className="min-w-0">
                  <span className="block font-semibold text-ink group-hover:underline group-hover:decoration-rose-700/40 group-hover:underline-offset-4">
                    With {b.other_name}
                  </span>
                  <span className="block text-small text-ink-2">
                    <span className="sr-only">{part(b.starts_at, { weekday: "long", month: "long", day: "numeric" })}, </span>
                    {part(b.starts_at, { hour: "numeric", minute: "2-digit" })} to{" "}
                    {part(end, { hour: "numeric", minute: "2-digit", timeZoneName: "short" })}
                  </span>
                </span>
                <span className={`self-start sm:self-auto ${b.status === "confirmed" && !b.move_asked_at && !b.proposed_at ? "chip chip-strong" : "chip"}`}>
                  {bookingLabel(b, viewer)}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** For a learner with nothing booked: the closest matches who teach live, one tap from their open times. */
async function Bookable({ userId }: { userId: string }) {
  const profile = await getFaceProfile(userId, "learner");
  const live = profile ? (await shortlist(toMatchProfile(profile), userId)).filter((m) => m.live_enabled && m.live_from_cents).slice(0, 3) : [];
  // Sessions are booked with a match who teaches live: say which of the two is missing.
  if (live.length === 0) {
    return profile ? (
      <EmptyState
        title="No sessions yet"
        body="None of your matches teach live just yet. Their video tutorials are ready whenever you are."
        action={{ href: "/matches", label: "See my matches" }}
      />
    ) : (
      <EmptyState
        title="No sessions yet"
        body="Live sessions are with your matches, so start with your selfie. Then watch a full look done on your artist’s own face, from bare skin to finished, and ask anything along the way."
        action={{ href: "/start", label: "Find my matches" }}
      />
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
      <ul role="list" className="border-t border-line">
        {live.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line py-5">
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
                {m.score}% match, live from <span className="font-semibold text-ink tabular-nums">{formatAllIn(m.live_from_cents!)}</span>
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
  const rows = await all<Row>(
    `SELECT b.*, u.display_name AS other_name FROM bookings b JOIN users u ON u.id = ${isExpert ? "b.user_id" : "b.expert_id"}
      WHERE ${isExpert ? "b.expert_id" : "b.user_id"} = ? AND b.status NOT IN ('pending_payment','expired')
      ORDER BY b.starts_at`,
    user.id,
  );
  // Requests waiting for the artist's answer are coming up too; ones that weren't confirmed are with the past. One
  // running over (the artist finishing the look) is still on.
  const upcoming = rows.filter((b) => (b.status === "confirmed" || b.status === "requested") && (!hasEnded(b) || inOvertime(b)));
  const past = rows.filter((b) => !upcoming.includes(b)).reverse();
  const viewer = isExpert ? "artist" : "learner";

  return (
    <div className="container-page max-w-[860px] pt-8 md:pt-14">
      <header>
        <h1 className="display display-2 text-ink">Your live sessions</h1>
        {!isExpert && (
          <p className="lede mt-4">A front-row seat to a pro at work, one to one on video. Every session is recorded, and the replay stays in your library.</p>
        )}
      </header>
      <div className="mt-10 md:mt-12">
        {rows.length === 0 ? (
          isExpert ? (
            <EmptyState
              title="No sessions booked yet"
              body="Turn on live sessions, choose the looks you teach live and mark the dates you’re free, and learners can book you."
              action={{ href: "/studio/live", label: "Set up live sessions" }}
            />
          ) : (
            <Bookable userId={user.id} />
          )
        ) : (
          <div className="flex flex-col gap-14">
            <section aria-labelledby="up-h">
              <h2 id="up-h" className="display display-4 mb-4 text-ink">
                Coming up
              </h2>
              {upcoming.length ? (
                <SessionList items={upcoming} timezone={user.timezone} viewer={viewer} />
              ) : (
                <p className="text-ink-2">Nothing booked right now.</p>
              )}
            </section>
            {past.length > 0 && (
              <section aria-labelledby="past-h">
                <h2 id="past-h" className="display display-4 mb-4 text-ink">
                  Past and cancelled
                </h2>
                <SessionList items={past} timezone={user.timezone} viewer={viewer} />
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function SessionsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Sessions />
    </Suspense>
  );
}
