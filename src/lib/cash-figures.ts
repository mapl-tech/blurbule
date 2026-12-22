import "server-only";
import { one } from "./db";
import { formatUsd } from "./money";

/**
 * gstHst: the GST/HST in the money that came in (lib/sales-tax.ts), owed to the Canada Revenue Agency, not Blurbule's: what
 * learners paid in it less what went back with refunds, what came off artists' shares for it on our fees (while the
 * sale stands, so not on one refunded in full), and what artists were charged for it on a cancellation or no-show fee
 * (counted with the session's payment, as the payments table shows it).
 */
export type Figures = {
  collected: number; debts: number; card: number; refunded: number; artists: number; payouts: number; payoutFees: number; payoutsN: number; sales: number; kept: number; gstHst: number;
  /** Look spots artists paid for by card (lib/look-spots.ts): their price, which Blurbule keeps, and how many payments. */
  spots: number; spotsN: number;
  /** Our team's checks of tutorials, paid for by their artists (lib/look-checks.ts): their price and how many payments. */
  checks: number; checksN: number;
};

/** The money that moved between two moments: the Cash flow tab's figures, and the Overview's, so the two always agree. */
export async function cashFigures(from: string, to: string): Promise<Figures> {
  // Look spots (kind 'spots'): the price is Blurbule's, the GST/HST on it the CRA's, and the card fee on top pays for
  // the card payment, as with a debt paid back. Our checks of tutorials (kind 'check') are paid for the same way.
  const pay = (await one<{
    collected: number; sales: number; card: number; debts: number; debtCard: number; debtTax: number; spots: number; spotsN: number; spotsTax: number; spotsCard: number;
    checks: number; checksN: number; checksTax: number; checksCard: number;
  }>(
    `SELECT COALESCE(SUM(CASE WHEN kind IN ('video','live') THEN total_cents END), 0) AS collected,
            COUNT(CASE WHEN kind IN ('video','live') THEN 1 END) AS sales,
            COALESCE(SUM(CASE WHEN kind IN ('video','live') THEN total_cents - tax_cents - tax_artist_cents - user_fee_cents - expert_fee_cents - expert_net_cents END), 0) AS card,
            COALESCE(SUM(CASE WHEN kind = 'settle' THEN price_cents END), 0) AS debts,
            COALESCE(SUM(CASE WHEN kind = 'settle' THEN total_cents - price_cents - tax_cents END), 0) AS "debtCard",
            COALESCE(SUM(CASE WHEN kind = 'settle' THEN tax_cents END), 0) AS "debtTax",
            COALESCE(SUM(CASE WHEN kind = 'spots' THEN price_cents END), 0) AS spots,
            COUNT(CASE WHEN kind = 'spots' THEN 1 END) AS "spotsN",
            COALESCE(SUM(CASE WHEN kind = 'spots' THEN tax_cents END), 0) AS "spotsTax",
            COALESCE(SUM(CASE WHEN kind = 'spots' THEN total_cents - price_cents - tax_cents END), 0) AS "spotsCard",
            COALESCE(SUM(CASE WHEN kind = 'check' THEN price_cents END), 0) AS checks,
            COUNT(CASE WHEN kind = 'check' THEN 1 END) AS "checksN",
            COALESCE(SUM(CASE WHEN kind = 'check' THEN tax_cents END), 0) AS "checksTax",
            COALESCE(SUM(CASE WHEN kind = 'check' THEN total_cents - price_cents - tax_cents END), 0) AS "checksCard"
       FROM payments WHERE status IN ('paid','refunded') AND paid_at >= ? AND paid_at < ?`,
    from,
    to,
  ))!;
  // Refunds and artists' shares are counted with the payment they belong to, so the figures, the months and the
  // payments table always add up the same.
  const inRange = "SELECT id FROM payments WHERE kind IN ('video','live') AND status IN ('paid','refunded') AND paid_at >= ?1 AND paid_at < ?2";
  const refunded = (await one<{ c: number }>(`SELECT COALESCE(SUM(refunded_cents), 0) AS c FROM payments WHERE id IN (${inRange})`, from, to))!.c;
  // What artists earned on them, less what was taken back (a refund, a learner's no-show).
  const artists = (await one<{ c: number }>(`SELECT COALESCE(SUM(amount_cents), 0) AS c FROM ledger WHERE type IN ('earning','reversal') AND payment_id IN (${inRange})`, from, to))!.c;
  const po = (await one<{ c: number; f: number; n: number }>(
    "SELECT COALESCE(SUM(amount_cents), 0) AS c, COALESCE(SUM(fee_cents), 0) AS f, COUNT(*) AS n FROM payouts WHERE status IN ('sending','sent','paid') AND sent_at >= ? AND sent_at < ?",
    from,
    to,
  ))!;
  // The last line: GST/HST on look spots owed (a renewal the card didn't pay), counted when charged, as the tax reports do.
  const tax = (await one<{ paid: number; back: number; fees: number }>(
    `SELECT (SELECT COALESCE(SUM(tax_cents), 0) FROM payments WHERE id IN (${inRange})) AS paid,
            (SELECT COALESCE(SUM(tax_cents), 0) FROM refunds WHERE payment_id IN (${inRange})) AS back,
            (SELECT COALESCE(SUM(-g.amount_cents), 0) FROM ledger g WHERE g.charge_key LIKE 'gst-fee:%' AND g.payment_id IN (${inRange})
               AND (SELECT COALESCE(SUM(l.amount_cents), 0) FROM ledger l WHERE l.payment_id = g.payment_id AND l.type IN ('earning','reversal')) > 0)
            + (SELECT COALESCE(SUM(-g.amount_cents), 0) FROM ledger g WHERE g.charge_key LIKE 'gst-charge:%' AND g.payment_id IN (${inRange}))
            + (SELECT COALESCE(SUM(-g.amount_cents), 0) FROM ledger g WHERE g.charge_key LIKE 'gst-charge:spots:%' AND g.payment_id IS NULL AND g.created_at >= ?1 AND g.created_at < ?2) AS fees`,
    from,
    to,
  ))!;
  const gstHst = Number(tax.paid) - Number(tax.back) + Number(tax.fees) + Number(pay.spotsTax) + Number(pay.checksTax) + Number(pay.debtTax);
  const card = Math.max(0, pay.card) + Math.max(0, pay.debtCard) + Math.max(0, pay.spotsCard) + Math.max(0, pay.checksCard);
  // A debt paid back comes in whole, its card fee with it (the artist pays it on top), and the fee is in `card`: so
  // what's kept counts the whole payment, or the fee would come off twice (the payments table's rows add up the same).
  // Look spots the same: their price, GST/HST and card fee all come in, and the last two go out again.
  const spotsIn = Number(pay.spots) + Number(pay.spotsTax) + Math.max(0, pay.spotsCard);
  const checksIn = Number(pay.checks) + Number(pay.checksTax) + Math.max(0, pay.checksCard);
  const kept = pay.collected + pay.debts + Math.max(0, pay.debtCard) + Number(pay.debtTax) + spotsIn + checksIn - card - refunded - artists - gstHst;
  return {
    collected: pay.collected, debts: pay.debts, card, refunded, artists, payouts: po.c, payoutFees: po.f, payoutsN: po.n, sales: pay.sales, kept, gstHst,
    spots: Number(pay.spots), spotsN: Number(pay.spotsN), checks: Number(pay.checks), checksN: Number(pay.checksN),
  };
}

/** Dollars with a minus sign when below nothing. */
export const signedUsd = (c: number) => (c < 0 ? `−${formatUsd(-c)}` : formatUsd(c));
