import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { one, nowIso } from "@/lib/db";
import { applePaid, boughtInApp, costLines, formatDay, learnerPayment, paymentHref, paymentLine, paymentWhat } from "@/lib/learner-payments";
import { atNewPrices, formatUsd } from "@/lib/money";
import { getPayment, refundOwed } from "@/lib/payments";
import { reportDeadline } from "@/lib/problem-reports";
import { LearnerCheckSection } from "@/components/LearnerCheckSection";
import { BackLink, BeforeAfter, PageSkeleton, formatWhen } from "@/components/ui";
import { ProductRow } from "@/components/ProductList";
import { getSnapshot } from "@/lib/snapshots";
import { PrintButton } from "@/components/PrintButton";
import { LEARNER_EARLY_FEE_WORDS, lengthWords } from "@/lib/booking-rules";
import { provincialLabel, receiptTax, taxLabel } from "@/lib/sales-tax";
import { artistTaxNumberFor } from "@/lib/tax";
import { orderNumber } from "@/lib/order-number";

export const metadata = { title: "Receipt" };

/**
 * One payment's receipt: what it was for, what was paid (itemised: learner-payments.costLines), and any refund, or what their bank took back
 * when they disputed it. Or, for what they owed Blurbule after a bank dispute, what that was and the card fee added.
 */
async function Receipt({ params }: { params: PageProps<"/payments/[id]">["params"] }) {
  const { id } = await params;
  const user = await requireUser(undefined, `/payments/${id}`);
  const p = await learnerPayment(user.id, id);
  if (!p) notFound();
  const settle = p.kind === "settle";
  const href = paymentHref(p);
  const session = p.kind === "live" ? await one<{ status: string }>("SELECT status FROM bookings WHERE id = ?", p.ref_id) : undefined;
  // Neither of them joined (or the learner said they couldn't make it and the artist didn't join): what's kept is the card
  // fee and 7.5% of the price they saw (booking-rules.missedByBothRefund; their platform fee before 2026-12-24), not a
  // cancellation fee.
  const missed = session?.status === "no_show_both";
  // A learner who cancelled within 24 hours paid the late cancellation fee, as the session page and its email name it.
  const late = session?.status === "cancelled_by_user_late";
  // The look as it was when they paid, kept if its artist has changed it since (lib/snapshots.ts; the user, 2026-12-15,
  // after Etsy). A session's products come once it's over, as on its page (the user, 2026-12-17: "Learners see a live
  // session's products once it's over"); a tutorial's at once.
  const snap = await getSnapshot(p.snapshot_id);
  const productsShown = p.kind === "video" || ["completed", "no_show_user"].includes(session?.status ?? "");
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
  // The artist's number as it was at the sale, not as it is now (lib/tax.ts artistTaxNumberFor).
  const artistGst = tax?.artistTaxCents ? await artistTaxNumberFor(payment) : null;
  const back = tax
    ? (await one<{ c: number; a: number; pt: number }>(
        "SELECT COALESCE(SUM(tax_cents), 0) AS c, COALESCE(SUM(artist_tax_cents), 0) AS a, COALESCE(SUM(ptax_cents), 0) AS pt FROM refunds WHERE payment_id = ?",
        p.id,
      ))!
    : { c: 0, a: 0, pt: 0 };
  // Our tax that went back, GST/HST and the province's own (QST, PST or RST) apart.
  const ptaxBack = Number(back.pt);
  const taxBack = Number(back.c) - ptaxBack;
  // A registered artist's own GST/HST that went back with their share (option B).
  const artistTaxBack = Number(back.a);
  const taxName = payment.tax_province ? taxLabel(payment.tax_province) : "GST/HST";
  const ours = [
    taxBack > 0 ? `${formatUsd(taxBack)} of ${artistTaxBack > 0 ? "our " : ""}${taxName}` : null,
    ptaxBack > 0 && tax?.provincial ? `${formatUsd(ptaxBack)} of ${tax.provincial.label}` : null,
  ].filter(Boolean);
  // A refund our team made by hand, which keeps nothing on purpose; else a session's refund that kept a fee (a
  // cancellation, or the fees kept when nobody joined): it gave back all the tax the learner paid, and the fee has our
  // tax in it at the same rates (payments.keptFeeTax; the user, 2026-12-20), so this receipt is the credit note for the
  // one and says what's in the other.
  const byTeam = !!(await one("SELECT 1 FROM refunds WHERE payment_id = ? AND admin_id IS NOT NULL", p.id));
  const feeKept = p.kind === "live" && !byTeam && p.refunded_cents > 0 && p.refunded_cents < p.total_cents;
  const keptGst = feeKept ? payment.tax_cents - payment.ptax_cents - taxBack : 0;
  const keptPtax = feeKept ? payment.ptax_cents - ptaxBack : 0;
  const ownTaxName = `${payment.tax_artist_cents > 0 ? "our " : ""}${taxName}`;
  const provincial = payment.tax_province ? provincialLabel(payment.tax_province, payment.ptax_name) : "provincial sales tax";
  const paidTax = [
    payment.tax_artist_cents > 0 ? `${formatUsd(payment.tax_artist_cents)} of ${p.artist}’s ${taxName}` : null,
    payment.tax_cents - payment.ptax_cents > 0 ? `${formatUsd(payment.tax_cents - payment.ptax_cents)} of ${ownTaxName}` : null,
    payment.ptax_cents > 0 ? `${formatUsd(payment.ptax_cents)} of ${provincial}` : null,
  ].filter(Boolean);
  const keptTax = [
    keptGst > 0 ? `${formatUsd(keptGst)} of ${ownTaxName}` : null,
    keptPtax > 0 ? `${formatUsd(keptPtax)} of ${provincial}` : null,
  ].filter(Boolean);

  return (
    <div className="container-page max-w-[40rem] pt-8 md:pt-12">
      <BackLink href="/payments">Payments</BackLink>
      <h1 className="display display-2 text-ink">Receipt</h1>
      <p className="mt-2 text-ink-2">{paymentLine(p, user.timezone)}</p>

      <div className="card mt-8 p-6 md:p-8">
        <p className="display display-4 text-ink [overflow-wrap:anywhere]">{paymentWhat(p)}</p>
        {settle && (
          <p className="mt-1 text-small text-ink-2">
            After a bank dispute that wasn’t the artist’s fault or ours. It’s settled, so you can unlock tutorials and book sessions again.
          </p>
        )}
        {p.kind === "live" && p.session_starts && (
          <p className="mt-1 text-small text-ink-2">
            {formatWhen(p.session_starts, user.timezone)}
            {p.session_minutes ? `, ${lengthWords(p.session_minutes)}` : ""}
          </p>
        )}
        {snap ? (
          <div className="mt-5 flex flex-wrap items-start gap-x-5 gap-y-3">
            <div className="w-36 shrink-0">
              <BeforeAfter before={snap.photo_before} after={snap.photo_front} name={p.artist} size="sm" sizes="144px" />
            </div>
            <div className="min-w-0 flex-1 basis-[12rem] text-small text-ink-2">
              <p>
                {p.kind === "video"
                  ? "The look as it was when you bought it."
                  : `The look as it was when you booked it. It’s the one ${p.artist} teaches you, even if they change it later.`}
              </p>
            </div>
          </div>
        ) : null}
        {/* Itemised as checkout and the Payments drop-down itemise it (learner-payments.costLines; the user, 2026-12-19: "yes",
            receipts itemised rather than the all-in price): the price, the platform and processing fees, a subtotal, the taxes. */}
        <dl className="receipt mt-6">
          {costLines(p).map((l) => (
            <div key={l.label} className={l.total ? "receipt-total" : undefined}>
              <dt>{l.label}</dt>
              <dd>{l.text ?? formatUsd(l.cents)}</dd>
            </div>
          ))}
        </dl>
        {p.bank_taken_cents > 0 ? (
          <p className="notice notice-info mt-5">
            Your bank took {formatUsd(p.bank_taken_cents)} of this payment back when you disputed it.
          </p>
        ) : p.bank_disputing ? (
          <p className="notice notice-info mt-5" role="status">
            You’ve disputed this payment with your bank. This receipt shows what they decide.
          </p>
        ) : null}
        {p.refunded_cents > 0 && boughtInApp(p) && (
          <p className="notice notice-success mt-5">
            Refunded by Apple: {applePaid(p)}
            {p.refunded_at ? `, on ${formatDay(p.refunded_at, user.timezone)}.` : "."} Apple gives it back the way you paid, and the tutorial is no longer in your library.
          </p>
        )}
        {p.refunded_cents > 0 && !boughtInApp(p) && (
          <p className="notice notice-success mt-5">
            {p.refunded_cents >= p.total_cents
              ? `Refunded in full: ${formatUsd(p.refunded_cents)}`
              : byTeam
                ? `Refunded: ${formatUsd(p.refunded_cents)}`
                : missed
                  ? `Refunded: ${formatUsd(p.refunded_cents)}, what you paid less the ${formatUsd(p.total_cents - p.refunded_cents)} card processing fee and ${atNewPrices(p.user_fee_cents, p.price_cents) ? LEARNER_EARLY_FEE_WORDS : "platform fee"}${keptTax.length > 0 ? ", with the tax on them" : ""}`
                  : `Refunded: ${formatUsd(p.refunded_cents)}, what you paid less the ${formatUsd(p.total_cents - p.refunded_cents)} ${late ? "late " : ""}cancellation fee`}
            {p.refunded_at ? `, on ${formatDay(p.refunded_at, user.timezone)}.` : "."} It goes back to the card you paid with, and can
            take 5 to 10 working days to show.
            {feeKept && paidTax.length > 0
              ? ` This receipt is also your credit note for all the tax you paid: ${paidTax.join(" and ")}.${keptTax.length > 0 ? ` The ${missed ? "fees" : "fee"} kept ${missed ? "have" : "has"} ${keptTax.join(" and ")} in ${missed ? "them" : "it"}.` : ""}`
              : artistTaxBack > 0 || ours.length > 0
                ? ` It includes ${[artistTaxBack > 0 ? `${formatUsd(artistTaxBack)} of ${p.artist}’s ${taxName}` : null, ...ours]
                    .filter(Boolean)
                    .join(" and ")}: this receipt is also your credit note for ${artistTaxBack > 0 && ours.length > 0 || ours.length > 1 ? "them" : "it"}.`
                : null}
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
            {tax.artistTaxCents > 0
              ? `${p.artist} sells the ${p.kind === "video" ? "tutorial" : "session"} and charges their own GST/HST${artistGst ? `, registration number ${artistGst}` : ""}. Our fees are charged by ${tax.seller}, to ${user.name}.`
              : `Sold by ${tax.seller}, to ${user.name}.`}
          </p>
        ) : null}
        {/* Every receipt says how and when it was paid (the user, 2026-12-15: the payment terms a receipt of $500 or more needs). */}
        <p className={tax ? "mt-2 text-small text-ink-2" : "mt-6 text-small text-ink-2"}>
          Order number <span className="font-semibold text-ink">{orderNumber(p.id)}</span>.{" "}
          {boughtInApp(p)
            ? `Paid through Apple in the Blurbule app on ${formatDay(p.paid_at ?? p.created_at, user.timezone)}. Apple sends the receipt for it, with any applicable taxes.`
            : `Paid in full by card on ${formatDay(p.paid_at ?? p.created_at, user.timezone)}.`}
          {p.provider === "test" ? " In test mode: no real money moved." : null}
        </p>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        {href && (
          <Link href={href} className="btn btn-secondary">
            {p.kind === "video" ? "Open the tutorial" : "Open the session"}
          </Link>
        )}
        <PrintButton />
      </div>
      {!settle && <LearnerCheckSection payment={payment} userId={user.id} timezone={user.timezone} where="receipt" upcoming={upcoming} />}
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
