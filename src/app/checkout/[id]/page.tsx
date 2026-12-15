import Link from "next/link";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { getPayment, needsTaxPlace, stillPayable, PAYMENT_PROVIDER, STRIPE_PUBLISHABLE_KEY } from "@/lib/payments";
import { chargesGstHst, receiptTax } from "@/lib/sales-tax";
import { CA_PROVINCES } from "@/lib/tax-text";
import { countryName, LIVING_COUNTRIES } from "@/lib/countries";
import { TaxPlaceForm } from "@/components/TaxPlaceForm";
import { formatUsd } from "@/lib/money";
import { CONFIRM_HOURS, PAYMENT_HOLD_MINUTES, lengthWords } from "@/lib/booking-rules";
import { Countdown } from "@/components/Countdown";
import { TestCheckoutForm } from "@/components/TestCheckoutForm";
import { CheckoutMethods } from "@/components/CheckoutMethods";
import { CheckoutNewsletter } from "@/components/CheckoutNewsletter";
import { PageSkeleton, Receipt, formatWhen } from "@/components/ui";
import { bookAgainHref, expireLapsedHold } from "@/lib/bookings";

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
  // Paid and since refunded: the receipt says what came back.
  if (p.status === "refunded" && !settle) redirect(`/payments/${p.id}`);

  const expert = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", p.expert_id))!;
  // The look by its name as it was when they chose it (lib/snapshots.ts): what they're paying for.
  const item = settle
    ? "What you owe Blurbule"
    : p.kind === "video"
      ? (await one<{ title: string }>(
          "SELECT COALESCE(s.title, l.title) AS title FROM looks l LEFT JOIN look_snapshots s ON s.id = ? WHERE l.id = ?",
          p.snapshot_id,
          p.ref_id,
        ))?.title ?? "Tutorial"
      : await (async () => {
          // Booked for a look since 2026-12-12: "Soft glam, 45 minutes on Monday…".
          const b = await one<{ starts_at: string; minutes: number; title: string | null }>(
            `SELECT b.starts_at, b.minutes, COALESCE(s.title, l.title) AS title FROM bookings b
               LEFT JOIN looks l ON l.id = b.look_id LEFT JOIN look_snapshots s ON s.id = b.snapshot_id WHERE b.id = ?`,
            p.ref_id,
          );
          if (!b) return "Live session";
          return b.title ? `${b.title}, ${lengthWords(b.minutes)} on ${formatWhen(b.starts_at, user.timezone)}` : `Live session, ${lengthWords(b.minutes)}, on ${formatWhen(b.starts_at, user.timezone)}`;
        })();

  const what = settle ? "Settling up" : p.kind === "video" ? "Tutorial" : "Live session";
  // A live session is reserved (held on the card), and charged once the artist confirms (payments.authorizePayment).
  const hold = p.kind === "live";
  // The time is kept for PAYMENT_HOLD_MINUTES from when it was chosen (first come, first served).
  const heldAt = hold && !settle ? (await one<{ created_at: string }>("SELECT created_at FROM bookings WHERE id = ?", p.ref_id))?.created_at : undefined;
  const heldUntil = heldAt ? new Date(Date.parse(heldAt) + PAYMENT_HOLD_MINUTES * 60_000).toISOString() : null;
  const test = PAYMENT_PROVIDER === "test";
  // A time kept longer than PAYMENT_HOLD_MINUTES is let go now, so it can't be paid for after it lapsed (2026-12-15).
  const lapsed = !!heldAt && (await expireLapsedHold(p.ref_id));
  const payable = !lapsed && (await stillPayable(p));
  // The newsletter box (the user, 2026-12-15): when buying a tutorial or a session, for anyone not already getting it.
  const offerNewsletter =
    !settle && payable && !(await one("SELECT 1 FROM newsletter_subscribers WHERE lower(email) = lower(?) AND status = 'subscribed'", user.email));
  // At the bottom of the card form (the user, 2026-12-15): CheckoutMethods and the test form each place it.
  const newsletterBox = offerNewsletter ? <CheckoutNewsletter paymentId={p.id} initial={!!p.newsletter} /> : null;
  if (!test && !STRIPE_PUBLISHABLE_KEY) console.error("[checkout] STRIPE_PUBLISHABLE_KEY isn't set, so Stripe's card form can't open.");
  // GST/HST (lib/sales-tax.ts): while Blurbule charges it, the learner says where they live before the card form opens,
  // once (it's kept on their account), and can change it here.
  const askPlace = payable && needsTaxPlace(p);
  const taxed = chargesGstHst() && !settle;
  const tax = receiptTax(p);
  const saved = taxed ? await one<{ tax_country: string | null; tax_postal_code: string | null; tax_province: string | null }>(
    "SELECT tax_country, tax_postal_code, tax_province FROM users WHERE id = ?",
    user.id,
  ) : undefined;
  const placeForm = (label?: string) => (
    <TaxPlaceForm
      paymentId={p.id}
      countries={LIVING_COUNTRIES}
      territories={[["NT", CA_PROVINCES.NT], ["NU", CA_PROVINCES.NU]]}
      initial={{ country: saved?.tax_country ?? null, postalCode: saved?.tax_postal_code ?? null, province: saved?.tax_province ?? null }}
      submitLabel={label}
    />
  );
  const placeWords =
    p.buyer_country === "CA" && saved?.tax_country === "CA" && saved.tax_province
      ? `${CA_PROVINCES[saved.tax_province] ?? saved.tax_province}, Canada${saved.tax_postal_code ? ` (${saved.tax_postal_code})` : ""}`
      : countryName(p.buyer_country);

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
              ...(p.total_cents - p.tax_cents > p.price_cents
                ? [[settle ? "Card processing fee" : "Service and processing fees", formatUsd(p.total_cents - p.tax_cents - p.price_cents)] as [string, string]]
                : []),
              ...(tax && tax.taxCents > 0 ? [[tax.label, formatUsd(tax.taxCents)] as [string, string]] : []),
              [hold ? `Total, charged once ${expert.name} confirms` : "Total", formatUsd(p.total_cents)],
            ]}
          />
        </div>
        {settle && (
          <p className="mt-4 text-small text-ink-2">
            {learnerSettle
              ? "Your bank disputed a payment made on your account, and we found it wasn’t the artist’s fault or ours. This covers the bank’s dispute fee, and anything your bank took back. Stripe’s card fee is added so the full amount reaches Blurbule. Once it’s paid, you can buy tutorials and book sessions again."
              : "It’s what you owe Blurbule: a fee for a session you cancelled or didn’t join, or the cost of a refund or dispute that was your fault. Stripe’s card fee is added so the full amount reaches Blurbule. Once it’s paid, it’s settled, and nothing more comes off your payouts for it."}
          </p>
        )}
        {tax && tax.artistTaxCents > 0 ? (
          <p className="mt-4 text-small text-ink-2">
            {expert.name}’s price includes their own GST/HST, {formatUsd(tax.artistTaxCents)}.
          </p>
        ) : null}
        {askPlace ? (
          <p className="mt-4 text-small text-ink-2">GST/HST is added for people who live in Canada, once you’ve said where you live.</p>
        ) : null}
        {hold && (
          <p className="mt-4 text-small text-ink-2">
            {expert.name} has {CONFIRM_HOURS} hours to confirm, and you aren’t charged until then. If they can’t make it, nothing
            is charged and you can choose another time.
          </p>
        )}
      </section>
      {askPlace ? (
        <section className="mt-10 border-t border-line pt-8" aria-labelledby="place-h">
          <h2 id="place-h" className="text-title font-semibold text-ink">
            Where do you live?
          </h2>
          <p className="mb-5 mt-2 text-small text-ink-2">
            We ask for sales tax: people living in Canada pay GST/HST on their order. We keep it on your account for next time.
          </p>
          {placeForm()}
        </section>
      ) : null}
      <section className="mt-10 border-t border-line pt-8" aria-labelledby="pay-h">
        <h2 id="pay-h" className="mb-5 text-title font-semibold text-ink">
          {hold ? "Reserve your time slot" : "Pay by card"}
        </h2>
        {taxed && payable && !askPlace && p.buyer_country ? (
          <details className="group mb-5 text-small text-ink-2">
            <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1 marker:text-ink-3">
              <span>
                For sales tax, you live in {placeWords}. <span className="font-semibold text-ink underline underline-offset-4">Change</span>
              </span>
            </summary>
            <div className="mt-3">{placeForm("Save")}</div>
          </details>
        ) : null}
        {askPlace ? (
          <p className="text-small text-ink-2">Say where you live above, and the card form opens here.</p>
        ) : payable ? (
          <CheckoutMethods paymentId={p.id} stripeKey={STRIPE_PUBLISHABLE_KEY} extra={newsletterBox}>
            {test ? (
              <TestCheckoutForm paymentId={p.id} totalLabel={formatUsd(p.total_cents)} hold={hold} extra={newsletterBox} />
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
              href={learnerSettle ? "/payments" : settle ? "/account#delete" : p.kind === "video" ? `/looks/${p.ref_id}` : await bookAgainHref(p.ref_id, p.expert_id)}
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
