import Link from "next/link";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { getPayment, needsTaxPlace, stillPayable, PAYMENT_PROVIDER, STRIPE_PUBLISHABLE_KEY } from "@/lib/payments";
import { chargesGstHst, chargesProvincialTax, receiptTax } from "@/lib/sales-tax";
import { CA_PROVINCES } from "@/lib/tax-text";
import { countryName, LIVING_COUNTRIES } from "@/lib/countries";
import { TaxPlaceForm } from "@/components/TaxPlaceForm";
import { formatUsd, itemised } from "@/lib/money";
import { CONFIRM_HOURS, PAYMENT_HOLD_MINUTES, lengthWords } from "@/lib/booking-rules";
import { Countdown } from "@/components/Countdown";
import { TestCheckoutForm } from "@/components/TestCheckoutForm";
import { learnerCards, MAX_SAVED_CARDS, savedCardName } from "@/lib/learner-cards";
import { CheckoutMethods } from "@/components/CheckoutMethods";
import { CheckoutNewsletter } from "@/components/CheckoutNewsletter";
import { BeforeAfter, InlineEmail, PageSkeleton, Receipt, formatWhen } from "@/components/ui";
import { LookKindChip } from "@/components/LookKindChip";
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
  // What the look covers, full or partial, as it was when it was chosen (the user, 2026-12-20: "it should be clear to
  // learners when they are tryint to purchase a full look vs partial look"). None for a session booked without a look.
  const cover = settle
    ? undefined
    : p.kind === "video"
      ? await one<{ kind: string | null }>("SELECT COALESCE(s.kind, l.kind) AS kind FROM looks l LEFT JOIN look_snapshots s ON s.id = ? WHERE l.id = ?", p.snapshot_id, p.ref_id)
      : await one<{ kind: string | null }>(
          "SELECT COALESCE(s.kind, l.kind) AS kind FROM bookings b JOIN looks l ON l.id = b.look_id LEFT JOIN look_snapshots s ON s.id = b.snapshot_id WHERE b.id = ?",
          p.ref_id,
        );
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
  // The cards they saved, offered first when buying or booking (lib/learner-cards.ts); never for what someone owes.
  // Stripe's form lists them itself, so only the test form needs them. An expired one isn't offered: the Payments page
  // shows it as expired, to remove.
  const buying = p.kind === "video" || p.kind === "live";
  const testCards = test && buying && payable ? await learnerCards(user.id) : [];
  // GST/HST (lib/sales-tax.ts): while Blurbule charges it, the learner says where they live before the card form opens,
  // once (it's kept on their account), and can change it here.
  const askPlace = payable && needsTaxPlace(p);
  const taxed = (chargesGstHst() || chargesProvincialTax()) && !settle;
  const tax = receiptTax(p);
  const saved = taxed ? await one<{ tax_country: string | null; tax_province: string | null }>(
    "SELECT tax_country, tax_province FROM users WHERE id = ?",
    user.id,
  ) : undefined;
  const placeForm = (label?: string) => (
    <TaxPlaceForm
      paymentId={p.id}
      countries={LIVING_COUNTRIES}
      provinces={Object.entries(CA_PROVINCES).sort((x, y) => x[1].localeCompare(y[1]))}
      initial={{ country: saved?.tax_country ?? null, province: saved?.tax_province ?? null }}
      submitLabel={label}
    />
  );
  const placeWords =
    p.buyer_country === "CA" && saved?.tax_country === "CA" && saved.tax_province
      ? `${CA_PROVINCES[saved.tax_province] ?? saved.tax_province}, Canada`
      : countryName(p.buyer_country);

  // The look's photos as they were when it was chosen (lib/snapshots.ts), for the order summary (the owner's notes,
  // 2026-12-16: "include the before/after picture of the look here too").
  const photos = settle
    ? undefined
    : p.kind === "video"
      ? await one<{ before: string | null; after: string | null }>(
          `SELECT COALESCE(s.photo_before, l.photo_before) AS before, COALESCE(s.photo_front, l.photo_front) AS after
             FROM looks l LEFT JOIN look_snapshots s ON s.id = ? WHERE l.id = ?`,
          p.snapshot_id,
          p.ref_id,
        )
      : await one<{ before: string | null; after: string | null }>(
          `SELECT COALESCE(s.photo_before, l.photo_before) AS before, COALESCE(s.photo_front, l.photo_front) AS after
             FROM bookings b LEFT JOIN looks l ON l.id = b.look_id LEFT JOIN look_snapshots s ON s.id = b.snapshot_id WHERE b.id = ?`,
          p.ref_id,
        );
  // The price, then the fees, a subtotal, the taxes and the total (the owner's notes, 2026-12-16: "subtotal, then taxes,
  // then total"). Taxes wait for the billing address while it's still needed.
  // What they bought at the price they were shown, then the card processing fee (money.itemised).
  const lines = itemised(p);
  const fees = lines.feeCents;
  const taxRows: [string, string][] = [
    // A registered artist's own GST/HST on their price (option B), then Blurbule's on its fees: a line each.
    ...(tax && tax.artistTaxCents > 0 ? [[`${expert.name}’s ${tax.label}`, formatUsd(tax.artistTaxCents)] as [string, string]] : []),
    ...(tax && tax.taxCents > 0 ? [[tax.label, formatUsd(tax.taxCents)] as [string, string]] : []),
    // The province's own: QST, PST or RST (lib/sales-tax.ts PROVINCIAL_TAX).
    ...(tax?.provincial ? [[tax.provincial.label, formatUsd(tax.provincial.cents)] as [string, string]] : []),
  ];
  const rows: [string, string][] = settle
    ? [
        ["What you owe", formatUsd(p.price_cents)],
        ...(fees > 0 ? [["Card processing fee", formatUsd(fees)] as [string, string]] : []),
        ["Total", formatUsd(p.total_cents)],
      ]
    : [
        [what, formatUsd(lines.itemCents)],
        ...(fees > 0 ? [[lines.feeLabel, formatUsd(fees)] as [string, string]] : []),
        ["Subtotal", formatUsd(lines.subtotalCents)],
        ...(askPlace ? [["Taxes", "From your address"] as [string, string]] : taxRows.length ? taxRows : [["Taxes", formatUsd(0)] as [string, string]]),
        [hold ? `Total, charged once ${expert.name} confirms` : "Total", formatUsd(p.total_cents)],
      ];
  // Numbered only when there's more than one: the billing address, then payment.
  const step = { address: 1, pay: taxed ? 2 : undefined };

  return (
    <div className="container-page max-w-[1080px] pt-8 pb-16 md:pt-12">
      {test && (
        <p className="notice notice-warn mb-8" role="note">
          <strong>Test mode.</strong> No real money moves, and only the test cards below work.
        </p>
      )}
      <h1 className="display display-2 text-ink">Checkout</h1>
      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start lg:gap-10">
        {/* What they're paying for: first on phones, beside the steps on wider screens. */}
        <aside className="card p-5 md:p-6 lg:sticky lg:top-24 lg:order-2" aria-labelledby="order-h">
          <h2 id="order-h" className="text-title font-semibold text-ink">
            Order summary
          </h2>
          {/* The look whole beside what's being bought, as a shop's order summary shows it. */}
          <div className="mt-4 flex items-start gap-4">
            {photos && (photos.before || photos.after) ? (
              <div className="w-32 shrink-0">
                <BeforeAfter before={photos.before} after={photos.after} name={expert.name} size="sm" sizes="128px" />
              </div>
            ) : null}
            <div className="min-w-0 pt-1">
              <p className="font-semibold text-ink [overflow-wrap:anywhere]">{item}</p>
              <p className="text-small text-ink-2">
                {learnerSettle ? "After a bank dispute" : settle ? "What you owe as an artist" : p.kind === "video" ? `Tutorial by ${expert.name}` : `Live session with ${expert.name}`}
              </p>
              {cover && (
                <p className="mt-2">
                  <LookKindChip kind={cover.kind} />
                </p>
              )}
            </div>
          </div>
          {heldUntil && (
            <div className="mt-4 flex flex-col gap-1.5 text-small text-ink-2">
              <Countdown until={heldUntil} label="Time left to pay before the time is released" className="self-start" />
              We’re keeping this time for you while you pay.
            </div>
          )}
          <div className="mt-5">
            {/* Itemised here (the user, 2026-12-11: "Price, fees, total"): every other page shows the price, and says the card processing fee and any taxes are added here. */}
            <Receipt label="What you pay" rows={rows} />
          </div>
          {tax && tax.artistTaxCents > 0 ? (
            <p className="mt-3 text-label text-ink-2">
              {expert.name} is registered to charge tax, so theirs is added to their price{tax.taxCents > 0 ? ", and ours to our fees" : ""}.
            </p>
          ) : null}
          {settle && (
            <p className="mt-4 text-small text-ink-2">
              {learnerSettle
                ? "Your bank disputed a payment made on your account, and we found it wasn’t the artist’s fault or ours. This covers the bank’s dispute fee, and anything your bank took back. The card processing fee is added so the full amount reaches Blurbule. Once it’s paid, you can buy tutorials and book sessions again."
                : "It’s what you owe Blurbule: a fee for a session you cancelled or didn’t join, look spots, or the cost of a refund or dispute that was your fault. The card processing fee is added so the full amount reaches Blurbule. Once it’s paid, it’s settled, and nothing more comes off your payouts for it."}
            </p>
          )}
          {hold && (
            <p className="mt-4 text-small text-ink-2">
              {expert.name} has {CONFIRM_HOURS} hours to confirm, and you aren’t charged until then. If they can’t make it, nothing
              is charged and you can choose another time.
            </p>
          )}
          {/* What they're paying for, said where they pay (the user, 2026-12-30: "across the site, where appropriate,
              include that the videos unlocked are uninterrupted, ad-free"). */}
          {!settle && p.kind === "video" && (
            <p className="mt-4 text-small text-ink-2">
              Yours to keep: watch it uninterrupted and <span className="whitespace-nowrap">ad-free</span>, as often as you like.
            </p>
          )}
          {!settle && p.kind === "live" && (
            <p className="mt-4 text-small text-ink-2">
              Uninterrupted and <span className="whitespace-nowrap">ad-free</span>, live and on the replay.
            </p>
          )}
          <p className="mt-4 text-label text-ink-3">Prices are in US dollars.</p>
        </aside>

        <div className="flex min-w-0 flex-col gap-6 lg:order-1">
          {/* The billing address sets the sales tax, if any (the owner's notes, 2026-12-16: in place of "where do you
              live"): its country and, in Canada, its postal code. Asked once, kept on their account. */}
          {taxed && (
            <CheckoutStep n={step.address} title="Billing address" id="address-h">
              {askPlace ? (
                <>
                  <p className="mb-5 text-small text-ink-2">We use it to work out any sales tax, and keep it on your account for next time.</p>
                  {placeForm()}
                </>
              ) : payable && p.buyer_country ? (
                <details className="group text-small text-ink-2">
                  <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 marker:text-ink-3">
                    <span className="font-semibold text-ink">{placeWords}</span>
                    <span className="link">Change</span>
                  </summary>
                  <div className="mt-3">{placeForm("Save")}</div>
                </details>
              ) : (
                <p className="text-small font-semibold text-ink">{placeWords}</p>
              )}
            </CheckoutStep>
          )}

          <CheckoutStep n={step.pay} title={hold ? "Reserve your time" : "Payment"} id="pay-h">
            {askPlace ? (
              <p className="text-small text-ink-2">Add your billing address above, and the payment form opens here.</p>
            ) : payable ? (
              <>
                <CheckoutMethods paymentId={p.id} stripeKey={STRIPE_PUBLISHABLE_KEY} extra={newsletterBox}>
                  {test ? (
                    <TestCheckoutForm
                      paymentId={p.id}
                      totalLabel={formatUsd(p.total_cents)}
                      hold={hold}
                      extra={newsletterBox}
                      cards={testCards.filter((c) => !c.expired).map((c) => ({ id: c.id, name: savedCardName(c), exp: c.exp }))}
                      canSave={buying && testCards.length < MAX_SAVED_CARDS}
                    />
                  ) : (
                    <p className="notice notice-error" role="alert">
                      Card payments aren’t available right now. Try again in a few minutes.
                    </p>
                  )}
                </CheckoutMethods>
                {/* No details step: their name and email come from their account, Google sign-ups included (the owner,
                    2026-12-16: "No contact-info step"; 2026-12-18: "Yes, and keep a 'Your receipt goes to…' line by Pay as appropriate"). */}
                <p className="mt-4 text-small text-ink-2">
                  Your receipt goes to <InlineEmail email={user.email} after="." className="font-semibold text-ink" />{" "}
                  <Link href="/account" className="link">
                    Change it
                  </Link>
                </p>
                {/* The footer isn't on this page (the user, 2026-12-20: "remove the footer from the checkout page"), so the
                    Privacy Policy is linked here, beside the terms. */}
                <p className="mt-2 text-label text-ink-2">
                  By {hold ? "reserving" : "paying"}, you agree to our{" "}
                  <Link href="/terms" className="link">
                    Terms of Service
                  </Link>
                  . Our{" "}
                  <Link href="/privacy" className="link">
                    Privacy Policy
                  </Link>{" "}
                  explains how we use your details.
                </p>
              </>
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
          </CheckoutStep>

          <p className="flex flex-wrap items-center gap-3 text-small text-ink-2">
            Questions before you pay?
            <Link href={`/contact?topic=payment&from=${encodeURIComponent(`/checkout/${p.id}`)}`} className="btn btn-secondary btn-sm">
              Ask us
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

/** One step of checkout, in its own white card, numbered because the steps go in order. */
function CheckoutStep({ n, title, id, children }: { n?: number; title: string; id: string; children: React.ReactNode }) {
  return (
    <section className="card p-5 md:p-7" aria-labelledby={id}>
      <h2 id={id} className="mb-5 flex items-center gap-3 text-title font-semibold text-ink">
        {n !== undefined && (
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-blush-100 text-small font-semibold text-rose-800">
            {n}
          </span>
        )}
        <span>
          {n !== undefined && <span className="sr-only">Step {n}: </span>}
          {title}
        </span>
      </h2>
      {children}
    </section>
  );
}

export default function CheckoutPage(props: PageProps<"/checkout/[id]">) {
  return (
    // data-no-footer: the site's footer steps aside on this page, from the first moment it shows (globals.css).
    <div data-no-footer="checkout">
      <Suspense fallback={<PageSkeleton />}>
        <Checkout params={props.params} />
      </Suspense>
    </div>
  );
}
