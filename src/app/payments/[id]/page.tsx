import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { one, nowIso } from "@/lib/db";
import { formatDay, learnerPayment, paymentHref, paymentState, paymentWhat } from "@/lib/learner-payments";
import { formatUsd } from "@/lib/money";
import { getPayment, refundOwed } from "@/lib/payments";
import { reportDeadline } from "@/lib/problem-reports";
import { LearnerCheckSection } from "@/components/LearnerCheckSection";
import { BackLink, BeforeAfter, PageSkeleton, formatWhen } from "@/components/ui";
import { ProductRow } from "@/components/ProductList";
import { getSnapshot } from "@/lib/snapshots";
import { PrintButton } from "@/components/PrintButton";
import { lengthWords } from "@/lib/booking-rules";
import { receiptTax, taxLabel } from "@/lib/sales-tax";

export const metadata = { title: "Receipt" };

/** One payment's receipt: what it was for, what was paid (the all-in price), and any refund. */
async function Receipt({ params }: { params: PageProps<"/payments/[id]">["params"] }) {
  const { id } = await params;
  const user = await requireUser(undefined, `/payments/${id}`);
  const p = await learnerPayment(user.id, id);
  if (!p) notFound();
  const state = paymentState(p);
  const session = p.kind === "live" ? await one<{ status: string }>("SELECT status FROM bookings WHERE id = ?", p.ref_id) : undefined;
  // Neither of them joined (or the learner said they couldn't make it and the artist didn't join): what's kept is our
  // card and service fees, not a cancellation fee.
  const missed = session?.status === "no_show_both";
  // The look as it was when they paid, kept if its artist has changed it since (lib/snapshots.ts; the user, 2026-12-15,
  // after Etsy). A session's products come once the artist has confirmed it, as on its page; a tutorial's at once.
  const snap = await getSnapshot(p.snapshot_id);
  const productsShown = p.kind === "video" || ["confirmed", "completed", "no_show_user"].includes(session?.status ?? "");
  // A refund Stripe hasn't taken yet (payments.refundPayment): it's tried again until it does, and shown as refunded then.
  const owed = await refundOwed(p.id);
  // The learner's checklist, and reporting a problem (components/LearnerCheckSection.tsx): within 72 hours of buying a
  // tutorial or of the session.
  const payment = (await getPayment(p.id))!;
  const until = await reportDeadline(payment);
  const upcoming =
    p.kind === "live" && !until && (payment.status === "paid" || payment.status === "authorized") && !!p.session_starts && p.session_starts > nowIso();
  // GST/HST, when any was charged (lib/sales-tax.ts), with who sold it; and what of it went back with a refund (a credit note).
  const tax = receiptTax(payment);
  const artistGst = tax?.artistTaxCents
    ? (await one<{ gst_number: string | null }>("SELECT gst_number FROM tax_profiles WHERE expert_id = ?", payment.expert_id))?.gst_number
    : null;
  const taxBack = tax ? Number((await one<{ c: number }>("SELECT COALESCE(SUM(tax_cents), 0) AS c FROM refunds WHERE payment_id = ?", p.id))!.c) : 0;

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
            {p.session_minutes ? `, ${lengthWords(p.session_minutes)}` : ""}
          </p>
        )}
        {snap ? (
          <div className="mt-5 flex flex-wrap items-start gap-x-5 gap-y-3">
            <div className="w-44 shrink-0">
              <BeforeAfter before={snap.photo_before} after={snap.photo_front} name={p.artist} size="sm" />
            </div>
            <div className="min-w-0 flex-1 basis-[12rem] text-small text-ink-2">
              {p.kind === "live" ? <p className="font-semibold text-ink">{snap.title}</p> : null}
              <p className={p.kind === "live" ? "mt-1" : undefined}>
                {p.kind === "video"
                  ? "The look as it was when you bought it."
                  : `The look as it was when you booked it. It’s the one ${p.artist} teaches you, even if they change it later.`}
              </p>
            </div>
          </div>
        ) : null}
        <dl className="receipt mt-6">
          <div>
            <dt>{p.kind === "video" ? "Tutorial" : "Session"}</dt>
            <dd>{formatUsd(tax ? tax.beforeTaxCents : p.total_cents)}</dd>
          </div>
          {tax && tax.taxCents > 0 ? (
            <div>
              <dt>{tax.label}</dt>
              <dd>{formatUsd(tax.taxCents)}</dd>
            </div>
          ) : null}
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
                : missed
                  ? `Refunded: ${formatUsd(p.refunded_cents)}, what you paid less the ${formatUsd(p.total_cents - p.refunded_cents)} card processing fee and service fee`
                  : `Refunded: ${formatUsd(p.refunded_cents)}, what you paid less the ${formatUsd(p.total_cents - p.refunded_cents)} cancellation fee`}
            {p.refunded_at ? `, on ${formatDay(p.refunded_at, user.timezone)}.` : "."} It goes back to the card you paid with, and can
            take 5 to 10 working days to show.
            {taxBack > 0 ? ` It includes ${formatUsd(taxBack)} of ${payment.tax_province ? taxLabel(payment.tax_province) : "GST/HST"}: this receipt is also your credit note for it.` : null}
          </p>
        )}
        {owed && (
          <p className="notice notice-info mt-5" role="status">
            A refund of {formatUsd(owed.amount_cents ?? p.total_cents - p.refunded_cents)} is on its way to the card you paid with. It shows
            here once it has gone through.
          </p>
        )}
        {snap && productsShown && snap.products.length > 0 ? (
          <details className="group mt-6 border-t border-line pt-4">
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-ink marker:text-ink-3">
              Products in the look ({snap.products.length})
            </summary>
            <ul role="list" className="mt-1 divide-y divide-line">
              {snap.products.map((pr) => (
                <ProductRow key={pr.id} p={pr} />
              ))}
            </ul>
          </details>
        ) : null}
        {tax ? (
          <p className="mt-6 text-small text-ink-2">
            Sold by {tax.seller}, to {user.name}.
            {tax.artistTaxCents > 0
              ? ` ${p.artist}’s price includes their own GST/HST, ${formatUsd(tax.artistTaxCents)}${artistGst ? ` (registration number ${artistGst})` : ""}.`
              : null}
          </p>
        ) : null}
        <p className={tax ? "mt-2 text-small text-ink-2" : "mt-6 text-small text-ink-2"}>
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
