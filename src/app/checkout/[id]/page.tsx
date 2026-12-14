import Link from "next/link";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { getPayment, stillPayable, PAYMENT_PROVIDER, STRIPE_PUBLISHABLE_KEY } from "@/lib/payments";
import { formatUsd } from "@/lib/money";
import { CONFIRM_HOURS, PAYMENT_HOLD_MINUTES } from "@/lib/booking-rules";
import { Countdown } from "@/components/Countdown";
import { TestCheckoutForm } from "@/components/TestCheckoutForm";
import { CheckoutMethods } from "@/components/CheckoutMethods";
import { PageSkeleton, Receipt, formatWhen } from "@/components/ui";
import { bookAgainHref } from "@/lib/bookings";

export const metadata = { title: "Checkout" };

async function Checkout({ params }: { params: PageProps<"/checkout/[id]">["params"] }) {
  const { id } = await params;
  const user = await requireUser(undefined, `/checkout/${id}`);
  const p = await getPayment(id);
  if (!p || p.user_id !== user.id) notFound();
  // Someone paying what they owe Blurbule (payments.createSettlement), by card, Stripe's fee added: an artist, or a
  // learner after a bank dispute our team found wasn't valid.
  const settle = p.kind === "settle";
  const learnerSettle = settle && p.settle_side === "learner";
  if (p.status === "paid" || p.status === "authorized") {
    redirect(learnerSettle ? "/payments?settled=1" : settle ? "/account?settled=1#delete" : p.kind === "video" ? `/looks/${p.ref_id}` : `/sessions/${p.ref_id}`);
  }

  const expert = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", p.expert_id))!;
  const item = settle
    ? "What you owe Blurbule"
    : p.kind === "video"
      ? (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title ?? "Tutorial"
      : await (async () => {
          // Booked for a look since 2026-12-12: "Soft glam, 45 minutes on Monday…".
          const b = await one<{ starts_at: string; minutes: number; title: string | null }>(
            "SELECT b.starts_at, b.minutes, l.title FROM bookings b LEFT JOIN looks l ON l.id = b.look_id WHERE b.id = ?",
            p.ref_id,
          );
          if (!b) return "Live session";
          return b.title ? `${b.title}, ${b.minutes} minutes on ${formatWhen(b.starts_at, user.timezone)}` : `${b.minutes}-minute live session on ${formatWhen(b.starts_at, user.timezone)}`;
        })();

  const what = settle ? "Settling up" : p.kind === "video" ? "Tutorial" : "Live session";
  // A live session is reserved (held on the card), and charged once the artist confirms (payments.authorizePayment).
  const hold = p.kind === "live";
  // The time is kept for PAYMENT_HOLD_MINUTES from when it was chosen (first come, first served).
  const heldAt = hold && !settle ? (await one<{ created_at: string }>("SELECT created_at FROM bookings WHERE id = ?", p.ref_id))?.created_at : undefined;
  const heldUntil = heldAt ? new Date(Date.parse(heldAt) + PAYMENT_HOLD_MINUTES * 60_000).toISOString() : null;
  const test = PAYMENT_PROVIDER === "test";
  if (!test && !STRIPE_PUBLISHABLE_KEY) console.error("[checkout] STRIPE_PUBLISHABLE_KEY isn't set, so Stripe's card form can't open.");

  return (
    <div className="container-page max-w-[600px] pt-8 md:pt-14">
      {test && (
        <p className="notice notice-warn" role="note">
          <strong>Test mode.</strong> No real money moves, and only the test cards below work.
        </p>
      )}
      <h1 className="display display-2 mt-8 text-ink">Checkout</h1>
      <section className="mt-8" aria-labelledby="order-h">
        <p className="text-small text-ink-2">{learnerSettle ? "After a bank dispute" : settle ? "What you owe as an artist" : `${what} with ${expert.name}`}</p>
        <h2 id="order-h" className="display display-4 mt-1 text-ink">
          {item}
        </h2>
        {heldUntil && (
          <p className="mt-3 flex flex-wrap items-center gap-2 text-small text-ink-2">
            <Countdown until={heldUntil} label="Time left to pay before the time is released" />
            We’re keeping this time for you while you pay.
          </p>
        )}
        <div className="mt-6">
          <Receipt
            label="What you pay"
            // Itemised here only (the user, 2026-12-11: "Price, fees, total"); every other page shows the all-in price.
            rows={[
              [settle ? "What you owe" : what, formatUsd(p.price_cents)],
              ...(p.total_cents > p.price_cents
                ? [[settle ? "Card processing fee" : "Service and processing fees", formatUsd(p.total_cents - p.price_cents)] as [string, string]]
                : []),
              [hold ? `Total, charged once ${expert.name} confirms` : "Total", formatUsd(p.total_cents)],
            ]}
          />
        </div>
        {settle && (
          <p className="mt-4 text-small text-ink-2">
            {learnerSettle
              ? "It’s what your bank took back when you disputed a payment, which our team found wasn’t valid, with the bank’s dispute fee. Stripe’s card fee is added so the full amount reaches Blurbule. Once it’s paid, you can buy tutorials and book sessions again."
              : "It’s what you owe Blurbule: a cancellation fee, or the cost of a refund or dispute that was your fault. Stripe’s card fee is added so the full amount reaches Blurbule. Once it’s paid, it’s settled, and nothing more comes off your payouts for it."}
          </p>
        )}
        {settle && (
          <p className="mt-4 text-small text-ink-2">
            It’s what you owe for a session you cancelled or missed. Stripe’s card fee is added so the
            full amount reaches Blurbule. Once it’s paid, you can delete your artist profile.
          </p>
        )}
        {hold && (
          <p className="mt-4 text-small text-ink-2">
            {expert.name} has {CONFIRM_HOURS} hours to confirm, and you aren’t charged until then. If they can’t make it, nothing
            is charged and you can choose another time.
          </p>
        )}
      </section>
      <section className="mt-10 border-t border-line pt-8" aria-labelledby="pay-h">
        <h2 id="pay-h" className="mb-5 text-title font-semibold text-ink">
          {hold ? "Reserve your time slot" : "Pay by card"}
        </h2>
        {await stillPayable(p) ? (
          <CheckoutMethods paymentId={p.id} stripeKey={STRIPE_PUBLISHABLE_KEY}>
            {test ? (
              <TestCheckoutForm paymentId={p.id} totalLabel={formatUsd(p.total_cents)} hold={hold} />
            ) : (
              <p className="notice notice-error" role="alert">
                Card payments aren’t available right now. Try again in a few minutes.
              </p>
            )}
          </CheckoutMethods>
        ) : (
          <p className="notice notice-error">
            This checkout has {p.status === "failed" ? "failed" : "expired"}, so nothing was charged.{" "}
            <Link
              className="font-semibold underline underline-offset-4"
              href={learnerSettle ? "/payments" : settle ? "/studio/payouts" : p.kind === "video" ? `/looks/${p.ref_id}` : await bookAgainHref(p.ref_id, p.expert_id)}
            >
              Start again
            </Link>
          </p>
        )}
      </section>
    </div>
  );
}

export default function CheckoutPage(props: PageProps<"/checkout/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Checkout params={props.params} />
    </Suspense>
  );
}
