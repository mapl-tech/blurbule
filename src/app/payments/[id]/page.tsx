import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { one, nowIso } from "@/lib/db";
import { formatDay, learnerPayment, paymentHref, paymentState, paymentWhat } from "@/lib/learner-payments";
import { formatUsd } from "@/lib/money";
import { getPayment } from "@/lib/payments";
import { reportDeadline } from "@/lib/problem-reports";
import { LearnerCheckSection } from "@/components/LearnerCheckSection";
import { BackLink, PageSkeleton, formatWhen } from "@/components/ui";
import { PrintButton } from "@/components/PrintButton";

export const metadata = { title: "Receipt" };

/** One payment's receipt: what it was for, what was paid (the all-in price), and any refund. */
async function Receipt({ params }: { params: PageProps<"/payments/[id]">["params"] }) {
  const { id } = await params;
  const user = await requireUser(undefined, `/payments/${id}`);
  const p = await learnerPayment(user.id, id);
  if (!p) notFound();
  const state = paymentState(p);
  // The learner's checklist, and reporting a problem (components/LearnerCheckSection.tsx): within 72 hours of buying a
  // tutorial or of the session.
  const payment = (await getPayment(p.id))!;
  const until = await reportDeadline(payment);
  const upcoming =
    p.kind === "live" && !until && (payment.status === "paid" || payment.status === "authorized") && !!p.session_starts && p.session_starts > nowIso();

  return (
    <div className="container-page max-w-[40rem] pt-8 md:pt-12">
      <BackLink href="/payments">Payments</BackLink>
      <h1 className="display display-3 text-ink">Receipt</h1>
      <p className="mt-2 text-ink-2">
        {p.kind === "video" ? "Tutorial" : "Live session"} with {p.artist}, paid{" "}
        {formatDay(p.paid_at ?? p.created_at, user.timezone)}
      </p>

      <div className="card mt-8 p-6 md:p-8">
        <p className="display display-4 text-ink">{paymentWhat(p)}</p>
        {p.kind === "live" && p.session_starts && (
          <p className="mt-1 text-small text-ink-2">
            {formatWhen(p.session_starts, user.timezone)}
            {p.session_minutes ? `, ${p.session_minutes} minutes` : ""}
          </p>
        )}
        <dl className="receipt mt-6">
          <div>
            <dt>{p.kind === "video" ? "Tutorial" : "Session"}</dt>
            <dd>{formatUsd(p.total_cents)}</dd>
          </div>
          <div className="receipt-total">
            <dt>You paid</dt>
            <dd>{formatUsd(p.total_cents)}</dd>
          </div>
        </dl>
        {state.refunded && (
          <p className="notice notice-success mt-5">
            {state.label === "Refunded"
              ? `Refunded in full: ${formatUsd(p.refunded_cents)}`
              : await one("SELECT 1 FROM refunds WHERE payment_id = ? AND admin_id IS NOT NULL", p.id)
                ? `Refunded: ${formatUsd(p.refunded_cents)}`
                : `Refunded: ${formatUsd(p.refunded_cents)}, what you paid less the ${formatUsd(p.total_cents - p.refunded_cents)} cancellation fee`}
            {p.refunded_at ? `, on ${formatDay(p.refunded_at, user.timezone)}.` : "."} It goes back to the card you paid with, and can
            take 5 to 10 working days to show.
          </p>
        )}
        <p className="mt-6 text-small text-ink-2">
          Receipt number <span className="font-semibold text-ink [overflow-wrap:anywhere]">{p.id}</span>
          {p.provider === "test" ? ". Paid in test mode: no real money moved." : p.provider === "paypal" ? ". Paid with PayPal." : "."}
        </p>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Link href={paymentHref(p)} className="btn btn-secondary">
          {p.kind === "video" ? "Open the tutorial" : "Open the session"}
        </Link>
        <PrintButton />
      </div>
      <LearnerCheckSection payment={payment} userId={user.id} timezone={user.timezone} where="receipt" upcoming={upcoming} />
    </div>
  );
}

export default function ReceiptPage(props: PageProps<"/payments/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Receipt params={props.params} />
    </Suspense>
  );
}
