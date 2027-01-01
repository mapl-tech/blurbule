import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all, nowIso, parseJson } from "@/lib/db";
import { bookingLabel, canJoin, settleBookings, type Booking } from "@/lib/bookings";
import { getFaceProfile, pickedArtists, toMatchProfile } from "@/lib/queries";
import { knownUndertone, lidPhrase, shadesName, toShades, type PartialFeatureSet } from "@/lib/face";
import { formatDay, learnerPayments, paymentDay, paymentLink, paymentState, paymentWhat } from "@/lib/learner-payments";
import { bookingNoticeText, type BookingNotice } from "@/lib/notifications";
import { mediaUrl, photoSrcSet } from "@/lib/media";
import { formatUsd } from "@/lib/money";
import { LEARNER_PORTAL, noticeSideSql } from "@/lib/portal";
import { LISTED } from "@/lib/card-sql";
import { PageSkeleton, formatWhen } from "@/components/ui";
import { ArrowRight } from "@/components/icons";
import { myTries } from "@/lib/tries";
import { MyTriesGrid } from "@/components/MyTries";
import { EvenRows, FadeBox } from "@/components/FadeBox";

export const metadata = { title: LEARNER_PORTAL };

type Upcoming = Booking & { name: string; look_title: string | null };
type Watching = { id: string; title: string; name: string; after: string | null };
type News = {
  id: string;
  kind: "new_match" | "payout" | "moderation" | BookingNotice;
  /** When it was sent: a reminder says "today" or "tomorrow" as it did then. */
  created_at: string;
  read_at: string | null;
  expert_id: string | null;
  booking_id: string | null;
  score: number | null;
  starts_at: string | null;
  minutes: number | null;
  status: string | null;
  /** The artist's name (a new match, a session); none for a notice with its own words, like a refund. */
  name: string | null;
  title: string | null;
  path: string | null;
};

/**
 * The learner portal's overview: what's coming up, what they're watching, who they saved, what they paid, what's new and
 * the face their matches are made from. Each card shows a little and links to the page with the rest.
 */
async function Overview() {
  const user = await requireUser(undefined, "/portal");
  // Someone who only teaches has the Artist portal; the Learner portal is theirs once they start learning (/learn).
  if (!user.learns) redirect(user.teaches ? "/studio" : "/learn");
  await settleBookings();
  const now = nowIso();

  // What the overview shows is then read at once rather than one after another: each of these only reads (the user,
  // 2026-12-31: "Things are really slow"). Who they saved is worked out from their face profile, as soon as it's in.
  const profileRead = getFaceProfile(user.id, "learner");
  const [profile, upcoming, watching, saved, payments, tries, news] = await Promise.all([
    profileRead,
    all<Upcoming>(
      `SELECT b.*, u.display_name AS name,
              COALESCE((SELECT s.title FROM look_snapshots s WHERE s.id = b.snapshot_id), (SELECT l.title FROM looks l WHERE l.id = b.look_id)) AS look_title
         FROM bookings b JOIN users u ON u.id = b.expert_id
        WHERE b.user_id = ? AND b.status IN ('confirmed','requested') AND b.ends_at > ? ORDER BY b.starts_at LIMIT 3`,
      user.id,
      now,
    ),
    all<Watching>(
      `SELECT l.id, l.title, u.display_name AS name, l.photo_front AS after
         FROM purchases p JOIN looks l ON l.id = p.look_id JOIN users u ON u.id = l.expert_id
        WHERE p.user_id = ? ORDER BY COALESCE(p.last_viewed_at, p.created_at) DESC LIMIT 3`,
      user.id,
    ),
    profileRead.then(async (p) => (await pickedArtists(p ? toMatchProfile(p) : null, user.id, "saved")).slice(0, 4)),
    learnerPayments(user.id, 3),
    myTries(user),
    all<News>(
      // The learner side's notices only (someone who also teaches has theirs in the studio), and no new match with an
      // artist learners can't find now: hidden since (bookings.hideArtist), or whose tax information isn't in, as on the
      // Notifications page (logic audit 2026-12-18). Those with their own words (a refund, a report, our team acting on
      // the account) have no artist or session to name: they say what they are.
      `SELECT n.id, n.kind, n.created_at, n.read_at, n.expert_id, n.booking_id, n.score, n.title, n.path, b.starts_at, b.minutes, b.status, u.display_name AS name
         FROM notifications n
         LEFT JOIN bookings b ON b.id = n.booking_id
         LEFT JOIN users u ON u.id = CASE WHEN n.kind = 'new_match' THEN n.expert_id ELSE b.expert_id END
        WHERE n.user_id = ? AND ${noticeSideSql("learner")}
          AND NOT (n.kind = 'new_match' AND NOT EXISTS (SELECT 1 FROM expert_profiles he WHERE he.user_id = n.expert_id AND he.hidden_at IS NULL AND ${LISTED("he")}))
        ORDER BY n.created_at DESC LIMIT 3`,
      user.id,
    ),
  ]);
  const features = profile ? parseJson<PartialFeatureSet>(profile.features, {}) : {};
  // The features their matches are made from, each its own chip on the card.
  const face = profile
    ? [
        `${shadesName(toShades(profile.skin_depth, profile.skin_depth_2))} skin`,
        knownUndertone(profile.undertone) && `${profile.undertone} undertone`,
        features.lidType && lidPhrase(features.lidType),
        features.eyeShape && `${features.eyeShape} eyes`,
      ].filter((f): f is string => Boolean(f))
    : null;

  return (
    <div className="container-page flex flex-col gap-8 pt-8 pb-4 md:gap-10 md:pt-12">
      <header>
        <h1 className="display display-2 text-ink [overflow-wrap:anywhere]">Hey, {user.display_name}</h1>
        <p className="mt-3 max-w-[36rem] text-body text-ink-2 md:text-[18px]">
          {profile ? "Your matches, tutorials, live sessions and payments, all in one place." : "Let’s find your makeup crush."}
        </p>
      </header>

      {!profile && (
        <section aria-labelledby="first-h" className="s-grad-card">
          <h2 id="first-h" className="display s-h3 text-white">
            One selfie, then the fun starts
          </h2>
          <p className="mt-3 max-w-[32rem] text-[17px] leading-relaxed text-white">
            Take it bare-faced and straight on, and we&rsquo;ll match you with makeup pros who share your features.
          </p>
          <Link href="/start" className="btn btn-light mt-6 w-full sm:w-auto">
            Find my matches
            <ArrowRight />
          </Link>
        </section>
      )}

      {/* Cards in a row as tall as each other, as they were (the user, 2026-12-19: "reverting this to the previous style,
          boxes same height"), and since 2026-12-31 as tall as the shorter of the two, the other's extra fading out (EvenRows). */}
      <EvenRows className="grid gap-5 xl:grid-cols-2">
        <Card id="next" title="Up next" more={{ href: "/sessions", label: "All sessions" }}>
          {upcoming.length ? (
            <ul role="list" className="divide-y divide-line">
              {upcoming.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0">
                  <Link href={`/sessions/${b.id}`} className="min-w-0 flex-1 hover:text-rose-700">
                    {/* The look's title first, as booked (the user, 2026-12-18: "put the title here too"), as on Live sessions; two lines at most, ending in "…". */}
                    <span title={b.look_title ?? undefined} className="line-clamp-2 font-semibold text-ink [overflow-wrap:anywhere]">{b.look_title ?? "Live session"}</span>
                    <span className="block text-small text-ink-2">Live with {b.name}</span>
                    <span className="block text-small text-ink-2">{formatWhen(b.starts_at, user.timezone)}</span>
                    {/* A request, a new time or a move still waiting for someone's answer. */}
                    {(b.status === "requested" || b.proposed_at || b.move_asked_at) && (
                      <span className="block text-small font-semibold text-rose-700">{bookingLabel(b, "learner")}</span>
                    )}
                  </Link>
                  {canJoin(b, "learner") && (
                    <Link href={`/sessions/${b.id}/room`} className="btn btn-primary btn-sm">
                      Join now
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty
              text="No live sessions booked. Book one from an artist’s page: just you and them on a video call, watching the whole look done on their face while you ask anything."
              href="/matches"
              label="Browse my matches"
            />
          )}
        </Card>

        <Card id="watch" title="Keep watching" more={{ href: "/library", label: "Your library" }}>
          {watching.length ? (
            <ul role="list" className="flex flex-col gap-3">
              {watching.map((l) => (
                <li key={l.id}>
                  <Link href={`/looks/${l.id}`} className="group flex items-center gap-4">
                    <Thumb id={l.after} />
                    <span className="min-w-0">
                      <span title={l.title} className="line-clamp-2 font-semibold text-ink [overflow-wrap:anywhere] group-hover:text-rose-700">{l.title}</span>
                      <span className="block text-small text-ink-2">with {l.name}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty
              text="Nothing unlocked yet. Every tutorial you unlock lands here, yours to rewatch for good."
              href="/matches"
              label="Find a look to learn"
            />
          )}
        </Card>

        <Card id="saved" title="Saved artists" more={{ href: "/saved", label: "All saved" }}>
          {saved.length ? (
            <ul role="list" className="flex flex-col gap-3">
              {saved.map((m) => (
                <li key={m.id}>
                  <Link href={`/experts/${m.id}`} className="group flex items-center gap-4">
                    <Thumb id={m.cover_after} round />
                    <span className="min-w-0 flex-1 font-semibold text-ink group-hover:text-rose-700">{m.name}</span>
                    {m.score > 0 && <span className="text-small font-semibold text-rose-700 tabular-nums">{m.score}% match</span>}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty text="Nobody saved yet. Swipe right on a match and they’ll wait for you here." href="/matches" label="Open my deck" />
          )}
        </Card>

        <Card id="pay" title="Payments" more={{ href: "/payments", label: "All payments" }}>
          {payments.length ? (
            <ul role="list" className="divide-y divide-line">
              {payments.map((p) => {
                const state = paymentState(p);
                return (
                  <li key={p.id} className="py-3 first:pt-0">
                    <Link href={paymentLink(p)} className="group flex items-start justify-between gap-4">
                      <span className="min-w-0">
                        <span className="block font-semibold text-ink [overflow-wrap:anywhere] group-hover:text-rose-700">{paymentWhat(p)}</span>
                        <span className="block text-small text-ink-2">
                          {p.kind === "settle" ? "to Blurbule" : `with ${p.artist}`}, {formatDay(paymentDay(p), user.timezone)}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-semibold text-ink tabular-nums">{formatUsd(p.total_cents)}</span>
                        <span className={`block text-small ${state.refunded ? "text-sage" : "text-ink-2"}`}>{state.label}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty text="No payments yet. Browsing your matches is free, so window-shop away." />
          )}
        </Card>

        <Card id="news" title="What’s new" more={{ href: "/notifications", label: "All notifications" }}>
          {news.length ? (
            <ul role="list" className="divide-y divide-line">
              {news.map((n) => (
                <li key={n.id} className="py-3 first:pt-0">
                  <Link
                    href={n.kind === "new_match" ? `/experts/${n.expert_id}` : n.booking_id ? `/sessions/${n.booking_id}` : (n.path ?? "/notifications")}
                    className="group flex min-h-11 items-start gap-3 py-1"
                  >
                    {!n.read_at && (
                      <span className="mt-2 size-2 shrink-0 rounded-full bg-rose-700" aria-hidden />
                    )}
                    <span className="min-w-0 text-ink group-hover:text-rose-700">
                      {!n.read_at && <span className="sr-only">New: </span>}
                      {n.kind === "new_match"
                        ? `${n.name} is a new Blurbule match${n.score ? `, ${n.score}%` : ""}`
                        : n.starts_at && n.minutes
                          ? bookingNoticeText(n.kind as BookingNotice, { starts_at: n.starts_at, minutes: n.minutes, status: n.status ?? undefined }, n.name ?? "", false, user.timezone, n.created_at).title
                          : (n.title ?? n.name ?? "A notification")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty text="All quiet for now. We’ll ping you when a new artist matches you." />
          )}
        </Card>

        <Card id="face" title="Your face profile" more={{ href: "/profile", label: profile ? "Edit face profile" : "Add your photo" }}>
          {face?.length ? (
            <>
              <p className="text-small text-ink-2">Your matches are made from:</p>
              <ul role="list" className="mt-3 flex flex-wrap gap-2">
                {face.map((f) => (
                  <li key={f} className="s-chip">
                    {f.charAt(0).toUpperCase() + f.slice(1)}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-ink">No face profile yet, so there’s nothing to match on. One selfie fixes that.</p>
          )}
        </Card>
      </EvenRows>

      {/* Their Tries (lib/tries.ts), once they've posted one: the latest four, and the way to all of them. */}
      {tries.length > 0 && (
        <section aria-labelledby="tries-h" className="card p-5 md:p-6">
          <h2 id="tries-h" className="display display-4 text-ink">
            Your Tries
          </h2>
          <p className="mt-1 text-small text-ink-2">How your looks turned out. Only members see them.</p>
          <MyTriesGrid tries={tries.slice(0, 4)} className="mt-4" />
          <Link href="/tries" className="link mt-4 inline-flex min-h-11 items-center text-small font-semibold">
            All your Tries
          </Link>
        </section>
      )}

      {/* Someone who only learns: teaching is a step away, with the same account. */}
      {!user.teaches && user.role !== "admin" && (
        <section
          aria-labelledby="teach-h"
          className="flex flex-col gap-4 rounded-[24px] bg-[linear-gradient(120deg,#ffe6da_0%,#fde1ea_100%)] p-5 sm:flex-row sm:items-center sm:justify-between md:p-7"
        >
          <div className="min-w-0">
            <h2 id="teach-h" className="display display-4 text-ink">
              Good with a brush?
            </h2>
            <p className="mt-1.5 max-w-[34rem] text-small text-ink-2">
              Use the account you have, no studio needed. Teach learners who share your features, and you’re paid
              for every tutorial they unlock and every live session.
            </p>
          </div>
          <Link href="/teach" className="btn btn-secondary shrink-0">
            Teach on Blurbule
          </Link>
        </section>
      )}
    </div>
  );
}

/** One part of the overview: a heading, a few items or an empty state, and the way to the full page. */
function Card({ id, title, more, children }: { id: string; title: string; more: { href: string; label: string }; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-h`} className="card flex flex-col p-5 md:p-6">
      <h2 id={`${id}-h`} className="display display-4 mb-4 text-ink">
        {title}
      </h2>
      <FadeBox>{children}</FadeBox>
      <Link href={more.href} className="link mt-4 inline-flex min-h-11 items-center self-start text-small font-semibold">
        {more.label}
      </Link>
    </section>
  );
}

function Empty({ text, href, label }: { text: string; href?: string; label?: string }) {
  return (
    <p className="text-ink-2">
      {text}
      {href && label && (
        <>
          {" "}
          <Link href={href} className="link font-semibold">
            {label}
          </Link>
        </>
      )}
    </p>
  );
}

/** A small photo: a look's finished face, or an artist's own (round). */
function Thumb({ id, round = false }: { id: string | null; round?: boolean }) {
  const url = mediaUrl(id);
  const shape = round ? "size-12 rounded-full" : "h-16 w-12 rounded-[12px]";
  // The soft tile is its own box, so a photo that can't be loaded (hidden by BrokenPhotos) still leaves the tile.
  return (
    <span aria-hidden className={`${shape} block shrink-0 overflow-hidden bg-blush-100`}>
      {url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} srcSet={photoSrcSet(url)} sizes="64px" alt="" className="size-full object-cover object-[50%_35%]" />
      )}
    </span>
  );
}

export default function PortalPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Overview />
    </Suspense>
  );
}
