import Link from "next/link";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all, one } from "@/lib/db";
import { getExpertCard, LIVE_LOOK } from "@/lib/queries";
import { liveLook, openSlots, settleBookings } from "@/lib/bookings";
import { formatUsd, splitFees } from "@/lib/money";
import { chargesGstHst } from "@/lib/sales-tax";
import { CANCEL_PERCENT, CONFIRM_HOURS, CUTOFF_HOURS, JOIN_GRACE_MINUTES, lengthWords } from "@/lib/booking-rules";
import { SlotPicker } from "@/components/SlotPicker";
import { ZoneFirst } from "@/components/ZoneFirst";
import { ResendLinkForm } from "@/components/AccountForms";
import { CheckCircle, ChevronRight } from "@/components/icons";
import { BackLink, BeforeAfter, EmptyState, PageSkeleton, formatAllIn } from "@/components/ui";

export const metadata = { title: "Book a live session" };

/**
 * Nothing to book here right now, said plainly with somewhere to go instead (2026-12-15), rather than a missing page: a
 * "Choose another time" or "Book again" link can outlive the look or the artist's live sessions.
 */
function NothingToBook({ back, title, body, action }: { back: { href: string; label: string }; title: string; body: string; action: { href: string; label: string } }) {
  return (
    <div className="container-page max-w-[760px] pt-6 pb-10 md:pt-10">
      <BackLink href={back.href}>{back.label}</BackLink>
      <EmptyState title={title} body={body} action={action} heading />
    </div>
  );
}

/**
 * A live session is booked for one look, at that look's own length and price (the user, 2026-12-12). Opened with
 * ?look=, it's that look's booking page. Opened without one (an older link), it lists the looks taught live to choose
 * from, or goes straight to the only one.
 */
async function Book({ params, searchParams }: { params: PageProps<"/experts/[id]/book">["params"]; searchParams: PageProps<"/experts/[id]/book">["searchParams"] }) {
  const { id } = await params;
  const sp = await searchParams;
  const lookParam = typeof sp.look === "string" ? sp.look : "";
  const user = await requireUser(["learner"], `/experts/${id}/book${lookParam ? `?look=${lookParam}` : ""}`);
  const expert = await getExpertCard(id, { includeHidden: true });
  // Nobody books a session with themselves.
  if (!expert || id === user.id) notFound();
  const first = expert.name;
  // Hidden from learners (bookings.hideArtist, a report, a suspension): nobody can book them, or see their page.
  if (expert.hidden_at) {
    return (
      <NothingToBook
        back={{ href: "/sessions", label: "Sessions" }}
        title="This artist isn’t taking live sessions right now"
        body="You can’t book them at the moment. Your matches show other artists to learn from, live or by video."
        action={{ href: "/matches", label: "See my matches" }}
      />
    );
  }
  const notLive = (
    <NothingToBook
      back={{ href: `/experts/${id}`, label: first }}
      title={`${first} isn’t taking live sessions right now`}
      body={`You can’t book a session with ${first} at the moment. Your matches show other artists to learn from.`}
      action={{ href: `/experts/${id}`, label: `See ${first}’s page` }}
    />
  );
  if (!expert.live_enabled) return notLive;

  if (!lookParam) {
    const looks = await all<{ id: string; title: string; photo_before: string | null; photo_front: string | null; live_minutes: number; live_price_cents: number }>(
      `SELECT l.id, l.title, l.photo_before, l.photo_front, l.live_minutes, l.live_price_cents FROM looks l
        WHERE l.expert_id = ? AND ${LIVE_LOOK} AND l.removed_at IS NULL AND l.held_at IS NULL AND l.hidden_at IS NULL
        ORDER BY l.live_price_cents, l.published_at DESC`,
      id,
    );
    if (looks.length === 1) redirect(`/experts/${id}/book?look=${looks[0].id}`);
    if (!looks.length) return notLive;
    return (
      <div className="container-page pt-6 pb-10 md:pt-10">
        <BackLink href={`/experts/${id}`}>{first}</BackLink>
        <h1 className="display display-2 text-ink">Which look would you like to learn live?</h1>
        <p className="lede mt-4 max-w-[40rem]">Each look has its own length and price. It’s done on {first}’s own face while you watch and ask questions.</p>
        <ul role="list" className="mt-10 grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
          {looks.map((l) => (
            <li key={l.id}>
              <Link href={`/experts/${id}/book?look=${l.id}`} className="look-link h-full">
                <BeforeAfter before={l.photo_before} after={l.photo_front} name={first} size="sm" />
                <div className="mt-4 flex flex-1 flex-col gap-1">
                  <h2 className="look-title display text-[23px] leading-tight text-ink">{l.title}</h2>
                  <p className="text-small text-ink-2">Live session, {lengthWords(l.live_minutes)}</p>
                  <div className="mt-auto flex items-center justify-between gap-4 pt-4">
                    <span className="text-title font-semibold text-ink tabular-nums">{formatAllIn(l.live_price_cents)}</span>
                    <span className="btn btn-primary btn-sm">
                      Choose a time
                      <ChevronRight className="-mr-1 size-4" />
                    </span>
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const look = await liveLook(lookParam);
  if (!look) {
    // A look that's off sale, no longer taught live or deleted: the artist's other looks taught live instead.
    const was = await one<{ title: string; expert_id: string }>("SELECT title, expert_id FROM looks WHERE id = ?", lookParam);
    if (was && was.expert_id !== id) notFound();
    return (
      <NothingToBook
        back={{ href: `/experts/${id}`, label: first }}
        title={`${was ? `“${was.title}”` : "This look"} can’t be booked live right now`}
        body={`${first} may teach other looks live: choose one to see their free times.`}
        action={{ href: `/experts/${id}/book`, label: `See what ${first} teaches live` }}
      />
    );
  }
  if (look.expert_id !== id) notFound();
  await settleBookings();
  // Times the learner has another session (as a learner, or as an artist if they teach too) aren't offered.
  const slots = await openSlots(id, look.live_minutes, user.id);
  const total = formatUsd(splitFees(look.live_price_cents).totalCents);

  return (
    <div className="container-page grid gap-10 pt-6 pb-10 md:pt-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-16">
      <div className="min-w-0">
        <BackLink href={`/looks/${look.id}`}>{look.title}</BackLink>
        <h1 className="display display-2 text-ink">Learn {look.title} live with {first}</h1>
        <p className="lede mt-4 max-w-[40rem]">
          {lengthWords(look.live_minutes)}, one to one on video inside Blurbule, for {total}. Watch this look done on {first}’s own
          face, from bare skin to finished, and ask questions as it happens.
        </p>
        {!user.email_verified_at && (
          <div className="mt-8 flex max-w-[40rem] flex-col items-start gap-4">
            <p className="notice notice-info w-full">
              Confirm your email before you book. Open the link we sent to <span className="break-all font-semibold">{user.email}</span>, then
              choose your time.
            </p>
            <ResendLinkForm />
          </div>
        )}
        <div className="mt-10">
          <ZoneFirst current={user.timezone} confirmedBefore={!!user.timezone_set_at} before={`before you choose a time with ${first}`}>
            <SlotPicker
              lookId={look.id}
              slots={slots}
              expertName={first}
              minutes={look.live_minutes}
              timezone={user.timezone}
              policy={{ percent: CANCEL_PERCENT, cutoffHours: CUTOFF_HOURS, graceMinutes: JOIN_GRACE_MINUTES }}
            />
          </ZoneFirst>
        </div>
      </div>
      <aside className="card self-start p-6 md:p-7 lg:sticky lg:top-24" aria-labelledby="price-h">
        {/* The all-in price only: what the learner pays, with nothing added later. */}
        <h2 id="price-h" className="text-body font-semibold text-ink">
          {look.title}, live for {lengthWords(look.live_minutes)}
        </h2>
        <p className="display mt-3 text-[40px] leading-none text-ink tabular-nums">{total}</p>
        {chargesGstHst() && <p className="mt-2 text-small text-ink-2">Plus GST/HST if you live in Canada</p>}
        {/* How a booking works, in four lines. The cancellation and refund rules are in the box ticked before paying
            (SlotPicker), so they aren't repeated here (the user, 2026-12-12: "these should not be redundant"). */}
        <ul role="list" className="mt-6 flex flex-col gap-3 border-t border-line pt-5 text-small text-ink">
          <li className="flex gap-3">
            <CheckCircle className="mt-0.5 size-5 text-rose-700" />
            Charged only once {first} confirms, within {CONFIRM_HOURS} hours
          </li>
          <li className="flex gap-3">
            <CheckCircle className="mt-0.5 size-5 text-rose-700" />
            The full product list, with shades and where to buy, once your session is confirmed
          </li>
          <li className="flex gap-3">
            <CheckCircle className="mt-0.5 size-5 text-rose-700" />
            Can’t make it? Switch to another time {first} has free, up to {CUTOFF_HOURS} hours before
          </li>
          <li className="flex gap-3">
            <CheckCircle className="mt-0.5 size-5 text-rose-700" />
            The replay stays in your library
          </li>
        </ul>
      </aside>
    </div>
  );
}

export default function BookPage(props: PageProps<"/experts/[id]/book">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Book params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
