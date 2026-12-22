import Link from "next/link";
import { Suspense } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { all } from "@/lib/db";
import { expertBalance } from "@/lib/payments";
import { settleBookings } from "@/lib/bookings";
import { accountProblem, accountWords, inSentence, payoutAccount } from "@/lib/payout-account";
import { HELD_WORDS, STOPPED_WORDS, saleStates, type Payout, type ShareState } from "@/lib/payouts";
import { currencyPlural, formatMoney, rateWords } from "@/lib/payout-routes";
import { shareWords } from "@/lib/share-words";
import { taxReady } from "@/lib/tax";
import { formatUsd } from "@/lib/money";
import { ARTIST_SERVICE_PERCENT, REPORT_HOURS } from "@/lib/booking-rules";
import { LIVE_SOLD_STATUSES } from "@/lib/admin-people";
import { PageSkeleton, formatWhen } from "@/components/ui";
import { Stats, TABLE_ROW, TableCard, type Stat } from "@/components/admin/Dash";
import { Bank, ChevronDown } from "@/components/icons";
import { orderNumber } from "@/lib/order-number";
// The opening rows, their fee lines and chips, shared with a learner's Payments (components/FeeRows.tsx).
import { CHIP_TONE as TONE, FeeLines as Lines, ROW_ARROW as ARROW, ROW_OPENER as OPENER, signedUsd as money, type FeeLine as Line } from "@/components/FeeRows";

export const metadata = { title: "Earnings" };

/*
 * What an artist has earned and where each sale's share stands (the user, 2026-12-12), as a dashboard with tables (the
 * user, 2026-12-15: "design this page better, dashboard and table style"): the figures in cards, where the money goes,
 * then one row per sale, named after its look ("Soft Glam"), with when its share is sent and an arrow on the right that
 * opens its fees (the user, 2026-12-17: "one row per transaction with the session or tutorial name … and an arrow on the
 * right to expand fees": the platform fee, the card processing, GST/HST, and Wise's fee on its payout), all read from the
 * sale's payment, its ledger lines and its payout, nothing worked out anew. Each share is sent by Wise once the learner sends
 * its checklist with everything ticked, or 72 hours after the sale at the latest (for a live session, after it ends and
 * once its after-session checklist is in too) unless the learner reports a
 * problem, to the account on the Payouts page. The History table has the rest, one row each: every payout, with Wise's
 * fee and what was left after it, card payments and fees (the Payouts page's Payout history tab folded into it, the
 * user, 2026-12-15). The cards and tables are the admin's (components/admin/Dash.tsx).
 */

const SALES_SHOWN = 40;
const LEDGER_SHOWN = 100;

/**
 * Where a sale's share stands, in two or three words (the sentence under it says the rest: share-words.ts). Once Wise has
 * it, the day it was sent (the user, 2026-12-17: "describe when payment is sent, not when it arrives").
 */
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
    case "given-up":
      return { text: "Given up", tone: TONE.off };
    case "sent":
      if (s.held) return { text: "On hold", tone: TONE.wait };
      if (s.status === "failed" || s.status === "returned") return { text: "Trying again", tone: TONE.wait };
      if (s.status === "sending") return { text: "Sending now", tone: TONE.soon };
      return { text: s.at ? `Sent ${date(s.at)}` : "Sent", tone: TONE.done };
    default:
      return { text: refunded ? "Refunded" : "Nothing to send", tone: TONE.off };
  }
}

/** The sentence under a sale's chip: none once it's sent, as the chip gives the day and its fees are in its row. */
function stateWords(s: ShareState, when: (iso: string) => string) {
  if (s.kind === "sent" && !s.held && (s.status === "sent" || s.status === "paid")) return "";
  if (s.kind === "sent" && !s.held && s.status === "sending") return "Wise is sending it now.";
  return shareWords(s, when, "chip");
}

/** What a payout that didn't reach them puts back in their balance says (payouts.undo), from before lines named their payout. */
const PAYOUT_BACK_MEMOS = new Set([
  "Your bank sent a payout back",
  "A payout couldn’t be sent",
  "A payout was stopped before it was sent",
  "A payout was cancelled by Wise and will be sent again",
]);

/**
 * Where a payout stands, for its row in the history: one that failed on our side is tried again (it hasn't been undone:
 * no settled_at). One with a sale a learner's bank disputed waits, and is stopped if the dispute was the artist's
 * (payouts.stopPayoutFor).
 */
function payoutChip(p: Pick<Payout, "status" | "error" | "settled_at">): { text: string; tone: string } {
  if (p.error === STOPPED_WORDS) return { text: "Stopped", tone: TONE.off };
  if (p.error === HELD_WORDS && !p.settled_at) return { text: "On hold", tone: TONE.wait };
  if (p.status === "failed" && !p.settled_at) return { text: "Trying again", tone: TONE.wait };
  if (p.status === "failed") return { text: "Didn’t go through", tone: TONE.bad };
  if (p.status === "returned") return { text: "Sent back", tone: TONE.bad };
  if (p.status === "sending") return { text: "Sending now", tone: TONE.soon };
  return { text: "Sent", tone: TONE.done };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** The tables' columns once the card is wide enough (TableCard), the arrow last; on a phone each row stacks. */
const SALES_GRID = "@3xl:grid @3xl:grid-cols-[7.5rem_minmax(0,1.15fr)_minmax(0,1.5fr)_6.5rem_1.25rem] @3xl:items-start @3xl:gap-x-6";
const LEDGER_GRID = "@2xl:grid @2xl:grid-cols-[7.5rem_7.5rem_minmax(0,1fr)_7rem_1.25rem] @2xl:items-start @2xl:gap-x-6";
async function Earnings() {
  const user = await requireArtist("/studio/earnings");
  await settleBookings();
  const balance = await expertBalance(user.id);
  const account = await payoutAccount(user.id);
  const tax = await taxReady(user.id);
  const sales = await saleStates(user.id, SALES_SHOWN);

  // Each sale's fees, from its payment (its price and what came off it: lib/money.ts splitFees), its ledger lines (its
  // share, GST/HST on our fees, anything taken back or charged) and its payout (Wise's fee).
  const ids = sales.map((s) => s.id);
  const marks = (n: number) => Array.from({ length: n }, () => "?").join(",");
  const facts = new Map(
    (ids.length
      ? await all<{ id: string; price_cents: number; expert_fee_cents: number; expert_net_cents: number; tax_artist_cents: number; deducted_cents: number; payout_id: string | null }>(
          `SELECT id, price_cents, expert_fee_cents, expert_net_cents, tax_artist_cents, deducted_cents, payout_id FROM payments WHERE id IN (${marks(ids.length)})`,
          ...ids,
        )
      : []
    ).map((f) => [f.id, f]),
  );
  const saleLedger = ids.length
    ? await all<{ payment_id: string; type: string; amount_cents: number; memo: string }>(
        `SELECT payment_id, type, amount_cents, memo FROM ledger WHERE expert_id = ? AND payment_id IN (${marks(ids.length)}) ORDER BY created_at`,
        user.id,
        ...ids,
      )
    : [];
  const payoutIds = [...new Set([...facts.values()].map((f) => f.payout_id).filter((x): x is string => !!x))];
  const salePayouts = new Map(
    (payoutIds.length
      ? await all<Payout & { sales: number | string }>(
          `SELECT po.*, (SELECT COUNT(*) FROM payments x WHERE x.payout_id = po.id) AS sales FROM payouts po WHERE po.id IN (${marks(payoutIds.length)})`,
          ...payoutIds,
        )
      : []
    ).map((p) => [p.id, p]),
  );

  // The history: every payout (with the line that put it back, when it didn't reach them), card payment and fee.
  const ledger = await all<{
    id: string; type: string; amount_cents: number; memo: string; created_at: string; look_title: string | null; payment_id: string | null;
    payout_id: string | null; po_status: Payout["status"] | null; po_error: string | null; po_settled_at: string | null; po_fee: number | null;
    po_received: number | null; po_amount: number | null; po_currency: string | null; po_received_amount: number | null; po_rate: number | null; po_sent_at: string | null;
  }>(
    `SELECT g.id, g.type, g.amount_cents, g.memo, g.created_at, COALESCE(lv.title, lb.title) AS look_title, g.payment_id,
            g.payout_id, po.status AS po_status, po.error AS po_error, po.settled_at AS po_settled_at, po.fee_cents AS po_fee,
            po.received_cents AS po_received, po.amount_cents AS po_amount, po.currency AS po_currency, po.received_amount AS po_received_amount,
            po.rate AS po_rate, po.sent_at AS po_sent_at
       FROM ledger g
       LEFT JOIN payments p ON p.id = g.payment_id
       LEFT JOIN looks lv ON p.kind = 'video' AND lv.id = p.ref_id
       LEFT JOIN bookings bk ON p.kind = 'live' AND bk.id = p.ref_id
       LEFT JOIN looks lb ON lb.id = bk.look_id
       LEFT JOIN payouts po ON po.id = g.payout_id
      WHERE g.expert_id = ? AND g.type IN ('payout','charge') ORDER BY g.created_at DESC LIMIT ${LEDGER_SHOWN}`,
    user.id,
  );
  // The sales each payout in the history paid out, by their looks' names.
  const historyPayouts = [...new Set(ledger.map((l) => l.payout_id).filter((x): x is string => !!x))];
  const paidFor = new Map<string, string[]>();
  if (historyPayouts.length) {
    for (const r of await all<{ payout_id: string; id: string; title: string | null }>(
      `SELECT p.payout_id, p.id, COALESCE(lv.title, lb.title) AS title FROM payments p
         LEFT JOIN looks lv ON p.kind = 'video' AND lv.id = p.ref_id
         LEFT JOIN bookings bk ON p.kind = 'live' AND bk.id = p.ref_id
         LEFT JOIN looks lb ON lb.id = bk.look_id
        WHERE p.payout_id IN (${marks(historyPayouts.length)}) ORDER BY p.paid_at`,
      ...historyPayouts,
    )) {
      paidFor.set(r.payout_id, [...(paidFor.get(r.payout_id) ?? []), `${r.title ? `“${r.title}”` : "a sale"}, order ${orderNumber(r.id)}`]);
    }
  }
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
  /** What was left of a payout after Wise's fee: in the account's own currency when Wise changed it, else US dollars. */
  const afterFee = (p: { currency: string | null; received_amount: number | null; received_cents: number | null; amount_cents: number; fee_cents: number }) =>
    p.currency && p.currency !== "USD" && p.received_amount !== null ? formatMoney(p.currency, p.received_amount) : formatUsd(p.received_cents ?? p.amount_cents - p.fee_cents);

  // What stops the money waiting from being sent, if anything: the account to send it to (or saving it again, after a
  // payout to it came back or was refused: payouts.payArtist sends nothing until then), then their tax information.
  const blocked = !account || accountProblem(account) ? "account" : !tax ? "tax" : null;
  const stats: Stat[] = [
    { label: "Earned so far", value: formatUsd(balance.lifetime), note: "After the platform fee, your half of the card processing fee and any refunds" },
    {
      label: "Waiting to be sent",
      value: formatUsd(balance.waiting),
      note:
        blocked === "account"
          ? account
            ? "A payout to your account didn’t go through: check its details and save them again to receive it"
            : "Add your payout account to receive it"
          : blocked === "tax"
            ? "Add your tax information to receive it"
            : `Each sale is sent once the learner sends its checklist fully ticked, or ${REPORT_HOURS} hours after the sale if they don’t, unless they report a problem. For a live session, the ${REPORT_HOURS} hours start when it ends, and your after-session checklist has to be in too.`,
      tone: blocked && balance.waiting > 0 ? "warn" : undefined,
      href: blocked ? `/studio/payouts?tab=${blocked}` : undefined,
    },
    // What was sent: what was left after Wise's fee is in each payout's row (the user, 2026-12-17: no "by Wise before its fee").
    { label: "Sent to you", value: formatUsd(balance.sent), note: balance.sending > 0 ? `${formatUsd(balance.sending)} more is being sent.` : undefined },
    // Only what they sell: "5 tutorials", not "5 tutorials and 0 live sessions".
    { label: "Sales", value: String(tutorials + sessions), note: `${[tutorials ? plural(tutorials, "tutorial") : "", sessions ? plural(sessions, "live session") : ""].filter(Boolean).join(" and ") || "Tutorials and live sessions"}, not counting refunds` },
  ];

  const problem = account ? accountProblem(account) : null;
  const local = account?.method === "local" && account.currency !== "USD";
  // Shown however things stand: the payment note isn't on this page (the user, 2026-12-17: it's on the overview and Looks).
  const where = !account
    ? {
        line: "Add the account we pay you into: a bank account in your own currency, or a Wise account.",
        cta: "Add your account",
        href: "/studio/payouts?tab=account",
        warn: true,
      }
    : problem
      ? { line: `Your ${inSentence(accountWords(account))} needs your attention before we can send anything more.`, cta: "Fix it", href: "/studio/payouts?tab=account", warn: true }
      : {
          line: local
            ? `Wise changes your earnings into ${currencyPlural(account.currency)} at the mid-market rate and sends them to your ${inSentence(accountWords(account))}. Wise’s fee comes off each payout.`
            : `Wise sends your earnings to your ${inSentence(accountWords(account))}. Wise’s fee comes off each payout.`,
          cta: "Payout settings",
          href: "/studio/payouts",
          warn: false,
        };

  // The history, a row each: a payout with the line that put it back if it didn't reach them, or a card payment or fee.
  type Entry = (typeof ledger)[number];
  type HistoryRow = { key: string; sent: Entry | null; back: Entry | null; line: Entry | null };
  const rows: HistoryRow[] = [];
  const byPayout = new Map<string, HistoryRow>();
  for (const l of ledger) {
    if (l.type === "payout" && l.payout_id) {
      let row = byPayout.get(l.payout_id);
      if (!row) {
        row = { key: l.payout_id, sent: null, back: null, line: null };
        byPayout.set(l.payout_id, row);
        rows.push(row);
      }
      if (Number(l.amount_cents) < 0) row.sent = l;
      else row.back = l;
    } else rows.push({ key: l.id, sent: null, back: null, line: l });
  }

  return (
    <div className="container-page pt-8 md:pt-14">
      <header>
        <h1 className="display display-2 text-ink">Your earnings</h1>
        <p className="lede mt-4 max-w-[40rem]">Sharing your tricks pays. Here’s what you’ve earned, and when each sale is sent to you.</p>
      </header>

      {balance.owed > 0 && (
        <div className="notice notice-warn mt-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p>
            <span className="font-semibold">You owe Blurbule {formatUsd(balance.owed)}.</span> It’s charged to your card on file, or comes off
            your future earnings.
          </p>
          <Link href="/studio/payouts?tab=card#owed" className="link -my-3 py-3 whitespace-nowrap">
            See what you owe
          </Link>
        </div>
      )}

      <Stats items={stats} label="Your earnings in figures" />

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

      <section aria-labelledby="sales-h" className="mt-12 md:mt-14">
        <h2 id="sales-h" className="display display-4 text-ink">
          Your sales
        </h2>
        <p className="mt-1 text-small text-ink-2">Each tutorial sold and live session booked, with when your share is sent. Open one to see its fees.</p>
        <div className="mt-4">
          {sales.length === 0 ? (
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
              footer={sales.length >= SALES_SHOWN ? `Your ${SALES_SHOWN} newest sales.` : `${plural(sales.length, "sale")}, newest first.`}
            >
              {sales.map((s) => {
                const chip = shareChip(s.state, s.status === "refunded" || (s.refunded_cents > 0 && s.refunded_cents >= s.total_cents), shortDate);
                const words = stateWords(s.state, when);
                const share = s.share > 0 ? formatUsd(s.share) : "–";
                const live = s.kind === "live";
                const name = live ? (s.live_title ?? "Live session") : (s.title ?? "Tutorial");
                const f = facts.get(s.id);
                const own = saleLedger.filter((l) => l.payment_id === s.id);
                const earning = own.filter((l) => l.type === "earning").reduce((sum, l) => sum + Number(l.amount_cents), 0);
                // Its price less what came off, when its earning is as its payment says (every sale since fees were
                // itemised), then each change to it the ledger has: GST/HST on our fees, a refund, a bank dispute.
                const shareLines: Line[] = [];
                if (f && earning === Number(f.expert_net_cents) + Number(f.tax_artist_cents)) {
                  shareLines.push({ label: "Your price", cents: Number(f.price_cents) });
                  if (Number(f.tax_artist_cents) > 0) shareLines.push({ label: "GST/HST you charged", note: "Yours to pay to the tax office", cents: Number(f.tax_artist_cents) });
                  shareLines.push({ label: `Platform fee (${ARTIST_SERVICE_PERCENT}%)`, cents: -Number(f.expert_fee_cents) });
                  const card = Number(f.price_cents) - Number(f.expert_fee_cents) - Number(f.expert_net_cents);
                  if (card > 0) shareLines.push({ label: "Payment processing", note: "Your half of the card processing fee", cents: -card });
                } else if (earning) shareLines.push({ label: "Your share of the sale", cents: earning });
                for (const l of own) if (l.type === "reversal") shareLines.push({ label: l.memo, cents: Number(l.amount_cents) });
                shareLines.push({ label: "Your share", cents: s.share, total: true });
                // How it was sent: on its own (Wise's fee is all its own), or in one payout with others.
                const po = f?.payout_id ? salePayouts.get(f.payout_id) : undefined;
                const sentLines: Line[] = [];
                let sentNote = "";
                if (f && Number(f.deducted_cents) > 0) sentLines.push({ label: "Kept for what you owed Blurbule", cents: -Number(f.deducted_cents) });
                if (s.transfer_ref === "debt") sentNote = "All of it went to what you owed Blurbule, so nothing was sent.";
                else if (po && Number(po.sales) > 1) {
                  sentNote = `Sent in one payout of ${formatUsd(po.amount_cents)} with ${plural(Number(po.sales) - 1, "other sale")}${po.sent_at ? `, ${date(po.sent_at)}` : ""}${
                    po.fee_cents !== null ? `. Wise’s fee for that payout was ${formatUsd(po.fee_cents)}.` : "."
                  }`;
                } else if (po) {
                  sentLines.push({ label: po.sent_at ? `Sent by Wise, ${date(po.sent_at)}` : "Being sent by Wise", text: formatUsd(po.amount_cents) });
                  if (po.fee_cents !== null) {
                    sentLines.push({ label: "Wise’s fee", cents: -po.fee_cents });
                    sentLines.push({
                      label: "Left after Wise’s fee",
                      note: po.currency && po.currency !== "USD" && po.rate ? rateWords(po.currency, po.rate) : undefined,
                      text: afterFee({ ...po, fee_cents: po.fee_cents }),
                      total: true,
                    });
                  }
                }
                const charged = own.filter((l) => l.type === "charge");
                return (
                  <li key={s.id}>
                    <details className="group">
                      <summary className={`${OPENER} ${SALES_GRID}`}>
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-ink-2">
                            <span className="sr-only">Date: </span>
                            {date(s.paid_at)}
                          </span>
                          <span className="flex items-center gap-2 font-semibold tabular-nums text-ink @3xl:hidden">
                            <span className="sr-only">Your share: </span>
                            {share}
                            <ChevronDown className={ARROW} />
                          </span>
                        </div>
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="sr-only">Sale: </span>
                          <span className="font-semibold text-ink [overflow-wrap:anywhere]">{name}</span>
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
                        <ChevronDown className={`${ARROW} mt-0.5 hidden @3xl:block`} />
                        <span className="sr-only">: its fees</span>
                      </summary>
                      <div className="mx-4 mb-4 grid gap-6 rounded-[16px] bg-paper-2 p-4 text-small sm:mx-5 sm:p-5 @3xl:grid-cols-2">
                        <Lines title="Your share" lines={shareLines} />
                        <div className="flex min-w-0 flex-col gap-6">
                          {(sentLines.length > 0 || sentNote) && (
                            <Lines title="Your payout" lines={sentLines}>
                              {sentNote && <p className="mt-2 text-ink-2">{sentNote}</p>}
                            </Lines>
                          )}
                          {charged.length > 0 && (
                            <Lines title="Charged to you" lines={charged.map((l) => ({ label: l.memo, cents: Number(l.amount_cents) }))}>
                              <p className="mt-2 text-tag text-ink-2">Charged to your card on file, or taken off your future earnings.</p>
                            </Lines>
                          )}
                          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-tag text-ink-3">
                            <span>Order {orderNumber(s.id)}</span>
                            <Link href={live ? `/sessions/${s.ref_id}` : `/studio/looks/${s.ref_id}`} className="link -my-3 py-3 font-semibold">
                              {live ? "Open the session" : "Open the look"}
                            </Link>
                          </p>
                        </div>
                      </div>
                    </details>
                  </li>
                );
              })}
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
          {rows.length === 0 ? (
            <div className="card p-5 text-ink-2 sm:p-6">Nothing yet. Every payout, card payment and fee shows up here.</div>
          ) : (
            <TableCard
              grid={LEDGER_GRID}
              label="History"
              columns={[{ name: "Date" }, { name: "Type" }, { name: "Details" }, { name: "Amount", end: true }, { name: "" }]}
              footer={ledger.length >= LEDGER_SHOWN ? "The newest payouts, card payments and fees." : "Newest first."}
            >
              {rows.map((r) => {
                // A payout: sent to them, with where it stands and, once Wise has it, its fee and what was left after it.
                const p = r.sent ?? r.back;
                if (p) {
                  const chip = p.po_status ? payoutChip({ status: p.po_status, error: p.po_error, settled_at: p.po_settled_at }) : { text: "Payout back", tone: TONE.wait };
                  const amount = p.po_amount ?? Math.abs(Number(p.amount_cents));
                  const lines: Line[] = [{ label: p.po_sent_at ? `Sent by Wise, ${date(p.po_sent_at)}` : "Sent by Wise", text: formatUsd(amount) }];
                  if (p.po_fee !== null && (p.po_status === "sent" || p.po_status === "paid")) {
                    lines.push({ label: "Wise’s fee", cents: -p.po_fee });
                    lines.push({
                      label: "Left after Wise’s fee",
                      note: p.po_currency && p.po_currency !== "USD" && p.po_rate ? rateWords(p.po_currency, p.po_rate) : undefined,
                      text: afterFee({ currency: p.po_currency, received_amount: p.po_received_amount, received_cents: p.po_received, amount_cents: amount, fee_cents: p.po_fee }),
                      total: true,
                    });
                  }
                  if (r.back) lines.push({ label: `${r.back.memo}, ${date(r.back.created_at)}`, note: "Back in your earnings, to be sent again", text: formatUsd(Number(r.back.amount_cents)) });
                  const covered = paidFor.get(r.key) ?? (p.payment_id ? [`${p.look_title ? `“${p.look_title}”` : "a sale"}, order ${orderNumber(p.payment_id)}`] : []);
                  return (
                    <li key={r.key}>
                      <details className="group">
                        <summary className={`${OPENER} ${LEDGER_GRID}`}>
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-ink-2">
                              <span className="sr-only">Date: </span>
                              {date(p.created_at)}
                            </span>
                            <span className="flex items-center gap-2 tabular-nums text-ink @2xl:hidden">
                              <span className="sr-only">Amount: </span>
                              {formatUsd(amount)}
                              <ChevronDown className={ARROW} />
                            </span>
                          </div>
                          <div>
                            <span className="sr-only">Type: </span>
                            <span className={`rounded-full px-2.5 py-0.5 text-tag font-semibold ${TONE.done}`}>Payout</span>
                          </div>
                          <div className="flex min-w-0 flex-col items-start gap-1 text-ink [overflow-wrap:anywhere]">
                            <span className="sr-only">Details: </span>
                            {r.sent?.memo ?? "A payout"}
                            <span className={`rounded-full px-2.5 py-0.5 text-tag font-semibold ${chip.tone}`}>{chip.text}</span>
                          </div>
                          <div className="hidden text-right tabular-nums text-ink @2xl:block">
                            <span className="sr-only">Amount: </span>
                            {formatUsd(amount)}
                          </div>
                          <ChevronDown className={`${ARROW} mt-0.5 hidden @2xl:block`} />
                          <span className="sr-only">: its fee</span>
                        </summary>
                        <div className="mx-4 mb-4 rounded-[16px] bg-paper-2 p-4 text-small sm:mx-5 sm:p-5">
                          <Lines title="This payout" lines={lines}>
                            {covered.length > 0 && <p className="mt-3 text-tag text-ink-2">For {covered.join("; ")}.</p>}
                          </Lines>
                        </div>
                      </details>
                    </li>
                  );
                }
                // A card payment of what they owed, a fee, or a payout put back from before lines named their payout.
                const l = r.line!;
                const kind =
                  l.type === "charge"
                    ? { text: "Fee", tone: TONE.wait }
                    : PAYOUT_BACK_MEMOS.has(l.memo)
                      ? { text: "Payout back", tone: TONE.wait }
                      : Number(l.amount_cents) < 0
                        ? // Money sent to them before payouts had records of their own: a card payment is always money in
                          // (payments.recordPayout).
                          { text: "Payout", tone: TONE.done }
                        : { text: "Card payment", tone: TONE.off };
                // A payout is shown as the amount sent, like the payouts with records of their own above: not a minus in red.
                const sentOut = kind.text === "Payout";
                const amount = sentOut ? -Number(l.amount_cents) : Number(l.amount_cents);
                const red = amount < 0 && !sentOut;
                return (
                  <li key={r.key} className={`${TABLE_ROW} ${LEDGER_GRID}`}>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-ink-2">
                        <span className="sr-only">Date: </span>
                        {date(l.created_at)}
                      </span>
                      <span className={`tabular-nums @2xl:hidden ${red ? "text-danger" : "text-ink"}`}>
                        <span className="sr-only">Amount: </span>
                        {money(amount)}
                      </span>
                    </div>
                    <div>
                      <span className="sr-only">Type: </span>
                      <span className={`rounded-full px-2.5 py-0.5 text-tag font-semibold ${kind.tone}`}>{kind.text}</span>
                    </div>
                    <div className="min-w-0 text-ink [overflow-wrap:anywhere]">
                      <span className="sr-only">Details: </span>
                      {l.memo}
                      {/* A fee names the learner, not always the look: which sale it was, underneath. */}
                      {l.look_title && !l.memo.includes(l.look_title) && <span className="mt-0.5 block text-tag text-ink-2">“{l.look_title}”</span>}
                      {/* The sale it's about, by the number the learner and our team see too; or a card payment's own, as on its
                          receipt email. */}
                      {l.payment_id && <span className="mt-0.5 block text-tag text-ink-3">Order {orderNumber(l.payment_id)}</span>}
                    </div>
                    <div className={`hidden text-right tabular-nums @2xl:block ${red ? "text-danger" : "text-ink"}`}>
                      <span className="sr-only">Amount: </span>
                      {money(amount)}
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
