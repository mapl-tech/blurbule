import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { getBooking, settleBookings, awaitingFreeTimes, freeTimeChoices, freeTimesDeadline, BOOKING_WINDOW_DAYS, MOVE_ANSWER_HOURS } from "@/lib/bookings";
import { FreeTimesForm, NotFreeForm, type FreeDay } from "@/components/CancelSessionForm";
import { ZoneFirst } from "@/components/ZoneFirst";
import { Countdown } from "@/components/Countdown";
import { BackLink, PageSkeleton, formatWhen } from "@/components/ui";

export const metadata = { title: "Send your free times" };

/**
 * The artist can't make it (the user, 2026-12-12): the learner ticks the times they're free over the next
 * BOOKING_WINDOW_DAYS, and the artist picks one. Not free at all: the session stays as booked.
 */
async function FreeTimes({ params }: { params: PageProps<"/sessions/[id]/free-times">["params"] }) {
  const { id } = await params;
  const user = await requireUser(["learner"], `/sessions/${id}/free-times`);
  // Settled first, so a deadline that has passed has already let the booked time stand.
  await settleBookings();
  const b = await getBooking(id);
  if (!b || b.user_id !== user.id) notFound();
  const deadline = freeTimesDeadline(b);
  if (!awaitingFreeTimes(b) || !deadline) redirect(`/sessions/${id}`);
  const artist = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id))!;
  const when = (iso: string) => formatWhen(iso, user.timezone);
  const dayLabel = (iso: string) => formatWhen(iso, user.timezone, { hour: undefined, minute: undefined, timeZoneName: undefined, weekday: "long" });
  const timeLabel = (iso: string) => formatWhen(iso, user.timezone, { weekday: undefined, month: undefined, day: undefined, timeZoneName: undefined });
  const days: FreeDay[] = freeTimeChoices(b, user.timezone).map((d) => ({
    date: d.date,
    label: dayLabel(d.times[0]),
    times: d.times.map((iso) => ({ iso, label: timeLabel(iso) })),
  }));

  return (
    <div className="container-page max-w-[760px] pt-6 pb-10 md:pt-10">
      <BackLink href={`/sessions/${id}`}>Your session</BackLink>
      <h1 className="display display-2 text-ink">When are you free?</h1>
      <p className="lede mt-4 max-w-[40rem]">
        {artist.name} can’t make {when(b.starts_at)}. Tick every time you could do over the next {BOOKING_WINDOW_DAYS} days, by{" "}
        {when(deadline)}. {artist.name} then has up to {MOVE_ANSWER_HOURS} hours to pick one, and that becomes your new time.
      </p>
      <Countdown until={deadline} label="Time left to send your free times" className="mt-4" />
      <div className="mt-10">
        <ZoneFirst current={user.timezone} confirmedBefore={!!user.timezone_set_at} before="before you say when you’re free">
          {days.length > 0 ? (
            <FreeTimesForm bookingId={b.id} days={days} artist={artist.name} timezone={user.timezone} />
          ) : (
            <p className="notice notice-info">There are no times left to offer in the next {BOOKING_WINDOW_DAYS} days.</p>
          )}
        </ZoneFirst>
      </div>
      <section aria-labelledby="not-free-h" className="mt-12 border-t border-line pt-8">
        <h2 id="not-free-h" className="text-title font-semibold text-ink">
          Not free at any of these times?
        </h2>
        <p className="mt-2 mb-5 max-w-[36rem] text-small text-ink-2">
          Say so, and your session stays at {when(b.starts_at)}. {artist.name} then keeps it or cancels it, and if they cancel, you
          get everything back.
        </p>
        <NotFreeForm bookingId={b.id} consequence={`Your session stays at ${when(b.starts_at)}, and ${artist.name} is told.`} />
      </section>
    </div>
  );
}

export default function FreeTimesPage(props: PageProps<"/sessions/[id]/free-times">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <FreeTimes params={props.params} />
    </Suspense>
  );
}
