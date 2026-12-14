import Link from "next/link";
import { Suspense } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { all } from "@/lib/db";
import { expertBalance } from "@/lib/payments";
import { settleBookings } from "@/lib/bookings";
import { accountProblem, accountWords, inSentence, payoutAccount } from "@/lib/payout-account";
import { saleStates } from "@/lib/payouts";
import { shareWords } from "@/lib/share-words";
import { taxReady } from "@/lib/tax";
import { formatUsd } from "@/lib/money";
import { REPORT_HOURS } from "@/lib/booking-rules";
import { PageSkeleton, formatWhen } from "@/components/ui";
import { Bank } from "@/components/icons";

export const metadata = { title: "Earnings" };

// What an artist has earned and where each sale's share stands (the user, 2026-12-12): sent by Wise 72 hours after the
// sale or session unless the learner reports a problem, less Wise's fee, to the account on their Payouts page.

async function Earnings() {
  const user = await requireArtist("/studio/earnings");
  await settleBookings();
  const balance = await expertBalance(user.id);
  const account = await payoutAccount(user.id);
  const tax = await taxReady(user.id);
  const sales = await saleStates(user.id, 40);
  const ledger = await all<{ id: string; type: string; amount_cents: number; memo: string; created_at: string }>(
    "SELECT id, type, amount_cents, memo, created_at FROM ledger WHERE expert_id = ? ORDER BY created_at DESC LIMIT 100",
    user.id,
  );
  const day = (iso: string) => formatWhen(iso, user.timezone, { hour: undefined, minute: undefined, timeZoneName: undefined });
  const when = (iso: string) => formatWhen(iso, user.timezone, { weekday: undefined });

  const waitingHint = !account
    ? "Add the account to send it to, on the Payouts page"
    : !tax
      ? "Sign your tax form on the Payouts page so we can send it"
      : `Each sale is sent ${REPORT_HOURS} hours after it, unless the learner reports a problem`;
  const figures: [string, string, string][] = [
    [formatUsd(balance.waiting), "Waiting to be sent", waitingHint],
    [formatUsd(balance.sent), "Sent to you", balance.sending > 0 ? `By Wise, before its fee. ${formatUsd(balance.sending)} more is on its way.` : "By Wise, before its fee"],
    balance.owed > 0
      ? [formatUsd(balance.owed), "You owe", "Charged to your card, or off your future earnings"]
      : [formatUsd(balance.lifetime), "Earned so far", "After your part of the service fee and payment processing"],
  ];
  const where = account
    ? accountProblem(account)
      ? { line: `Your ${inSentence(accountWords(account))} needs your attention before we can send anything more.`, cta: "Fix it on Payouts" }
      : { line: `Wise sends your earnings to your ${inSentence(accountWords(account))}. Wise’s fee comes off each payout.`, cta: "Payout settings" }
    : { line: "Add the account we pay you into: a US bank account, or a Wise account if you don’t have one.", cta: "Add your account" };

  return (
    <div className="container-page max-w-[900px] pt-8 md:pt-14">
      <header>
        <h1 className="display display-2 text-ink">Your earnings</h1>
        <p className="lede mt-4 max-w-[40rem]">Sharing your tricks pays. Here’s what you’ve earned, and when each sale reaches you.</p>
      </header>

      {/* The same ledger line as the studio overview: big numerals, plain labels, hairlines between. */}
      <section aria-label="Balances" className="mt-10">
        <ul role="list" className="grid border-y border-line sm:grid-cols-3">
          {figures.map(([amount, label, hint], i) => (
            <li key={label} className={`border-line py-6 sm:px-6 sm:first:pl-0 ${i > 0 ? "border-t sm:border-t-0 sm:border-l" : ""}`}>
              <p className="display text-[36px] leading-none tabular-nums text-ink md:text-[42px]">{amount}</p>
              <p className="mt-3 font-semibold text-ink">{label}</p>
              <p className="text-label text-ink-2">{hint}</p>
            </li>
          ))}
        </ul>
        {balance.owed > 0 && (
          <p className="mt-4 text-small text-ink-2">
            <Link href="/studio/payouts#owed" className="link font-semibold">
              See what you owe
            </Link>
          </p>
        )}
      </section>

      <section className="mt-14 border-t border-line pt-8 md:pt-10" aria-labelledby="payout-h">
        <h2 id="payout-h" className="display display-4 text-ink">
          Where it goes
        </h2>
        <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between sm:gap-10">
          <p className="flex max-w-[34rem] items-start gap-3 text-ink-2">
            <Bank className="mt-0.5 size-5 text-ink-3" />
            <span className="[overflow-wrap:anywhere]">{where.line}</span>
          </p>
          <Link href={account ? "/studio/payouts" : "/studio/payouts#account"} className="btn btn-secondary self-start whitespace-nowrap sm:self-auto">
            {where.cta}
          </Link>
        </div>
      </section>

      <section className="mt-14 border-t border-line pt-8 md:pt-10" aria-labelledby="sales-h">
        <h2 id="sales-h" className="display display-4 mb-4 text-ink">
          Your sales
        </h2>
        {sales.length === 0 ? (
          <p className="text-ink-2">No sales yet. Publish a look or turn on live sessions, and each sale shows up here with when it reaches you.</p>
        ) : (
          <ul role="list" className="border-t border-line">
            {sales.map((s) => {
              const words = shareWords(s.state, when);
              return (
                <li key={s.id} className="flex items-start justify-between gap-4 border-b border-line py-4">
                  <div className="min-w-0">
                    <p className="text-label text-ink-2">{day(s.paid_at)}</p>
                    <p className="font-medium text-ink [overflow-wrap:anywhere]">
                      {s.kind === "video" ? `“${s.title ?? "Tutorial"}”, bought by ${s.learner}` : `Live session with ${s.learner}`}
                    </p>
                    {words && <p className="mt-1 text-small text-ink-2">{words}</p>}
                  </div>
                  <p className="shrink-0 text-right tabular-nums text-ink">{s.share > 0 ? formatUsd(s.share) : "–"}</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mt-14 border-t border-line pt-8 md:pt-10" aria-labelledby="ledger-h">
        <h2 id="ledger-h" className="display display-4 mb-4 text-ink">
          History
        </h2>
        {ledger.length === 0 ? (
          <p className="text-ink-2">Nothing yet. Every sale, payout and fee shows up here.</p>
        ) : (
          <table className="w-full text-small">
            <caption className="sr-only">Every sale, payout and fee</caption>
            <thead className="border-b border-line text-left text-label text-ink-2">
              <tr>
                <th scope="col" className="hidden py-3 pr-4 font-semibold sm:table-cell">Date</th>
                <th scope="col" className="py-3 pr-4 font-semibold">Details</th>
                <th scope="col" className="py-3 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((l) => (
                <tr key={l.id} className="border-b border-line align-top">
                  <td className="hidden py-4 pr-4 whitespace-nowrap text-ink-2 sm:table-cell">{day(l.created_at)}</td>
                  <td className="py-4 pr-4 text-ink">
                    {/* On a phone the date joins the details, so the amount never scrolls out of view. */}
                    <span className="block text-label text-ink-2 sm:hidden">{day(l.created_at)}</span>
                    {l.memo}
                  </td>
                  <td className={`py-4 text-right whitespace-nowrap tabular-nums ${l.type === "payout" ? "text-ink-2" : l.amount_cents < 0 ? "text-danger" : "text-ink"}`}>
                    {l.amount_cents < 0 ? `−${formatUsd(-l.amount_cents)}` : formatUsd(l.amount_cents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-6 text-small text-ink-2">
          A question about a payout?{" "}
          <Link href="/contact?topic=payout&from=/studio/earnings" className="link font-semibold">
            Ask us
          </Link>
        </p>
      </section>
    </div>
  );
}

export default function EarningsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Earnings />
    </Suspense>
  );
}
