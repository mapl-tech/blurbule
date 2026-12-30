import { all, one } from "@/lib/db";
import { itemised } from "@/lib/money";
import { receiptTax } from "@/lib/sales-tax";

/**
 * What a learner has paid for: tutorials they unlocked and live sessions they booked, newest first, with the amounts
 * reserved on their card for a session the artist hasn't confirmed yet, and those released because it wasn't booked
 * (the user, 2026-12-15: every order recorded, "including orders where money is held but not transferred"), and what
 * they paid Blurbule after a bank dispute that was their fault (payments.createSettlement). An unfinished checkout isn't
 * a payment.
 */
export type LearnerPayment = {
  id: string;
  /** "settle": what they owed Blurbule after a bank dispute, paid. */
  kind: "video" | "live" | "settle";
  ref_id: string;
  price_cents: number;
  user_fee_cents: number;
  total_cents: number;
  refunded_cents: number;
  status: "paid" | "refunded" | "authorized" | "released";
  provider: string;
  paid_at: string | null;
  /** When the card was reserved for a session waiting for the artist, and when that was let go, if it was. */
  authorized_at: string | null;
  released_at: string | null;
  created_at: string;
  refunded_at: string | null;
  artist: string;
  /** The look's title as it was at checkout (lib/snapshots.ts), else as it is now. */
  look_title: string | null;
  /** The look as it was at checkout (lib/snapshots.ts): null for payments from before versions were kept. */
  snapshot_id: string | null;
  session_starts: string | null;
  session_minutes: number | null;
  /** What their bank took back when they disputed it (disputes Blurbule lost), and 1 while a dispute is still open. */
  bank_taken_cents: number;
  bank_disputing: number;
  /** Its taxes, for its cost lines (receiptTax): ours with the province's own part of it, and a registered artist's own. */
  tax_cents: number;
  tax_artist_cents: number;
  tax_province: string | null;
  ptax_cents: number;
  ptax_name: string | null;
  /** A refund Stripe hasn't taken yet (payments.refundPayment), tried again until it goes through: how much. */
  refund_due_cents: number | null;
  /** Bought in the iPhone app (provider "apple"): what they paid Apple, in thousandths of `apple_currency`, before Apple's taxes. */
  apple_currency: string | null;
  apple_price_milli: number | null;
};

const SQL = `SELECT p.id, p.kind, p.ref_id, p.price_cents, p.user_fee_cents, p.total_cents, p.refunded_cents, p.status,
                    p.provider, p.paid_at, p.authorized_at, p.released_at, p.created_at, p.refunded_at, u.display_name AS artist,
                    COALESCE(s.title, l.title) AS look_title, p.snapshot_id, b.starts_at AS session_starts, b.minutes AS session_minutes,
                    COALESCE((SELECT SUM(d.amount_cents) FROM disputes d WHERE d.payment_id = p.id AND d.outcome = 'lost'), 0) AS bank_taken_cents,
                    EXISTS (SELECT 1 FROM disputes d WHERE d.payment_id = p.id AND d.outcome IS NULL AND d.status IN ('needs_response', 'under_review')) AS bank_disputing,
                    p.tax_cents, p.tax_artist_cents, p.tax_province, p.ptax_cents, p.ptax_name, p.apple_currency, p.apple_price_milli,
                    (SELECT COALESCE(r.amount_cents, p.total_cents - p.refunded_cents) FROM refund_retries r
                      WHERE r.payment_id = p.id AND r.done_at IS NULL ORDER BY r.created_at LIMIT 1) AS refund_due_cents
               FROM payments p
               JOIN users u ON u.id = p.expert_id
               LEFT JOIN bookings b ON p.kind = 'live' AND b.id = p.ref_id
               LEFT JOIN looks l ON l.id = CASE WHEN p.kind = 'video' THEN p.ref_id ELSE b.look_id END
               LEFT JOIN look_snapshots s ON s.id = COALESCE(p.snapshot_id, b.snapshot_id)
              WHERE p.user_id = ? AND (p.kind IN ('video', 'live') OR (p.kind = 'settle' AND p.settle_side = 'learner'))`;

export async function learnerPayments(userId: string, limit = 500): Promise<LearnerPayment[]> {
  return await all<LearnerPayment>(
    `${SQL} AND p.status IN ('paid', 'refunded', 'authorized', 'released') ORDER BY ${paymentDaySql} DESC LIMIT ?`,
    userId,
    limit,
  );
}

/** A receipt: only for money that was really taken (paid, or paid and refunded). */
export async function learnerPayment(userId: string, id: string): Promise<LearnerPayment | undefined> {
  return await one<LearnerPayment>(`${SQL} AND p.status IN ('paid', 'refunded') AND p.id = ?`, userId, id);
}

const paymentDaySql = "COALESCE(p.paid_at, p.authorized_at, p.created_at)";

/** Whether money was taken, so it has a receipt and counts in what they've paid. */
export const wasCharged = (p: Pick<LearnerPayment, "status">) => p.status === "paid" || p.status === "refunded";

/** The day it was paid, or reserved. */
export const paymentDay = (p: Pick<LearnerPayment, "paid_at" | "authorized_at" | "created_at">) => p.paid_at ?? p.authorized_at ?? p.created_at;

/** Its receipt, once money was taken; else the session it's for, which says what's reserved or released. */
export const paymentLink = (p: Pick<LearnerPayment, "id" | "status" | "ref_id">) => (wasCharged(p) ? `/payments/${p.id}` : `/sessions/${p.ref_id}`);

/** What was bought: the look's title, a tutorial or a live session of it (sessions are booked per look); or what they owed. */
export const paymentWhat = (p: LearnerPayment) =>
  p.kind === "settle" ? "What you owed Blurbule" : (p.look_title ?? (p.kind === "video" ? "A tutorial" : "Live session"));

/** Who it was paid to, and when: "Tutorial with Amara, paid Dec 8, 2026". */
export const paymentLine = (p: LearnerPayment, timezone: string) =>
  p.kind === "settle"
    ? `To Blurbule, paid ${formatDay(paymentDay(p), timezone)}`
    : `${p.kind === "video" ? "Tutorial" : "Live session"} with ${p.artist}, ${wasCharged(p) ? "paid" : "reserved"} ${formatDay(paymentDay(p), timezone)}`;

/**
 * Paid, or how much came back (`back`): all of it (an artist's cancel), or part (a learner's early cancel, less the fee),
 * or what their bank took back after they disputed it. Or reserved on the card and not charged, or released without being
 * charged.
 */
export function paymentState(p: LearnerPayment): { label: string; refunded: boolean; back: number } {
  if (p.status === "authorized") return { label: "Reserved, not charged", refunded: false, back: 0 };
  if (p.status === "released") return { label: "Released, not charged", refunded: false, back: 0 };
  if (p.bank_taken_cents > 0) return { label: "Taken back by your bank", refunded: true, back: p.bank_taken_cents };
  if (p.refunded_cents >= p.total_cents && p.refunded_cents > 0) return { label: "Refunded", refunded: true, back: p.refunded_cents };
  if (p.refunded_cents > 0) return { label: "Part refunded", refunded: true, back: p.refunded_cents };
  if (p.bank_disputing) return { label: "Disputed with your bank", refunded: false, back: 0 };
  return { label: "Paid", refunded: false, back: 0 };
}

/** One line of what a payment cost (components/FeeRows.tsx FeeLines): what it is, its amount, and a total last. `text`: words or another currency in place of the amount. */
export type CostLine = { label: string; cents: number; text?: string; note?: string; total?: boolean };

/** Bought in the iPhone app, through Apple (lib/app-tutorials.ts). */
export const boughtInApp = (p: Pick<LearnerPayment, "provider">) => p.provider === "apple";

/** What they paid Apple for it, in the currency Apple charged ("$27.00", "CA$36.99"), before any taxes Apple added. */
export function applePaid(p: Pick<LearnerPayment, "apple_currency" | "apple_price_milli" | "total_cents">, milli = p.apple_price_milli): string {
  if (milli === null || !p.apple_currency) return formatUsdCents(p.total_cents);
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: p.apple_currency }).format(milli / 1000);
  } catch {
    return formatUsdCents(p.total_cents);
  }
}
const formatUsdCents = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

/**
 * What a payment cost, itemised as checkout itemised it (checkout/[id]: the price, the platform and processing fees, a
 * subtotal, the taxes, the total), or what they owed Blurbule and the card fee added; for its row on Payments (the user,
 * 2026-12-19: "the payments on the learner profile should drop down and exapnd the cost breakdown like earnings in the
 * arrtist profile"). A session waiting for the artist says it's charged once they confirm; one let go, that it never was.
 */
export function costLines(p: LearnerPayment): CostLine[] {
  const fees = Math.max(0, p.total_cents - p.tax_cents - p.tax_artist_cents - p.price_cents);
  const total: CostLine = {
    label: wasCharged(p) ? "You paid" : p.status === "authorized" ? `Total, charged once ${p.artist} confirms` : "Total, never charged",
    cents: p.total_cents,
    total: true,
  };
  if (p.kind === "settle") return [{ label: "What you owed", cents: p.price_cents }, ...(fees > 0 ? [{ label: "Card processing fee", cents: fees }] : []), total];
  // Bought in the iPhone app: Apple charged it, in their own currency, and adds any taxes itself (its receipt has them).
  if (boughtInApp(p)) {
    const paid = applePaid(p);
    return [
      { label: "Tutorial, in the Blurbule app", cents: p.total_cents, text: paid },
      { label: "Any applicable taxes", cents: 0, text: "Added by Apple" },
      { label: "You paid Apple, before taxes", cents: p.total_cents, text: paid, total: true },
    ];
  }
  // A registered artist's own GST/HST on their price, then ours on our fees, then the province's own (lib/sales-tax.ts).
  const tax = receiptTax(p);
  const taxes: CostLine[] = tax
    ? [
        ...(tax.artistTaxCents > 0 ? [{ label: `${p.artist}’s ${tax.label}`, cents: tax.artistTaxCents }] : []),
        ...(tax.taxCents > 0 ? [{ label: tax.label, cents: tax.taxCents }] : []),
        ...(tax.provincial ? [{ label: tax.provincial.label, cents: tax.provincial.cents }] : []),
      ]
    : [];
  // At the price they were shown, then the card processing fee (money.itemised; older payments keep their own lines).
  const sold = itemised(p);
  return [
    { label: p.kind === "video" ? "Tutorial" : "Live session", cents: sold.itemCents },
    ...(sold.feeCents > 0 ? [{ label: sold.feeLabel, cents: sold.feeCents }] : []),
    { label: "Subtotal", cents: sold.subtotalCents },
    ...(taxes.length ? taxes : [{ label: "Taxes", cents: 0 }]),
    total,
  ];
}

/** What came back of a payment, refunded to their card or taken back by their bank, and what they paid in the end; none when nothing did. */
export function backLines(p: LearnerPayment, timezone: string): CostLine[] {
  if (!wasCharged(p) || (p.refunded_cents <= 0 && p.bank_taken_cents <= 0)) return [];
  // Apple refunds all of it, with its taxes.
  if (boughtInApp(p)) return [{ label: "Refunded by Apple", note: p.refunded_at ? formatDay(p.refunded_at, timezone) : undefined, cents: -p.refunded_cents, text: `−${applePaid(p)}` }];
  return [
    ...(p.refunded_cents > 0
      ? [{ label: "Refunded to your card", note: p.refunded_at ? formatDay(p.refunded_at, timezone) : undefined, cents: -p.refunded_cents }]
      : []),
    ...(p.bank_taken_cents > 0 ? [{ label: "Taken back by your bank", cents: -p.bank_taken_cents }] : []),
    { label: "You paid in the end", cents: p.total_cents - p.refunded_cents - p.bank_taken_cents, total: true },
  ];
}

/** What they've paid in all, after refunds and what their bank took back. */
// In US dollars: what they paid Apple in another currency (in the app, in Canada) isn't added in.
export const paidSoFar = (payments: LearnerPayment[]) =>
  payments.filter((p) => wasCharged(p) && (!boughtInApp(p) || p.apple_currency === "USD")).reduce((n, p) => n + p.total_cents - p.refunded_cents - p.bank_taken_cents, 0);

/** Where the thing bought lives: the tutorial's page, or the session's (nothing, for what they owed). */
export const paymentHref = (p: LearnerPayment) => (p.kind === "video" ? `/looks/${p.ref_id}` : p.kind === "live" ? `/sessions/${p.ref_id}` : null);

/** A payment's day in the reader's own time zone: "Dec 8, 2026". */
export const formatDay = (iso: string, timezone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));
