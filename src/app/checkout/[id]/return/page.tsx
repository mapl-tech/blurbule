import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getPayment, confirmStripeSession } from "@/lib/payments";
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
  if (typeof sp.session_id === "string") await confirmStripeSession(id, sp.session_id);
  const fresh = (await getPayment(id))!;
  const settleHome = fresh.settle_side === "learner" ? "/payments" : "/account";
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
