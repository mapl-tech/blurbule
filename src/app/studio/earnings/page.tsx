import Link from "next/link";
import { Suspense } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { studioEarnings } from "@/lib/studio-earnings";
import { PageSkeleton } from "@/components/ui";
import { Stats, TABLE_ROW, TableCard, type Stat } from "@/components/admin/Dash";
import { Bank, ChevronDown } from "@/components/icons";
// The opening rows, their fee lines and chips, shared with a learner's Payments (components/FeeRows.tsx).
import { CHIP_TONE as TONE, FeeLines as Lines, ROW_ARROW as ARROW, ROW_OPENER as OPENER } from "@/components/FeeRows";

export const metadata = { title: "Earnings" };

/*
 * What an artist has earned and where each sale's share stands (the user, 2026-12-12), as a dashboard with tables (the
 * user, 2026-12-15: "design this page better, dashboard and table style"): the figures in cards, where the money goes,
 * then one row per sale, named after its look ("Soft Glam"), with when its share is sent and an arrow on the right that
 * opens its fees (the user, 2026-12-17: "one row per transaction with the session or tutorial name … and an arrow on the
 * right to expand fees"). What it says is lib/studio-earnings.ts, which the iPhone app's Earnings tab shows too. The
 * History table has the rest, one row each: every payout, with Wise's fee and what was left after it, card payments and
 * fees (the Payouts page's Payout history tab folded into it, the user, 2026-12-15). The cards and tables are the admin's
 * (components/admin/Dash.tsx).
 */

/** The tables' columns once the card is wide enough (TableCard), the arrow last; on a phone each row stacks. */
const SALES_GRID = "@3xl:grid @3xl:grid-cols-[7.5rem_minmax(0,1.15fr)_minmax(0,1.5fr)_6.5rem_1.25rem] @3xl:items-start @3xl:gap-x-6";
const LEDGER_GRID = "@2xl:grid @2xl:grid-cols-[7.5rem_7.5rem_minmax(0,1fr)_7rem_1.25rem] @2xl:items-start @2xl:gap-x-6";
async function Earnings() {
  const user = await requireArtist("/studio/earnings");
  const e = await studioEarnings(user);
  const stats: Stat[] = e.stats.map((s) => ({ label: s.label, value: s.value, note: s.note, tone: s.warn ? "warn" : undefined, href: s.href }));

  return (
    <div className="container-page pt-8 md:pt-14">
      <header>
        <h1 className="display display-2 text-ink">Your earnings</h1>
        <p className="lede mt-4 max-w-[40rem]">Sharing your tricks pays. Here’s what you’ve earned, and when each sale is sent to you.</p>
      </header>

      {e.owed && (
        <div className="notice notice-warn mt-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p>
            <span className="font-semibold">You owe Blurbule {e.owed.amount}.</span> {e.owed.text}
          </p>
          {e.owed.link && (
            <Link href={e.owed.link.href} className="link -my-3 py-3 whitespace-nowrap">
              {e.owed.link.label}
            </Link>
          )}
        </div>
      )}

      <Stats items={stats} label="Your earnings in figures" />

      <section
        aria-labelledby="where-h"
        className={`card mt-3 flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5 ${e.where.warn ? "border-amber" : ""}`}
      >
        <div className="flex min-w-0 items-start gap-3">
          <Bank className={`mt-0.5 size-6 shrink-0 ${e.where.warn ? "text-amber" : "text-rose-700"}`} />
          <div className="min-w-0">
            <h2 id="where-h" className="font-semibold text-ink">
              Where your earnings go
            </h2>
            <p className="text-small text-ink-2 [overflow-wrap:anywhere]">{e.where.line}</p>
          </div>
        </div>
        <Link href={e.where.href} className={`btn ${e.where.warn ? "btn-primary" : "btn-secondary"} self-start whitespace-nowrap sm:self-auto`}>
          {e.where.cta}
        </Link>
      </section>

      <section aria-labelledby="sales-h" className="mt-12 md:mt-14">
        <h2 id="sales-h" className="display display-4 text-ink">
          Your sales
        </h2>
        <p className="mt-1 text-small text-ink-2">Each tutorial sold and live session booked, with when your share is sent. Open one to see its fees.</p>
        <div className="mt-4">
          {e.sales.length === 0 ? (
            <div className="card p-5 text-ink-2 sm:p-6">
              No sales yet. Publish a look or turn on live sessions, and each sale shows up here with when it’s sent to you.{" "}
              <Link href="/studio/looks" className="link">
                Go to your looks
              </Link>
            </div>
          ) : (
            <TableCard
              grid={SALES_GRID}
              label="Your sales"
              columns={[{ name: "Date" }, { name: "Sale" }, { name: "Status" }, { name: "Your share", end: true }, { name: "" }]}
              footer={e.salesFooter}
            >
              {e.sales.map((s) => (
                <li key={s.id}>
                  <details className="group">
                    <summary className={`${OPENER} ${SALES_GRID}`}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-ink-2">
                          <span className="sr-only">Date: </span>
                          {s.date}
                        </span>
                        <span className="flex items-center gap-2 font-semibold tabular-nums text-ink @3xl:hidden">
                          <span className="sr-only">Your share: </span>
                          {s.share}
                          <ChevronDown className={ARROW} />
                        </span>
                      </div>
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="sr-only">Sale: </span>
                        <span className="font-semibold text-ink [overflow-wrap:anywhere]">{s.name}</span>
                        <span className="text-tag text-ink-2">{s.about}</span>
                      </div>
                      <div className="flex flex-col items-start gap-1">
                        <span className="sr-only">Status: </span>
                        <span className={`max-w-full rounded-full px-2.5 py-0.5 text-tag font-semibold ${TONE[s.chip.tone]}`}>{s.chip.text}</span>
                        {s.words && <span className="text-tag text-ink-2">{s.words}</span>}
                      </div>
                      <div className="hidden text-right font-semibold tabular-nums text-ink @3xl:block">
                        <span className="sr-only">Your share: </span>
                        {s.share}
                      </div>
                      <ChevronDown className={`${ARROW} mt-0.5 hidden @3xl:block`} />
                      <span className="sr-only">: its fees</span>
                    </summary>
                    <div className="mx-4 mb-4 grid gap-6 rounded-[16px] bg-paper-2 p-4 text-small sm:mx-5 sm:p-5 @3xl:grid-cols-2">
                      <Lines title="Your share" lines={s.shareLines} />
                      <div className="flex min-w-0 flex-col gap-6">
                        {(s.payoutLines.length > 0 || s.payoutNote) && (
                          <Lines title="Your payout" lines={s.payoutLines}>
                            {s.payoutNote && <p className="mt-2 text-ink-2">{s.payoutNote}</p>}
                          </Lines>
                        )}
                        {s.charged.length > 0 && (
                          <Lines title="Charged to you" lines={s.charged}>
                            <p className="mt-2 text-tag text-ink-2">{s.chargedNote}</p>
                          </Lines>
                        )}
                        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-tag text-ink-3">
                          <span>{s.order}</span>
                          <Link href={s.open.href} className="link -my-3 py-3 font-semibold">
                            {s.open.label}
                          </Link>
                        </p>
                      </div>
                    </div>
                  </details>
                </li>
              ))}
            </TableCard>
          )}
        </div>
      </section>

      {/* #history: where the Payouts page's Payout history tab went (next.config.ts, HashTab). */}
      <section id="history" aria-labelledby="ledger-h" className="mt-12 scroll-mt-24 md:mt-14">
        <h2 id="ledger-h" className="display display-4 text-ink">
          History
        </h2>
        <p className="mt-1 text-small text-ink-2">Every payout, card payment and fee, one row each. Open a payout to see Wise’s fee.</p>
        <div className="mt-4">
          {e.history.length === 0 ? (
            <div className="card p-5 text-ink-2 sm:p-6">Nothing yet. Every payout, card payment and fee shows up here.</div>
          ) : (
            <TableCard
              grid={LEDGER_GRID}
              label="History"
              columns={[{ name: "Date" }, { name: "Type" }, { name: "Details" }, { name: "Amount", end: true }, { name: "" }]}
              footer={e.historyFooter}
            >
              {e.history.map((r) =>
                // A payout: sent to them, with where it stands and, once Wise has it, its fee and what was left after it.
                r.kind === "payout" ? (
                  <li key={r.key}>
                    <details className="group">
                      <summary className={`${OPENER} ${LEDGER_GRID}`}>
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-ink-2">
                            <span className="sr-only">Date: </span>
                            {r.date}
                          </span>
                          <span className="flex items-center gap-2 tabular-nums text-ink @2xl:hidden">
                            <span className="sr-only">Amount: </span>
                            {r.amount}
                            <ChevronDown className={ARROW} />
                          </span>
                        </div>
                        <div>
                          <span className="sr-only">Type: </span>
                          <span className={`rounded-full px-2.5 py-0.5 text-tag font-semibold ${TONE.done}`}>Payout</span>
                        </div>
                        <div className="flex min-w-0 flex-col items-start gap-1 text-ink [overflow-wrap:anywhere]">
                          <span className="sr-only">Details: </span>
                          {r.memo}
                          <span className={`rounded-full px-2.5 py-0.5 text-tag font-semibold ${TONE[r.chip.tone]}`}>{r.chip.text}</span>
                        </div>
                        <div className="hidden text-right tabular-nums text-ink @2xl:block">
                          <span className="sr-only">Amount: </span>
                          {r.amount}
                        </div>
                        <ChevronDown className={`${ARROW} mt-0.5 hidden @2xl:block`} />
                        <span className="sr-only">: its fee</span>
                      </summary>
                      <div className="mx-4 mb-4 rounded-[16px] bg-paper-2 p-4 text-small sm:mx-5 sm:p-5">
                        <Lines title="This payout" lines={r.lines}>
                          {r.covered.length > 0 && <p className="mt-3 text-tag text-ink-2">For {r.covered.join("; ")}.</p>}
                        </Lines>
                      </div>
                    </details>
                  </li>
                ) : (
                  // A card payment of what they owed, a fee, or a payout put back from before lines named their payout.
                  <li key={r.key} className={`${TABLE_ROW} ${LEDGER_GRID}`}>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-ink-2">
                        <span className="sr-only">Date: </span>
                        {r.date}
                      </span>
                      <span className={`tabular-nums @2xl:hidden ${r.red ? "text-danger" : "text-ink"}`}>
                        <span className="sr-only">Amount: </span>
                        {r.amount}
                      </span>
                    </div>
                    <div>
                      <span className="sr-only">Type: </span>
                      <span className={`rounded-full px-2.5 py-0.5 text-tag font-semibold ${TONE[r.type.tone]}`}>{r.type.text}</span>
                    </div>
                    <div className="min-w-0 text-ink [overflow-wrap:anywhere]">
                      <span className="sr-only">Details: </span>
                      {r.memo}
                      {r.look && <span className="mt-0.5 block text-tag text-ink-2">“{r.look}”</span>}
                      {r.order && <span className="mt-0.5 block text-tag text-ink-3">{r.order}</span>}
                    </div>
                    <div className={`hidden text-right tabular-nums @2xl:block ${r.red ? "text-danger" : "text-ink"}`}>
                      <span className="sr-only">Amount: </span>
                      {r.amount}
                    </div>
                  </li>
                ),
              )}
            </TableCard>
          )}
        </div>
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
