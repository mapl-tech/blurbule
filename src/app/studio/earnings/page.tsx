import Link from "next/link";
import { Suspense } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { all } from "@/lib/db";
import { expertBalance } from "@/lib/payments";
import { settleBookings } from "@/lib/bookings";
import { accountProblem, accountWords, inSentence, payoutAccount } from "@/lib/payout-account";
import { saleStates, type ShareState } from "@/lib/payouts";
import { shareWords } from "@/lib/share-words";
import { taxReady } from "@/lib/tax";
import { paymentIssues } from "@/lib/payment-issues";
import { formatUsd } from "@/lib/money";
import { REPORT_HOURS } from "@/lib/booking-rules";
import { LIVE_SOLD_STATUSES } from "@/lib/admin-people";
import { PageSkeleton, formatWhen } from "@/components/ui";
import { Stats, TABLE_ROW, TableCard, type Stat } from "@/components/admin/Dash";
import { Bank } from "@/components/icons";

export const metadata = { title: "Earnings" };

/*
 * What an artist has earned and where each sale's share stands (the user, 2026-12-12), as a dashboard with tables (the
 * user, 2026-12-15: "design this page better, dashboard and table style"): the figures in cards, where the money goes, a
 * row per sale with its status, and every line of the ledger. Each share is sent by Wise 72 hours after the sale (for a
 * live session, 72 hours after it ends, once its after-session checklist is in) unless the learner reports a problem,
 * less Wise's fee, to the account on the Payouts page. The cards and tables are the admin's (components/admin/Dash.tsx).
 */

const SALES_SHOWN = 40;
const LEDGER_SHOWN = 100;

/** A chip's colours: amber while it waits on the artist or a problem, rose while it's on its way as planned, green once paid out, grey when there's nothing to send. */
const TONE = {
  wait: "bg-amber-soft text-amber",
  soon: "bg-blush-100 text-rose-800",
  done: "bg-sage-soft text-sage",
  off: "bg-paper-2 text-ink-2",
} as const;

/** Where a sale's share stands, in two or three words (the sentence under it says the rest: share-words.ts). */
function shareChip(s: ShareState, refunded: boolean, date: (iso: string) => string): { text: string; tone: string } {
  switch (s.kind) {
    case "session":
      return { text: "After the session", tone: TONE.soon };
    case "window":
      return { text: `Sends ${date(s.until)}`, tone: TONE.soon };
    case "held":
      if (s.why === "checklist") return { text: "Needs your checklist", tone: TONE.wait };
      if (s.why === "fix") return { text: "Fix requested", tone: TONE.wait };
      return { text: "On hold", tone: TONE.wait };
    case "account":
      return { text: s.problem ? "Check your payout account" : "Needs your payout account", tone: TONE.wait };
    case "tax":
      return { text: "Needs your tax information", tone: TONE.wait };
    case "small":
      return { text: "With your next payout", tone: TONE.soon };
    case "ready":
      return { text: "Sending soon", tone: TONE.soon };
    case "debt":
      return { text: "Paid what you owed", tone: TONE.off };
    case "sent":
      if (s.held) return { text: "On hold", tone: TONE.wait };
      if (s.status === "failed" || s.status === "returned") return { text: "Trying again", tone: TONE.wait };
      if (s.status === "paid") return { text: "Paid out", tone: TONE.done };
      return { text: "On its way", tone: TONE.soon };
    default:
      return { text: refunded ? "Refunded" : "Nothing to send", tone: TONE.off };
  }
}

/**
 * A ledger line's kind ('payout' is plus when they paid what they owed by card, minus when Wise sent them money). The
 * GST/HST on our fees on a sale, for an artist living in Canada (payments.applyArtistFeeTax), is its own kind.
 */
function entryKind(type: string, cents: number, chargeKey: string | null): { text: string; tone: string } {
  if (chargeKey?.startsWith("gst-fee:")) return { text: "GST/HST", tone: TONE.off };
  if (type === "earning") return { text: "Sale", tone: TONE.soon };
  if (type === "payout") return cents < 0 ? { text: "Payout", tone: TONE.done } : { text: "Card payment", tone: TONE.off };
  if (type === "charge") return { text: "Fee", tone: TONE.wait };
  if (type === "reversal") return { text: "Refund", tone: TONE.off };
  return { text: "Other", tone: TONE.off };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const money = (cents: number) => (cents < 0 ? `−${formatUsd(-cents)}` : formatUsd(cents));

/** The tables' columns once the card is wide enough (TableCard); on a phone each row stacks, its amount on its first line. */
const SALES_GRID = "@3xl:grid @3xl:grid-cols-[7.5rem_minmax(0,1.15fr)_minmax(0,1.6fr)_6.5rem] @3xl:items-start @3xl:gap-x-6";
const LEDGER_GRID = "@2xl:grid @2xl:grid-cols-[7.5rem_7.5rem_minmax(0,1fr)_7rem] @2xl:items-start @2xl:gap-x-6";

async function Earnings() {
  const user = await requireArtist("/studio/earnings");
  await settleBookings();
  const balance = await expertBalance(user.id);
  const account = await payoutAccount(user.id);
  const tax = await taxReady(user.id);
  const sales = await saleStates(user.id, SALES_SHOWN);
  // Each sale names its look in the history (the ledger's own words only say "Tutorial video sale" or "Live session").
  const ledger = await all<{
    id: string; type: string; amount_cents: number; memo: string; created_at: string; charge_key: string | null; pay_kind: string | null; look_title: string | null;
  }>(
    `SELECT g.id, g.type, g.amount_cents, g.memo, g.created_at, g.charge_key, p.kind AS pay_kind, COALESCE(lv.title, lb.title) AS look_title
       FROM ledger g
       LEFT JOIN payments p ON p.id = g.payment_id
       LEFT JOIN looks lv ON p.kind = 'video' AND lv.id = p.ref_id
       LEFT JOIN bookings bk ON p.kind = 'live' AND bk.id = p.ref_id
       LEFT JOIN looks lb ON lb.id = bk.look_id
      WHERE g.expert_id = ? ORDER BY g.created_at DESC LIMIT ${LEDGER_SHOWN}`,
    user.id,
  );
  // The banner over every artist page (PaymentNote) already asks for a missing account while money waits for it, or one
  // Wise couldn't pay: the card under the figures says it only when the banner doesn't.
  const accountAsked = (await paymentIssues(user.id)).some((i) => i.about === "account");
  // Sold, counted as People › Artists counts it (lib/admin-people.ts): a tutorial charged and not refunded in full; a
  // live session charged, and booked, held or missed by the learner.
  const sold = await all<{ kind: string; n: number | string }>(
    `SELECT p.kind, COUNT(*) AS n FROM payments p
      WHERE p.expert_id = ? AND p.status = 'paid'
        AND (p.kind = 'video' OR (p.kind = 'live' AND EXISTS (
          SELECT 1 FROM bookings sb WHERE sb.id = p.ref_id AND sb.status IN (${LIVE_SOLD_STATUSES.map((s) => `'${s}'`).join(",")}))))
      GROUP BY p.kind`,
    user.id,
  );
  const tutorials = Number(sold.find((r) => r.kind === "video")?.n ?? 0);
  const sessions = Number(sold.find((r) => r.kind === "live")?.n ?? 0);

  const tz = user.timezone;
  const date = (iso: string) => formatWhen(iso, tz, { weekday: undefined, hour: undefined, minute: undefined, timeZoneName: undefined, year: "numeric" });
  const shortDate = (iso: string) => formatWhen(iso, tz, { weekday: undefined, hour: undefined, minute: undefined, timeZoneName: undefined });
  const sessionDay = (iso: string) => formatWhen(iso, tz, { hour: undefined, minute: undefined, timeZoneName: undefined });
  const when = (iso: string) => formatWhen(iso, tz, { weekday: undefined });

  // What stops the money waiting from being sent, if anything: the account to send it to, then their tax information.
  const blocked = !account ? "account" : !tax ? "tax" : null;
  const stats: Stat[] = [
    { label: "Earned so far", value: formatUsd(balance.lifetime), note: "After the service fee, your half of the card fee and any refunds" },
    {
      label: "Waiting to be sent",
      value: formatUsd(balance.waiting),
      note:
        blocked === "account"
          ? "Add your payout account to receive it"
          : blocked === "tax"
            ? "Add your tax information to receive it"
            : `Each sale is sent ${REPORT_HOURS} hours after it (for a live session, after it ends and you’ve sent its checklist)`,
      tone: blocked && balance.waiting > 0 ? "warn" : undefined,
      href: blocked ? `/studio/payouts?tab=${blocked}` : undefined,
    },
    {
      label: "Sent to you",
      value: formatUsd(balance.sent),
      note: balance.sending > 0 ? `By Wise, before its fee. ${formatUsd(balance.sending)} more is on its way.` : "By Wise, before its fee",
    },
    // Only what they sell: "5 tutorials", not "5 tutorials and 0 live sessions".
    { label: "Sales", value: String(tutorials + sessions), note: `${[tutorials ? plural(tutorials, "tutorial") : "", sessions ? plural(sessions, "live session") : ""].filter(Boolean).join(" and ") || "Tutorials and live sessions"}, not counting refunds` },
  ];

  const problem = account ? accountProblem(account) : null;
  const where = !account
    ? { line: "Add the account we pay you into: a US bank account, or a Wise account if you don’t have one.", cta: "Add your account", href: "/studio/payouts?tab=account", warn: true }
    : problem
      ? { line: `Your ${inSentence(accountWords(account))} needs your attention before we can send anything more.`, cta: "Fix it", href: "/studio/payouts?tab=account", warn: true }
      : { line: `Wise sends your earnings to your ${inSentence(accountWords(account))}. Wise’s fee comes off each payout.`, cta: "Payout settings", href: "/studio/payouts", warn: false };

  return (
    <div className="container-page pt-8 md:pt-14">
      <header>
        <h1 className="display display-2 text-ink">Your earnings</h1>
        <p className="lede mt-4 max-w-[40rem]">Sharing your tricks pays. Here’s what you’ve earned, and when each sale reaches you.</p>
      </header>

      {balance.owed > 0 && (
        <div className="notice notice-warn mt-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p>
            <span className="font-semibold">You owe Blurbule {formatUsd(balance.owed)}.</span> It’s charged to your card on file, or comes off
            your future earnings.
          </p>
          <Link href="/studio/payouts?tab=card#owed" className="link -my-2.5 py-2.5 whitespace-nowrap">
            See what you owe
          </Link>
        </div>
      )}

      <Stats items={stats} label="Your earnings in figures" />

      {!accountAsked && (
        <section
          aria-labelledby="where-h"
          className={`card mt-3 flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5 ${where.warn ? "border-amber" : ""}`}
        >
          <div className="flex min-w-0 items-start gap-3">
            <Bank className={`mt-0.5 size-6 shrink-0 ${where.warn ? "text-amber" : "text-rose-700"}`} />
            <div className="min-w-0">
              <h2 id="where-h" className="font-semibold text-ink">
                Where your earnings go
              </h2>
              <p className="text-small text-ink-2 [overflow-wrap:anywhere]">{where.line}</p>
            </div>
          </div>
          <Link href={where.href} className={`btn ${where.warn ? "btn-primary" : "btn-secondary"} self-start whitespace-nowrap sm:self-auto`}>
            {where.cta}
          </Link>
        </section>
      )}

      <section aria-labelledby="sales-h" className="mt-12 md:mt-14">
        <h2 id="sales-h" className="display display-4 text-ink">
          Your sales
        </h2>
        <p className="mt-1 text-small text-ink-2">Each tutorial sold and live session booked, with when your share reaches you.</p>
        <div className="mt-4">
          {sales.length === 0 ? (
            <div className="card p-5 text-ink-2 sm:p-6">
              No sales yet. Publish a look or turn on live sessions, and each sale shows up here with when it reaches you.{" "}
              <Link href="/studio/looks" className="link">
                Go to your looks
              </Link>
            </div>
          ) : (
            <TableCard
              grid={SALES_GRID}
              label="Your sales"
              columns={[{ name: "Date" }, { name: "Sale" }, { name: "Status" }, { name: "Your share", end: true }]}
              footer={sales.length >= SALES_SHOWN ? `Your ${SALES_SHOWN} newest sales. The history below has every one.` : `${plural(sales.length, "sale")}, newest first.`}
            >
              {sales.map((s) => {
                const chip = shareChip(s.state, s.status === "refunded" || (s.refunded_cents > 0 && s.refunded_cents >= s.total_cents), shortDate);
                const words = shareWords(s.state, when, "chip");
                const share = s.share > 0 ? formatUsd(s.share) : "–";
                const live = s.kind === "live";
                return (
                  <li key={s.id} className={`${TABLE_ROW} ${SALES_GRID}`}>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-ink-2">
                        <span className="sr-only">Date: </span>
                        {date(s.paid_at)}
                      </span>
                      <span className="font-semibold tabular-nums text-ink @3xl:hidden">
                        <span className="sr-only">Your share: </span>
                        {share}
                      </span>
                    </div>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="sr-only">Sale: </span>
                      <Link
                        href={live ? `/sessions/${s.ref_id}` : `/studio/looks/${s.ref_id}`}
                        className="-my-2.5 py-2.5 font-semibold text-ink underline decoration-rose-700/30 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-rose-700"
                      >
                        {live ? (s.live_title ? `“${s.live_title}”` : "Live session") : `“${s.title ?? "Tutorial"}”`}
                      </Link>
                      <span className="text-tag text-ink-2">
                        {live ? `Live session with ${s.learner}${s.session_at ? `, ${sessionDay(s.session_at)}` : ""}` : `Tutorial, bought by ${s.learner}`}
                      </span>
                    </div>
                    <div className="flex flex-col items-start gap-1">
                      <span className="sr-only">Status: </span>
                      <span className={`max-w-full rounded-full px-2.5 py-0.5 text-tag font-semibold ${chip.tone}`}>{chip.text}</span>
                      {words && <span className="text-tag text-ink-2">{words}</span>}
                    </div>
                    <div className="hidden text-right font-semibold tabular-nums text-ink @3xl:block">
                      <span className="sr-only">Your share: </span>
                      {share}
                    </div>
                  </li>
                );
              })}
            </TableCard>
          )}
        </div>
      </section>

      <section aria-labelledby="ledger-h" className="mt-12 md:mt-14">
        <h2 id="ledger-h" className="display display-4 text-ink">
          History
        </h2>
        <p className="mt-1 text-small text-ink-2">Every sale, payout and fee, as it happened.</p>
        <div className="mt-4">
          {ledger.length === 0 ? (
            <div className="card p-5 text-ink-2 sm:p-6">Nothing yet. Every sale, payout and fee shows up here.</div>
          ) : (
            <TableCard
              grid={LEDGER_GRID}
              label="History"
              columns={[{ name: "Date" }, { name: "Type" }, { name: "Details" }, { name: "Amount", end: true }]}
              footer={ledger.length >= LEDGER_SHOWN ? `The ${LEDGER_SHOWN} newest entries.` : "Newest first."}
            >
              {ledger.map((l) => {
                const kind = entryKind(l.type, l.amount_cents, l.charge_key);
                const tone = l.type === "payout" ? "text-ink-2" : l.amount_cents < 0 ? "text-danger" : "text-ink";
                return (
                  <li key={l.id} className={`${TABLE_ROW} ${LEDGER_GRID}`}>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-ink-2">
                        <span className="sr-only">Date: </span>
                        {date(l.created_at)}
                      </span>
                      <span className={`tabular-nums @2xl:hidden ${tone}`}>
                        <span className="sr-only">Amount: </span>
                        {money(l.amount_cents)}
                      </span>
                    </div>
                    <div>
                      <span className="sr-only">Type: </span>
                      <span className={`rounded-full px-2.5 py-0.5 text-tag font-semibold ${kind.tone}`}>{kind.text}</span>
                    </div>
                    <div className="min-w-0 text-ink [overflow-wrap:anywhere]">
                      <span className="sr-only">Details: </span>
                      {l.type === "earning" && l.look_title ? (
                        `${l.pay_kind === "live" ? "Live session" : "Tutorial"}: ${l.look_title}`
                      ) : (
                        <>
                          {l.memo}
                          {/* A refund or fee names the learner, not always the look: which sale it was, underneath. */}
                          {l.look_title && !l.memo.includes(l.look_title) && (
                            <span className="mt-0.5 block text-tag text-ink-2">“{l.look_title}”</span>
                          )}
                        </>
                      )}
                    </div>
                    <div className={`hidden text-right tabular-nums @2xl:block ${tone}`}>
                      <span className="sr-only">Amount: </span>
                      {money(l.amount_cents)}
                    </div>
                  </li>
                );
              })}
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
