import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getPayment, confirmStripeSession, givenBack, paymentWords } from "@/lib/payments";
import { one } from "@/lib/db";
import { formatUsd } from "@/lib/money";
import { PAYMENT_HOLD_MINUTES } from "@/lib/booking-rules";
import { PageSkeleton } from "@/components/ui";
import { bookAgainHref } from "@/lib/bookings";

export const metadata = { title: "Confirming your payment" };

// Where people land after paying: Stripe's form sends them here with its session. What happened is always read from
// Stripe on the server, never taken from the address.
async function Return({ params, searchParams }: { params: PageProps<"/checkout/[id]/return">["params"]; searchParams: PageProps<"/checkout/[id]/return">["searchParams"] }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const p = await getPayment(id);
  if (!p || p.user_id !== user.id) redirect("/");
  const at = typeof sp.session_id === "string" ? await confirmStripeSession(id, sp.session_id) : null;
  const fresh = (await getPayment(id))!;
  const settleHome = fresh.settle_side === "learner" ? "/payments" : "/account";
  // A card payment that went back as soon as it landed (payments.giveBackPaid): a tutorial they had already, or one that
  // went off sale while they paid, and (logic audit 2026-12-18, #1) a checkout that had closed, a second card form, an
  // older total, an account that can't buy now, or what was no longer owed. Recorded on this checkout, or on a payment
  // of its own beside it (`at`), so it never says "Nothing was charged" when something was.
  const rec = (at && at !== fresh.id ? await getPayment(at) : null) ?? fresh;
  const back = rec.status === "paid" || rec.status === "refunded" ? await givenBack(rec.id) : null;
  if (back) {
    const title = (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", rec.ref_id))?.title;
    const name = title ? `“${title}”` : "This tutorial";
    const amount = formatUsd(rec.total_cents);
    const what = await paymentWords(rec);
    const restart = rec.kind === "settle" ? settleHome : rec.kind === "video" ? `/looks/${rec.ref_id}` : await bookAgainHref(rec.ref_id, rec.expert_id);
    const [heading, body, href, label] =
      back === "twice" ? ["You already have this tutorial", `${name} was already in your library, so this payment (${amount}) is going back to your card.`, `/looks/${rec.ref_id}`, "Watch it"]
      : back === "off-sale" ? ["That tutorial is no longer for sale", `${name} went off sale while you were paying, so the ${amount} you paid is going back to your card.`, `/payments/${rec.id}`, "See the payment"]
      : back === "closed" ? ["That checkout had closed", `The checkout for ${what} had closed by the time you paid, so the ${amount} you paid is going back to your card.`, restart, "Start again"]
      : back === "again" ? ["You’d already paid for this", `You paid for ${what} on two card forms, so this second payment (${amount}) is going back to your card.`, `/payments/${rec.id}`, "See the payment"]
      : back === "total" ? ["Your total had changed", `The card form you paid on showed an older total, so the ${amount} you paid is going back to your card. You can pay the new total from the checkout.`, `/checkout/${fresh.id}`, "Back to the checkout"]
      : back === "cant-buy" ? ["You can’t buy or book right now", `Your account can’t buy tutorials or book sessions for now, so the ${amount} you paid is going back to your card.`, `/payments/${rec.id}`, "See the payment"]
      : back === "not-owed" ? ["You didn’t owe this any more", `What you owed had been paid another way, or cleared, by the time you paid, so the ${amount} you paid is going back to your card.`, settleHome, "Continue"]
      : ["Your payment is going back to your card", `It couldn’t pay for ${what}, so the ${amount} you paid is going back to your card.`, `/payments/${rec.id}`, "See the payment"];
    return (
      <div className="container-page max-w-[600px] pt-10 md:pt-16">
        <h1 className="display display-2 text-ink">{heading}</h1>
        <p className="lede mt-4">{body} It can take 5 to 10 working days to show.</p>
        <Link href={href} className="btn btn-primary mt-8">
          {label}
        </Link>
      </div>
    );
  }
  if (fresh.status === "paid") {
    redirect(
      fresh.kind === "settle"
        ? fresh.settle_side === "learner"
          ? "/payments?settled=1"
          : "/account?settled=1#delete"
        : fresh.kind === "video"
          ? `/looks/${fresh.ref_id}?purchased=1`
          : `/sessions/${fresh.ref_id}?booked=1`,
    );
  }
  // A live session: held on the card, waiting for the artist to confirm.
  if (fresh.status === "authorized") redirect(`/sessions/${fresh.ref_id}?requested=1`);
  // Paid and since refunded: the receipt says what came back.
  if (fresh.status === "refunded" && fresh.kind !== "settle") redirect(`/payments/${fresh.id}`);
  // Checked out after the 15 minutes the time was kept: the hold was let go at once (payments.authorizePayment).
  if (fresh.status === "released") {
    return (
      <div className="container-page max-w-[600px] pt-10 md:pt-16">
        <h1 className="display display-2 text-ink">That time is no longer reserved</h1>
        <p className="lede mt-4">
          We keep a time reserved for {PAYMENT_HOLD_MINUTES} minutes while you check out, and this one ran out, so nothing is
          reserved or charged. Choose a time again.
        </p>
        <Link href={await bookAgainHref(fresh.ref_id, fresh.expert_id)} className="btn btn-primary mt-8">
          Choose a time
        </Link>
      </div>
    );
  }
  if (fresh.status === "failed" || fresh.status === "expired") {
    return (
      <div className="container-page max-w-[600px] pt-10 md:pt-16">
        <h1 className="display display-2 text-ink">That payment didn’t go through</h1>
        <p className="lede mt-4">Nothing was charged. You can start again, with the same card or another.</p>
        <Link
          href={fresh.kind === "settle" ? settleHome : fresh.kind === "video" ? `/looks/${fresh.ref_id}` : await bookAgainHref(fresh.ref_id, fresh.expert_id)}
          className="btn btn-primary mt-8"
        >
          Start again
        </Link>
      </div>
    );
  }
  return (
    <div className="container-page max-w-[600px] pt-10 md:pt-16">
      <h1 className="display display-2 text-ink">Confirming your payment</h1>
      <p className="lede mt-4" role="status">
        Your bank hasn’t confirmed it yet. Refresh this page in a moment. Refreshing won’t charge you again.
      </p>
    </div>
  );
}

export default function ReturnPage(props: PageProps<"/checkout/[id]/return">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Return params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
