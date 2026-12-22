import Link from "next/link";
import { BADGE_SQL } from "@/lib/badge";
import { Suspense, type ReactNode } from "react";
import { firstName } from "@/lib/names";
import { requireArtist } from "@/lib/artist-gate";
import { all, nowIso, one } from "@/lib/db";
import { expertBalance, usableCard } from "@/lib/payments";
import { payoutAccount } from "@/lib/payout-account";
import { taxReady } from "@/lib/tax";
import { bookingLabel, canJoin, openSlots, settleBookings, type Booking } from "@/lib/bookings";
import { bookingNoticeText, lookNoticeText, type BookingNotice, type LookNotice } from "@/lib/notifications";
import { hasArtistProfile } from "@/lib/studio";
import { formatUsd } from "@/lib/money";
import { mediaUrl, photoSrcSet } from "@/lib/media";
import { ARTIST_PORTAL, noticeSideSql } from "@/lib/portal";
import { CheckCircle } from "@/components/icons";
import { PageSkeleton, formatWhen } from "@/components/ui";
import { LIVE_LOOK, type ReviewStatus } from "@/lib/queries";
import { CARD_WORKS, TAX_GIVEN } from "@/lib/card-sql";
import { PaymentNote } from "@/components/PaymentNote";
import { CheckNudge } from "@/components/CheckNudge";
import { checkOffer } from "@/lib/look-checks";

export const metadata = { title: ARTIST_PORTAL };

type StudioLook = {
  id: string;
  title: string;
  status: "draft" | "published";
  review_status: ReviewStatus;
  after: string | null;
  price_cents: number;
  sales: number;
  sell_tutorial: number;
  sell_live: number;
  /** The Verified badge (lib/badge.ts). */
  badge: number;
};
type Upcoming = Booking & { name: string; look_title: string | null };
type Money = { id: string; type: "earning" | "reversal" | "payout" | "charge"; amount_cents: number; memo: string; available_at: string; created_at: string };
/** `title` and `path`: a notice with its own words (a video ready, our team's check or action on a look). */
type News = { id: string; created_at: string; read_at: string | null; title: string | null; path: string | null } & (
  | { kind: BookingNotice; booking_id: string; starts_at: string; minutes: number; status: string; name: string; look_id: null; look_title: null; review_note: null }
  | { kind: LookNotice | "look_video" | "moderation"; booking_id: null; starts_at: null; minutes: null; status: null; name: null; look_id: string; look_title: string; review_note: string | null }
);

/** What the overview says about a published look: how it's taught, its tutorial sales, and its Verified badge. */
function lookLine(l: StudioLook) {
  if (l.status !== "published") return "Draft: learners can’t see it yet";
  const parts = [
    l.sell_tutorial ? `${l.sales} sold at ${formatUsd(l.price_cents)}` : null,
    l.sell_live ? "taught live" : null,
    l.badge ? "Verified" : null,
    l.review_status === "changes" ? "needs a change" : null,
  ].filter(Boolean) as string[];
  const line = parts.join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/**
 * The artist portal's overview: the set-up still to do, the money at a glance, then what's coming up, their looks, the
 * money coming in, their free times, what's new and their profile. Each card shows a little and links to the rest.
 */
async function Studio() {
  const user = await requireArtist("/studio");
  await settleBookings();
  const now = nowIso();
  // card_ok: an expired or removed card pauses new bookings until a new one is saved (the user, 2026-12-15).
  // hidden_missed: hidden after missing a session (bookings.hideArtist), not by our team after a report or a suspension.
  // tax_ok: learners can't find them or book them until their tax information is in (the user, 2026-12-15).
  const p = (await one<{ live_enabled: number; hidden_at: string | null; hidden_missed: number; card_ok: number; tax_ok: number }>(
    `SELECT live_enabled, hidden_at, hidden_booking_id IS NOT NULL AS hidden_missed, ${CARD_WORKS("e")} AS card_ok,
            ${TAX_GIVEN("e")} AS tax_ok
       FROM expert_profiles e WHERE user_id = ?`,
    user.id,
  ))!;
  // Looks taught live, each at its own length and price (the user, 2026-12-12); the shortest decides the open times shown.
  const liveLooks = (await one<{ n: number; shortest: number | null }>(
    `SELECT COUNT(*) AS n, MIN(l.live_minutes) AS shortest FROM looks l WHERE l.expert_id = ? AND ${LIVE_LOOK}`,
    user.id,
  ))!;
  const face = await one<{ ok: number }>("SELECT 1 AS ok FROM face_profiles WHERE user_id = ? AND side = 'artist'", user.id);
  // Looks they deleted after learners bought them (lib/look-spots.ts) still count in their sales, not in their looks.
  const everyLook = await all<StudioLook & { deleted_at: string | null }>(
    `SELECT l.id, l.title, l.status, l.review_status, l.photo_front AS after, l.price_cents, l.sell_tutorial, l.sell_live, l.deleted_at,
            ${BADGE_SQL} AS badge, (SELECT COUNT(*) FROM purchases pu WHERE pu.look_id = l.id) AS sales
       FROM looks l WHERE l.expert_id = ?
      ORDER BY l.status = 'published' DESC, l.review_status = 'changes' DESC, COALESCE(l.published_at, l.created_at) DESC`,
    user.id,
  );
  const looks = everyLook.filter((l) => !l.deleted_at);
  const published = looks.filter((l) => l.status === "published").length;
  const verifiedCount = looks.filter((l) => l.status === "published" && l.badge).length;
  const toChange = looks.filter((l) => l.status === "published" && l.review_status === "changes").length;
  // A published tutorial our team could check now: offered under their looks (components/CheckNudge.tsx).
  const toCheck = await checkOffer(user.id);
  const sales = everyLook.reduce((n, l) => n + l.sales, 0);
  const balance = await expertBalance(user.id);
  const upcoming = await all<Upcoming>(
    `SELECT b.*, u.display_name AS name,
            COALESCE((SELECT s.title FROM look_snapshots s WHERE s.id = b.snapshot_id), (SELECT l.title FROM looks l WHERE l.id = b.look_id)) AS look_title
       FROM bookings b JOIN users u ON u.id = b.user_id
      WHERE b.expert_id = ? AND b.status IN ('confirmed','requested') AND b.ends_at > ? ORDER BY b.starts_at LIMIT 3`,
    user.id,
    now,
  );
  const money = await all<Money>(
    "SELECT id, type, amount_cents, memo, available_at, created_at FROM ledger WHERE expert_id = ? ORDER BY created_at DESC LIMIT 3",
    user.id,
  );
  const news = await all<News>(
    // The artist side's notices only: someone who also learns has theirs in the learner portal.
    `SELECT n.id, n.kind, n.created_at, n.read_at, n.title, n.path, n.booking_id, b.starts_at, b.minutes, b.status, u.display_name AS name,
            n.look_id, lk.title AS look_title, lk.review_note
       FROM notifications n
       LEFT JOIN bookings b ON b.id = n.booking_id
       LEFT JOIN users u ON u.id = b.user_id
       LEFT JOIN looks lk ON lk.id = n.look_id
      WHERE n.user_id = ? AND ${noticeSideSql("artist")} AND (u.id IS NOT NULL OR lk.id IS NOT NULL)
      ORDER BY n.created_at DESC LIMIT 3`,
    user.id,
  );
  const open = p.live_enabled && liveLooks.shortest ? (await openSlots(user.id, liveLooks.shortest)).length : 0;

  // Publishing also needs their face profile and artist profile (lib/studio.ts publishProblems): while one is missing,
  // the last step says so and leads there.
  const first = !face
    ? { hint: "First, make your face profile.", href: "/studio/onboarding" }
    : !(await hasArtistProfile(user.id))
      ? { hint: "First, write your artist profile.", href: "/studio/profile" }
      : null;
  // Four steps, in this order (the user, 2026-12-17: "add a card on file, add tax information, add where we pay you, then
  // publish your first look"; teaching live is no longer one).
  const checklist: { done: boolean; label: string; href: string; hint?: string }[] = [
    // Needed to publish (the user, 2026-12-12: "artists must save a card").
    { done: !!await usableCard(user.id), label: "Add a card on file", href: "/studio/payouts?tab=card" },
    // Learners can't find their looks until it's in (the user, 2026-12-15: "tutorials stop selling").
    { done: await taxReady(user.id), label: "Add your tax information", href: "/studio/payouts?tab=tax" },
    { done: !!await payoutAccount(user.id), label: "Add where we pay you", href: "/studio/payouts?tab=account" },
    published > 0 || !first
      ? { done: published > 0, label: "Publish your first look", href: "/studio/looks" }
      : { done: false, label: "Publish your first look", href: first.href, hint: first.hint },
  ];
  const doneCount = checklist.filter((c) => c.done).length;
  // Shown until every step is done.
  const setUp = checklist.every((c) => c.done);
  const stats: [string, string, string][] = [
    [formatUsd(balance.waiting), "Waiting to be sent", "/studio/earnings"],
    // What they owe, while they owe something (charged to their card, or off their future earnings); else what's been sent.
    balance.owed > 0 ? [formatUsd(balance.owed), "You owe", "/studio/payouts?tab=card#owed"] : [formatUsd(balance.sent), "Sent to you", "/studio/earnings"],
    [String(published), `Published look${published === 1 ? "" : "s"}`, "/studio/looks"],
    [String(sales), `Tutorial${sales === 1 ? "" : "s"} sold`, "/studio/looks"],
  ];

  return (
    <div className="container-page flex flex-col gap-8 pt-8 pb-4 md:gap-10 md:pt-12">
      {/* No photo by the greeting (the user, 2026-12-11): the face photo stays private, as in the Learner portal. */}
      <header>
        <p className="s-label s-label-peach lg:hidden">{ARTIST_PORTAL}</p>
        <h1 className="display display-2 mt-4 text-ink [overflow-wrap:anywhere] lg:mt-0">Hey, {firstName(user.name)}</h1>
        <p className="mt-3 max-w-[36rem] text-body text-ink-2 md:text-[18px]">Your looks, sessions and earnings, all in one place.</p>
      </header>
      {/* The set-up list below asks for a missing card, tax information and account itself: the note only says what else
          needs them, like an expired card (components/PaymentNote.tsx). */}
      <PaymentNote skip={setUp ? [] : ["no-card", "no-tax", "no-account"]} />

      {/* Hidden from learners after missing a session (bookings.hideArtist), or by our team after a report or a suspension,
          until our team shows them again. */}
      {p.hidden_at ? (
        <p className="notice notice-warn" role="status">
          {p.hidden_missed
            ? "Learners can’t see or book you right now, because you didn’t join a session. Your other booked sessions still go ahead. Our team will be in touch, or "
            : "Our team has hidden your profile, so learners can’t see or book you right now. Your booked sessions still go ahead, and our team will be in touch. Questions? "}
          {/* The topic it's about is chosen on the form already (lib/contact.ts). */}
          <Link href={`/contact?topic=${p.hidden_missed ? "live" : "artist"}&from=/studio`} className="link font-semibold">
            {p.hidden_missed ? "tell us what happened" : "Contact us"}
          </Link>
          {p.hidden_missed ? "." : null}
        </p>
      ) : null}

      {!setUp && (
        <section className="card p-6 md:p-8" aria-labelledby="setup-h">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2 id="setup-h" className="display display-4 text-ink">
              Get ready for your first learner
            </h2>
            <span className="text-small font-semibold text-rose-700 tabular-nums">
              {doneCount} of {checklist.length} done
            </span>
          </div>
          <div className="mb-5 h-2 overflow-hidden rounded-full bg-blush-100" aria-hidden>
            <div className="h-full rounded-full bg-rose-700" style={{ width: `${(doneCount / checklist.length) * 100}%` }} />
          </div>
          <ol role="list" className="flex flex-col gap-1">
            {checklist.map((c) => (
              <li key={c.label}>
                <Link href={c.href} className="flex min-h-12 items-center gap-3 rounded-[14px] px-2 hover:bg-blush-100">
                  {c.done ? (
                    <CheckCircle className="size-6 text-sage" />
                  ) : (
                    <span aria-hidden className="size-6 shrink-0 rounded-full border-2 border-line-strong" />
                  )}
                  <span className="min-w-0">
                    <span className={c.done ? "text-ink-2 line-through decoration-ink-3/50" : "font-medium text-ink"}>{c.label}</span>
                    {c.hint && <span className="block text-small text-ink-2">{c.hint}</span>}
                  </span>
                  <span className="sr-only">{c.done ? "(done)" : "(to do)"}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Four figures as a ledger line: big numerals, plain labels, hairlines between, no boxes. */}
      <section aria-label="At a glance">
        <ul role="list" className="grid grid-cols-2 border-y border-line xl:grid-cols-4">
          {stats.map(([value, label, href], i) => (
            <li
              key={label}
              className={`border-line ${i % 2 === 1 ? "border-l" : ""} ${i >= 2 ? "border-t xl:border-t-0" : ""} ${i === 2 ? "xl:border-l" : ""}`}
            >
              <Link href={href} className="group flex h-full flex-col gap-1 px-1 py-6 sm:px-6">
                <span className="display text-[32px] leading-none tabular-nums text-ink md:text-[38px]">{value}</span>
                <span className="text-small text-ink-2 group-hover:text-rose-700">{label}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* Cards in a row as tall as each other, as they were (the user, 2026-12-19: "reverting this to the previous style,
          boxes same height"). */}
      <div className="grid gap-5 xl:grid-cols-2">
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
                      <span className="block text-small font-semibold text-rose-700">{bookingLabel(b, "artist")}</span>
                    )}
                  </Link>
                  {canJoin(b, "artist") && (
                    <Link href={`/sessions/${b.id}/room`} className="btn btn-primary btn-sm">
                      Join now
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          ) : p.live_enabled ? (
            <Empty
              text={
                // While hidden, with no usable card or with no look taught live, nobody can book them: the banner above and
                // the Availability card say why. Any learner can book an open time, not only close matches (experts/[id]/book).
                p.hidden_at || !p.card_ok || !p.tax_ok || !liveLooks.n ? "Nothing booked yet." : "Nothing booked yet. Learners can book any of your open times."
              }
              href="/studio/live"
              label="Check my availability"
            />
          ) : (
            <Empty
              text="You’re not taking live sessions yet. Turn them on and learners can book a masterclass for one."
              href="/studio/live"
              label="Turn on live sessions"
            />
          )}
        </Card>

        <Card id="looks" title="Your looks" more={{ href: "/studio/looks", label: "All looks" }}>
          {toChange > 0 && (
            <p className="notice notice-warn mb-4">
              {toChange === 1 ? "One of your looks needs" : `${toChange} of your looks need`} a change. Our team left a note on{" "}
              {toChange === 1 ? "it" : "each"}.
            </p>
          )}
          {looks.length ? (
            <ul role="list" className="flex flex-col gap-3">
              {looks.slice(0, 3).map((l) => (
                <li key={l.id}>
                  <Link href={`/studio/looks/${l.id}`} className="group flex items-center gap-4">
                    <Thumb id={l.after} />
                    <span className="min-w-0">
                      <span title={l.title} className="line-clamp-2 font-semibold text-ink [overflow-wrap:anywhere] group-hover:text-rose-700">{l.title}</span>
                      <span className="block text-small text-ink-2">
                        {lookLine(l)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty
              text="No looks yet. Start with your signature look, the one people always ask you about."
              href="/studio/looks"
              label="Create your first look"
            />
          )}
          {toCheck && <CheckNudge offer={toCheck} />}
        </Card>

        <Card id="money" title="Money in" more={{ href: "/studio/earnings", label: "Your earnings" }}>
          {money.length ? (
            <ul role="list" className="divide-y divide-line">
              {money.map((m) => (
                <li key={m.id} className="flex items-start justify-between gap-4 py-3 first:pt-0">
                  <span className="min-w-0 text-ink">
                    {m.memo}
                    {m.available_at > now && <span className="chip ml-2">Held</span>}
                    <span className="block text-small text-ink-2">
                      {formatWhen(m.created_at, user.timezone, { hour: undefined, minute: undefined, timeZoneName: undefined })}
                    </span>
                  </span>
                  {/* A payout is their money arriving in their bank (its memo says where), so it isn't shown as a loss. */}
                  <span className={`shrink-0 font-semibold tabular-nums ${m.amount_cents < 0 && m.type !== "payout" ? "text-danger" : "text-ink"}`}>
                    {formatUsd(m.type === "payout" ? Math.abs(m.amount_cents) : m.amount_cents)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty text="No money in yet. It shows up here the moment a learner unlocks one of your tutorials, or you confirm a session they’ve booked." />
          )}
        </Card>

        <Card id="hours" title="Availability" more={{ href: "/studio/live", label: "Your availability" }}>
          <p className="text-ink">
            {p.live_enabled && liveLooks.n > 0
              ? `${liveLooks.n} look${liveLooks.n === 1 ? "" : "s"} taught live. ${
                  p.hidden_at
                    ? p.hidden_missed
                      ? "Learners can’t book you until our team has looked into the session you missed."
                      : "Learners can’t book you while our team has your profile hidden."
                    : !p.card_ok
                      ? "New bookings are paused until you save a new card on your Payouts page."
                      : !p.tax_ok
                        ? "Learners can’t find you or book you until you fill in your tax information on your Payouts page."
                      : open === 0
                      ? "No open times right now, so nobody can book you."
                      : `${open} open time${open === 1 ? "" : "s"} learners can book.`
                }`
              : p.live_enabled
                ? "Live sessions are on, but no look is taught live yet. Open a look and tick Live session to set its length and price."
                : "Live sessions are off. Learners can still unlock your tutorials."}
          </p>
        </Card>

        <Card id="news" title="What’s new" more={{ href: "/notifications", label: "All notifications" }}>
          {news.length ? (
            <ul role="list" className="divide-y divide-line">
              {news.map((n) => (
                <li key={n.id} className="py-3 first:pt-0">
                  <Link href={n.path ?? (n.look_id ? `/studio/looks/${n.look_id}` : `/sessions/${n.booking_id}`)} className="group flex items-start gap-3">
                    {!n.read_at && <span className="mt-2 size-2 shrink-0 rounded-full bg-rose-700" aria-hidden />}
                    <span className="min-w-0 text-ink group-hover:text-rose-700">
                      {!n.read_at && <span className="sr-only">New: </span>}
                      {/* A notice with its own words keeps them: a video ready, or our team's check of a look. */}
                      {n.title
                        ? n.title
                        : n.look_id !== null
                        ? lookNoticeText(n.kind === "look_verified" ? "look_verified" : "look_changes", n.look_title, n.review_note).title
                        : bookingNoticeText(n.kind, { starts_at: n.starts_at, minutes: n.minutes, status: n.status }, n.name, true, user.timezone, n.created_at).title}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty text="All quiet for now. We’ll ping you when a learner books a session, and when there’s news about one of your looks." />
          )}
        </Card>

        <Card id="profile" title="Artist profile" more={{ href: "/studio/profile", label: "Edit artist profile" }}>
          <p className="text-ink">
            {published === 0
              ? "Learners see your story, your styles and your looks here once you publish your first look."
              : verifiedCount === 0
                ? "Learners see your story, your styles and your looks. A tutorial that earns the Verified badge moves to the top of your page."
                : `Learners see your story, your styles and your looks, with your ${verifiedCount === 1 ? "Verified tutorial" : `${verifiedCount} Verified tutorials`} first.`}{" "}
            {published > 0 && (
              <Link href={`/experts/${user.id}`} className="link font-semibold">
                See your page
              </Link>
            )}
          </p>
        </Card>
      </div>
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
      <div className="flex-1">{children}</div>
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

/** A look's finished face, small. */
function Thumb({ id }: { id: string | null }) {
  const url = mediaUrl(id);
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} srcSet={photoSrcSet(url)} sizes="64px" alt="" className="h-16 w-12 shrink-0 rounded-[12px] bg-blush-100 object-cover object-[50%_35%]" />
  ) : (
    <span aria-hidden className="h-16 w-12 shrink-0 rounded-[12px] bg-blush-100" />
  );
}

export default function StudioPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Studio />
    </Suspense>
  );
}
