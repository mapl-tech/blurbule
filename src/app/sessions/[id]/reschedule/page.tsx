import Link from "next/link";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { getBooking, cancelPreview, canReschedule, moveCutoff, openSlots, BOOKING_WINDOW_DAYS } from "@/lib/bookings";
import { learnerFeeWords } from "@/lib/booking-rules";
import { getPayment } from "@/lib/payments";
import { SlotPicker } from "@/components/SlotPicker";
import { ZoneFirst } from "@/components/ZoneFirst";
import { Countdown } from "@/components/Countdown";
import { CancelSessionForm } from "@/components/CancelSessionForm";
import { BackLink, PageSkeleton, formatWhen } from "@/components/ui";

export const metadata = { title: "Change the time" };

/**
 * The learner can't make it (the user, 2026-12-12): they pick one of the artist's free times over the next
 * BOOKING_WINDOW_DAYS and it moves at once, for good. None suits them: they keep the booked time or cancel for the fee.
 */
async function Reschedule({ params }: { params: PageProps<"/sessions/[id]/reschedule">["params"] }) {
  const { id } = await params;
  const user = await requireUser(["learner"], `/sessions/${id}/reschedule`);
  const b = await getBooking(id);
  if (!b || b.user_id !== user.id) notFound();
  if (!canReschedule(b)) redirect(`/sessions/${id}`);
  const artist = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id))!;
  // Same length as booked; the artist's other open times (this booking's own time is taken by it), less the times the
  // learner has another session.
  const slots = (await openSlots(b.expert_id, b.minutes, user.id, b.id)).filter((s) => s.startsAt !== b.starts_at);
  const payment = b.payment_id ? await getPayment(b.payment_id) : undefined;
  const when = (iso: string) => formatWhen(iso, user.timezone);

  return (
    <div className="container-page max-w-[860px] pt-6 pb-10 md:pt-10">
      <BackLink href={`/sessions/${id}`}>Your session</BackLink>
      <h1 className="display display-2 text-ink">Change the time</h1>
      <p className="lede mt-4 max-w-[40rem]">
        Now {when(b.starts_at)}. Pick one of {artist.name}’s free times over the next {BOOKING_WINDOW_DAYS} days and your session
        moves there straight away. You can move it once, until {when(moveCutoff(b))}.
      </p>
      <Countdown until={moveCutoff(b)} label="Time left to move or cancel it" className="mt-4" />
      <div className="mt-10">
        {slots.length > 0 ? (
          <ZoneFirst current={user.timezone} confirmedBefore={!!user.timezone_set_at} before="before you choose a new time">
            <SlotPicker slots={slots} expertName={artist.name} minutes={b.minutes} timezone={user.timezone} rescheduleBookingId={b.id} />
          </ZoneFirst>
        ) : (
          <p className="notice notice-info max-w-[40rem]">
            {artist.name} has no other free times in the next {BOOKING_WINDOW_DAYS} days.
          </p>
        )}
      </div>
      <section aria-labelledby="none-h" className="mt-12 border-t border-line pt-8">
        <h2 id="none-h" className="text-title font-semibold text-ink">
          {slots.length > 0 ? "None of these work?" : "What you can do"}
        </h2>
        <p className="mt-2 mb-5 max-w-[36rem] text-small text-ink-2">
          Keep your session at {when(b.starts_at)}, or cancel it and get back what you paid, less {learnerFeeWords(payment).early}, the card
          processing fee and any applicable taxes on them.
        </p>
        <div className="flex flex-wrap items-start gap-3">
          <Link href={`/sessions/${id}`} className="btn btn-secondary">
            Keep my booked time
          </Link>
          <CancelSessionForm
            bookingId={b.id}
            consequence={cancelPreview(b, "user", payment).message}
            refundCents={cancelPreview(b, "user", payment).refundCents}
            offer="early"
          />
        </div>
      </section>
    </div>
  );
}

export default function ReschedulePage(props: PageProps<"/sessions/[id]/reschedule">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Reschedule params={props.params} />
    </Suspense>
  );
}
