import "server-only";
import type { User } from "@/lib/auth";
import { all } from "@/lib/db";
import { expertBalance } from "@/lib/payments";
import { settleBookings } from "@/lib/bookings";
import { accountProblem, accountWords, inSentence, payoutAccount } from "@/lib/payout-account";
import { HELD_WORDS, STOPPED_WORDS, saleStates, type Payout, type ShareState } from "@/lib/payouts";
import { currencyPlural, formatMoney, rateWords } from "@/lib/payout-routes";
import { shareWords } from "@/lib/share-words";
import { taxReady } from "@/lib/tax";
import { formatUsd, paidPercent } from "@/lib/money";
import { REPORT_HOURS } from "@/lib/booking-rules";
import { LIVE_SOLD_STATUSES } from "@/lib/admin-people";
import { formatWhen } from "@/components/ui";
import { orderNumber } from "@/lib/order-number";
import { signedUsd, type FeeLine } from "@/components/FeeRows";
import { showsCard, showsPaying, type FeesShown, type OverviewLink } from "@/lib/studio-overview";

/*
 * What an artist has earned and where each sale's share stands (the user, 2026-12-12): the site's Earnings page
 * (studio/earnings) and the iPhone app's Earnings tab (api/app/studio/earnings) both show this, in the same words. The
 * figures, where the money goes, then one row per sale, named after its look ("Soft Glam"), with when its share is sent
 * and its fees (the user, 2026-12-17: the platform fee, the card processing, GST/HST, and Wise's fee on its payout), all
 * read from the sale's payment, its ledger lines and its payout, nothing worked out anew. Each share is sent by Wise once
 * the learner sends its checklist with everything ticked, or 72 hours after the sale at the latest (for a live session,
 * after it ends and once its after-session checklist is in too) unless the learner reports a problem, to the account on
 * the Payouts page. The history has the rest, one row each: every payout, with Wise's fee and what was left after it,
 * card payments and fees.
 */

export const SALES_SHOWN = 40;
export const LEDGER_SHOWN = 100;

/** A chip's colour, by what it means (components/FeeRows.tsx CHIP_TONE): waiting, on its way, done, nothing to do, or failed. */
export type ChipTone = "wait" | "soon" | "done" | "off" | "bad";
export type EarningsChip = { text: string; tone: ChipTone };

/**
 * Where a sale's share stands, in two or three words (the sentence under it says the rest: share-words.ts). Once Wise has
 * it, the day it was sent (the user, 2026-12-17: "describe when payment is sent, not when it arrives").
 */
function shareChip(s: ShareState, refunded: boolean, date: (iso: string) => string): EarningsChip {
  switch (s.kind) {
    case "session":
      return { text: "After the session", tone: "soon" };
    case "window":
      return { text: `Sends ${date(s.until)}`, tone: "soon" };
    case "held":
      if (s.why === "checklist") return { text: "Needs your checklist", tone: "wait" };
      if (s.why === "fix") return { text: "Fix requested", tone: "wait" };
      if (s.why === "apple") return { text: "Waiting for Apple", tone: "wait" };
      return { text: "On hold", tone: "wait" };
    case "account":
      return { text: s.problem ? "Check your payout account" : "Needs your payout account", tone: "wait" };
    case "tax":
      return { text: "Needs your tax information", tone: "wait" };
    case "small":
      return { text: "With your next payout", tone: "soon" };
    case "ready":
      return { text: "Sending soon", tone: "soon" };
    case "debt":
      return { text: "Paid what you owed", tone: "off" };
    case "given-up":
      return { text: "Given up", tone: "off" };
    case "sent":
      if (s.held) return { text: "On hold", tone: "wait" };
      if (s.status === "failed" || s.status === "returned") return { text: "Trying again", tone: "wait" };
      if (s.status === "sending") return { text: "Sending now", tone: "soon" };
      return { text: s.at ? `Sent ${date(s.at)}` : "Sent", tone: "done" };
    default:
      return { text: refunded ? "Refunded" : "Nothing to send", tone: "off" };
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
function payoutChip(p: Pick<Payout, "status" | "error" | "settled_at">): EarningsChip {
  if (p.error === STOPPED_WORDS) return { text: "Stopped", tone: "off" };
  if (p.error === HELD_WORDS && !p.settled_at) return { text: "On hold", tone: "wait" };
  if (p.status === "failed" && !p.settled_at) return { text: "Trying again", tone: "wait" };
  if (p.status === "failed") return { text: "Didn’t go through", tone: "bad" };
  if (p.status === "returned") return { text: "Sent back", tone: "bad" };
  if (p.status === "sending") return { text: "Sending now", tone: "soon" };
  return { text: "Sent", tone: "done" };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** One of the figures: what it is, the sum or count, a line of context, and where to act on it. */
export type EarningsStat = { label: string; value: string; note?: string; warn: boolean; href?: string };

export type EarningsSale = {
  id: string;
  /** "Dec 12, 2026" */
  date: string;
  /** Its look's name ("Soft Glam"), or "Live session" or "Tutorial" without one. */
  name: string;
  /** "Tutorial, bought by Priya" or "Live session with Priya, Fri, Dec 18" */
  about: string;
  chip: EarningsChip;
  /** The sentence under the chip, or "". */
  words: string;
  /** Their share, or "–" when there's none. */
  share: string;
  shareLines: FeeLine[];
  /** How it was sent, if it was: lines, or a sentence (sent with others, or all of it went to what they owed). */
  payoutLines: FeeLine[];
  payoutNote: string;
  /** Anything charged to them for it (a bank dispute's fee), with what happens to it. */
  charged: FeeLine[];
  chargedNote: string;
  /** "Order 4F2K-9QX7" */
  order: string;
  open: OverviewLink;
};

export type EarningsHistoryRow =
  | {
      kind: "payout";
      key: string;
      date: string;
      amount: string;
      /** The payout's own line ("Payout to your bank account"), or "A payout". */
      memo: string;
      chip: EarningsChip;
      lines: FeeLine[];
      /** The sales it paid for: "“Soft Glam”, order 4F2K-9QX7". */
      covered: string[];
    }
  | {
      kind: "line";
      key: string;
      date: string;
      /** A fee, a card payment, a payout from before payouts had records of their own, or one put back. */
      type: EarningsChip;
      memo: string;
      /** The look it's about, when the line doesn't name it. */
      look: string | null;
      order: string | null;
      amount: string;
      red: boolean;
    };

export type StudioEarnings = {
  /** What they owe Blurbule, while they owe something. */
  owed: { amount: string; text: string; link: OverviewLink | null } | null;
  stats: EarningsStat[];
  where: { line: string; cta: string; href: string; warn: boolean };
  sales: EarningsSale[];
  salesFooter: string;
  history: EarningsHistoryRow[];
  historyFooter: string;
};

/**
 * Everything on the Earnings page. `fees`: where it's shown (studio-overview.FeesShown). The iPhone app in Canada says
 * what's owed is charged to the card on file, without the way to What you owe on the site; anywhere else outside the US,
 * the app may not mention paying Blurbule outside it, so what's owed is only said to come off their future earnings
 * there, without the card on file or the way to pay it.
 */
export async function studioEarnings(user: Pick<User, "id" | "timezone">, fees: FeesShown = "site"): Promise<StudioEarnings> {
  const card = showsCard(fees);
  await settleBookings();
  const balance = await expertBalance(user.id);
  const account = await payoutAccount(user.id);
  const tax = await taxReady(user.id);
  const states = await saleStates(user.id, SALES_SHOWN);

  // Each sale's fees, from its payment (its price and what came off it: lib/money.ts splitFees), its ledger lines (its
  // share, GST/HST on our fees, anything taken back or charged) and its payout (Wise's fee).
  const ids = states.map((s) => s.id);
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
  const stats: EarningsStat[] = [
    { label: "Earned so far", value: formatUsd(balance.lifetime), note: "After our fees and any refunds", warn: false },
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
      warn: !!blocked && balance.waiting > 0,
      href: blocked ? `/studio/payouts?tab=${blocked}` : undefined,
    },
    // What was sent: what was left after Wise's fee is in each payout's row (the user, 2026-12-17: no "by Wise before its fee").
    { label: "Sent to you", value: formatUsd(balance.sent), note: balance.sending > 0 ? `${formatUsd(balance.sending)} more is being sent.` : undefined, warn: false },
    // Only what they sell: "5 tutorials", not "5 tutorials and 0 live sessions".
    {
      label: "Sales",
      value: String(tutorials + sessions),
      note: `${[tutorials ? plural(tutorials, "tutorial") : "", sessions ? plural(sessions, "live session") : ""].filter(Boolean).join(" and ") || "Tutorials and live sessions"}, not counting refunds`,
      warn: false,
    },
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

  const sales: EarningsSale[] = states.map((s) => {
    const chip = shareChip(s.state, s.status === "refunded" || (s.refunded_cents > 0 && s.refunded_cents >= s.total_cents), shortDate);
    const live = s.kind === "live";
    const f = facts.get(s.id);
    const own = saleLedger.filter((l) => l.payment_id === s.id);
    const earning = own.filter((l) => l.type === "earning").reduce((sum, l) => sum + Number(l.amount_cents), 0);
    // Its price less what came off, when its earning is as its payment says (every sale since fees were itemised), then
    // each change to it the ledger has: GST/HST on our fees, a refund, a bank dispute.
    const shareLines: FeeLine[] = [];
    if (f && earning === Number(f.expert_net_cents) + Number(f.tax_artist_cents)) {
      shareLines.push({ label: "Your price", cents: Number(f.price_cents) });
      if (Number(f.tax_artist_cents) > 0) shareLines.push({ label: "GST/HST you charged", note: "Yours to pay to the tax office", cents: Number(f.tax_artist_cents) });
      shareLines.push({ label: `Platform fee (${paidPercent(Number(f.expert_fee_cents), Number(f.price_cents))}%)`, cents: -Number(f.expert_fee_cents) });
      const cardCents = Number(f.price_cents) - Number(f.expert_fee_cents) - Number(f.expert_net_cents);
      // None on a sale since 2026-12-31 (the learner pays all of the card fee); one before keeps the half it was sold with.
      if (cardCents > 0) shareLines.push({ label: "Payment processing", note: "Your half of the card processing fee", cents: -cardCents });
    } else if (earning) shareLines.push({ label: "Your share of the sale", cents: earning });
    for (const l of own) if (l.type === "reversal") shareLines.push({ label: l.memo, cents: Number(l.amount_cents) });
    shareLines.push({ label: "Your share", cents: s.share, total: true });
    // How it was sent: on its own (Wise's fee is all its own), or in one payout with others.
    const po = f?.payout_id ? salePayouts.get(f.payout_id) : undefined;
    const payoutLines: FeeLine[] = [];
    let payoutNote = "";
    if (f && Number(f.deducted_cents) > 0) payoutLines.push({ label: "Kept for what you owed Blurbule", cents: -Number(f.deducted_cents) });
    if (s.transfer_ref === "debt") payoutNote = "All of it went to what you owed Blurbule, so nothing was sent.";
    else if (po && Number(po.sales) > 1) {
      payoutNote = `Sent in one payout of ${formatUsd(po.amount_cents)} with ${plural(Number(po.sales) - 1, "other sale")}${po.sent_at ? `, ${date(po.sent_at)}` : ""}${
        po.fee_cents !== null ? `. Wise’s fee for that payout was ${formatUsd(po.fee_cents)}.` : "."
      }`;
    } else if (po) {
      payoutLines.push({ label: po.sent_at ? `Sent by Wise, ${date(po.sent_at)}` : "Being sent by Wise", text: formatUsd(po.amount_cents) });
      if (po.fee_cents !== null) {
        payoutLines.push({ label: "Wise’s fee", cents: -po.fee_cents });
        payoutLines.push({
          label: "Left after Wise’s fee",
          note: po.currency && po.currency !== "USD" && po.rate ? rateWords(po.currency, po.rate) : undefined,
          text: afterFee({ ...po, fee_cents: po.fee_cents }),
          total: true,
        });
      }
    }
    const charged = own.filter((l) => l.type === "charge").map((l) => ({ label: l.memo, cents: Number(l.amount_cents) }));
    return {
      id: s.id,
      date: date(s.paid_at),
      name: live ? (s.live_title ?? "Live session") : (s.title ?? "Tutorial"),
      about: live ? `Live session with ${s.learner}${s.session_at ? `, ${sessionDay(s.session_at)}` : ""}` : `Tutorial, bought by ${s.learner}`,
      chip,
      words: stateWords(s.state, when),
      share: s.share > 0 ? formatUsd(s.share) : "–",
      shareLines,
      payoutLines,
      payoutNote,
      charged,
      chargedNote: card ? "Charged to your card on file, or taken off your future earnings." : "Taken off your future earnings.",
      order: `Order ${orderNumber(s.id)}`,
      open: live ? { href: `/sessions/${s.ref_id}`, label: "Open the session" } : { href: `/studio/looks/${s.ref_id}`, label: "Open the look" },
    };
  });

  // The history, a row each: a payout with the line that put it back if it didn't reach them, or a card payment or fee.
  type Entry = (typeof ledger)[number];
  type Grouped = { key: string; sent: Entry | null; back: Entry | null; line: Entry | null };
  const grouped: Grouped[] = [];
  const byPayout = new Map<string, Grouped>();
  for (const l of ledger) {
    if (l.type === "payout" && l.payout_id) {
      let row = byPayout.get(l.payout_id);
      if (!row) {
        row = { key: l.payout_id, sent: null, back: null, line: null };
        byPayout.set(l.payout_id, row);
        grouped.push(row);
      }
      if (Number(l.amount_cents) < 0) row.sent = l;
      else row.back = l;
    } else grouped.push({ key: l.id, sent: null, back: null, line: l });
  }
  const history: EarningsHistoryRow[] = grouped.map((r) => {
    // A payout: sent to them, with where it stands and, once Wise has it, its fee and what was left after it.
    const p = r.sent ?? r.back;
    if (p) {
      const chip: EarningsChip = p.po_status ? payoutChip({ status: p.po_status, error: p.po_error, settled_at: p.po_settled_at }) : { text: "Payout back", tone: "wait" };
      const amount = p.po_amount ?? Math.abs(Number(p.amount_cents));
      const lines: FeeLine[] = [{ label: p.po_sent_at ? `Sent by Wise, ${date(p.po_sent_at)}` : "Sent by Wise", text: formatUsd(amount) }];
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
      return { kind: "payout", key: r.key, date: date(p.created_at), amount: formatUsd(amount), memo: r.sent?.memo ?? "A payout", chip, lines, covered };
    }
    // A card payment of what they owed, a fee, or a payout put back from before lines named their payout.
    const l = r.line!;
    const type: EarningsChip =
      l.type === "charge"
        ? { text: "Fee", tone: "wait" }
        : PAYOUT_BACK_MEMOS.has(l.memo)
          ? { text: "Payout back", tone: "wait" }
          : Number(l.amount_cents) < 0
            ? // Money sent to them before payouts had records of their own: a card payment is always money in
              // (payments.recordPayout).
              { text: "Payout", tone: "done" }
            : { text: "Card payment", tone: "off" };
    // A payout is shown as the amount sent, like the payouts with records of their own above: not a minus in red.
    const sentOut = type.text === "Payout";
    const amount = sentOut ? -Number(l.amount_cents) : Number(l.amount_cents);
    return {
      kind: "line",
      key: r.key,
      date: date(l.created_at),
      type,
      memo: l.memo,
      // A fee names the learner, not always the look: which sale it was, underneath.
      look: l.look_title && !l.memo.includes(l.look_title) ? l.look_title : null,
      // The sale it's about, by the number the learner and our team see too; or a card payment's own, as on its receipt email.
      order: l.payment_id ? `Order ${orderNumber(l.payment_id)}` : null,
      amount: signedUsd(amount),
      red: amount < 0 && !sentOut,
    };
  });

  return {
    owed:
      balance.owed > 0
        ? card
          ? { amount: formatUsd(balance.owed), text: "It’s charged to your card on file, or comes off your future earnings.", link: showsPaying(fees) ? { href: "/studio/payouts?tab=card#owed", label: "See what you owe" } : null }
          : { amount: formatUsd(balance.owed), text: "It comes off your future earnings.", link: null }
        : null,
    stats,
    where,
    sales,
    salesFooter: states.length >= SALES_SHOWN ? `Your ${SALES_SHOWN} newest sales.` : `${plural(states.length, "sale")}, newest first.`,
    history,
    historyFooter: ledger.length >= LEDGER_SHOWN ? "The newest payouts, card payments and fees." : "Newest first.",
  };
}
