import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { formatDay, learnerPayments, paymentState, paymentWhat } from "@/lib/learner-payments";
import { formatUsd } from "@/lib/money";
import { learnerOwes, settleTotal } from "@/lib/payments";
import { payWhatYouOwe } from "@/app/actions/commerce";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Payments" };

/**
 * Every payment a learner has made, newest first: what it was for, who with, when, how much, and whether any came
 * back. Each opens its receipt. Totals are what they paid, all in.
 */
async function Payments({ searchParams }: { searchParams: PageProps<"/payments">["searchParams"] }) {
  const user = await requireUser(undefined, "/payments");
  if (!user.learns) redirect("/studio/earnings");
  const sp = await searchParams;
  const payments = await learnerPayments(user.id);
  // Owed after a bank dispute our team ruled wasn't valid (the user, 2026-12-12): paid, card fee added, before buying again.
  const owes = await learnerOwes(user.id);
  const spent = payments.reduce((n, p) => n + p.total_cents - p.refunded_cents, 0);

  return (
    <div className="container-page max-w-[52rem] pt-8 md:pt-12">
      <h1 className="display display-2 text-ink">Payments</h1>
      <p className="mt-3 max-w-[36rem] text-body text-ink-2 md:text-[18px]">
        Every tutorial you&rsquo;ve unlocked and every live session you&rsquo;ve paid for, with a receipt for each.
      </p>

      {owes > 0 ? (
        <div id="owe" className="notice notice-warn mt-6 scroll-mt-24">
          <p>
            You owe Blurbule {formatUsd(owes)} for a bank dispute that wasn&rsquo;t the artist&rsquo;s fault or ours. Pay it, with the card fee added (
            {formatUsd(settleTotal(owes))} in all), before you unlock a tutorial or book a session again.
          </p>
          <form action={payWhatYouOwe} className="mt-3">
            <button className="btn btn-primary btn-sm">Pay {formatUsd(settleTotal(owes))}</button>
          </form>
        </div>
      ) : (
        sp.settled && (
          <p className="notice notice-success mt-6" role="status">
            Paid, thank you. You don&rsquo;t owe Blurbule anything now.
          </p>
        )
      )}

      {payments.length === 0 ? (
        <div className="card mt-8 p-6 md:p-8">
          <p className="display display-4 text-ink">Nothing here yet</p>
          <p className="mt-2 text-ink-2">
            Browsing your matches is free. When you unlock a tutorial, or an artist confirms your live session, the receipt lands here.
          </p>
          <Link href="/matches" className="btn btn-primary mt-6 w-full sm:w-auto">
            See my matches
          </Link>
        </div>
      ) : (
        <>
          <p className="mt-6 text-small text-ink-2">
            Paid so far, after refunds: <span className="font-semibold text-ink tabular-nums">{formatUsd(spent)}</span>
          </p>
          <ul role="list" className="card mt-4 divide-y divide-line px-5 md:px-6">
            {payments.map((p) => {
              const state = paymentState(p);
              return (
                <li key={p.id}>
                  <Link href={`/payments/${p.id}`} className="group flex items-start justify-between gap-4 py-4">
                    <span className="min-w-0">
                      <span className="block font-semibold text-ink group-hover:text-rose-700">{paymentWhat(p)}</span>
                      <span className="block text-small text-ink-2">
                        {p.kind === "video" ? "Tutorial" : "Live session"} with {p.artist}, paid{" "}
                        {formatDay(p.paid_at ?? p.created_at, user.timezone)}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block font-semibold text-ink tabular-nums">{formatUsd(p.total_cents)}</span>
                      <span className={`block text-small ${state.refunded ? "font-semibold text-sage" : "text-ink-2"}`}>
                        {state.refunded ? `${state.label}: ${formatUsd(p.refunded_cents)}` : state.label}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

export default function PaymentsPage(props: PageProps<"/payments">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Payments searchParams={props.searchParams} />
    </Suspense>
  );
}
