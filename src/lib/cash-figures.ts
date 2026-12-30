import "server-only";
import { one } from "./db";
import { formatUsd } from "./money";

/**
 * Where a payment was made (the user, 2026-12-30: the app's sales get their own part of Cash flow, and the website's
 * figures leave them out): on the website, by card, or in the iPhone app through Apple. Only Apple's Production
 * purchases are real money; its test ones (TestFlight, App Review, StoreKit testing in Xcode) count nowhere. `t` is the
 * payments table's alias with its dot ("p."), or nothing.
 */
export const webPaymentSql = (t = "") => `(COALESCE(${t}provider, '') <> 'apple')`;
export const appPaymentSql = (t = "") => `(COALESCE(${t}provider, '') = 'apple' AND COALESCE(${t}apple_environment, '') = 'Production')`;
export const appTestSql = (t = "") => `(COALESCE(${t}provider, '') = 'apple' AND COALESCE(${t}apple_environment, '') <> 'Production')`;

/**
 * Sales in the iPhone app (lib/app-tutorials.ts, app-spots.ts, app-checks.ts), in US cents: Apple takes its commission,
 * adds any taxes itself and pays Blurbule the rest within about 45 days of the end of its month, so these are estimates
 * until its statement; more room for looks bought part-way through a month shows as Apple charged it, though Apple gives
 * back what was left of the old month itself.
 */
export type AppFigures = {
  /** What was paid in the app, refunds included (as the website's collected is), how many payments, and by what. */
  paid: number; n: number;
  tutorials: number; tutorialsN: number; spots: number; spotsN: number; checks: number; checksN: number;
  /** Apple's commission, on what Apple didn't refund. */
  apple: number;
  /** What Apple gave back. */
  refunded: number;
  /** Artists' shares of the tutorials sold, less what was taken back, with the GST/HST on our fees off them. */
  artists: number;
  /** The GST/HST on our fees to artists in Canada, taken from their shares: owed to the Canada Revenue Agency. */
  gstHst: number;
  /** Blurbule's share: what's left. */
  kept: number;
  /** What Apple pays for these (what was paid less its commission and refunds): what it has paid, and still owes. */
  applePaid: number; appleOwes: number;
  /** Test purchases in the app in the same time: never counted. */
  tests: number;
};

/**
 * gstHst: the GST/HST in the money that came in (lib/sales-tax.ts), owed to the Canada Revenue Agency, not Blurbule's: what
 * learners paid in it less what went back with refunds, what came off artists' shares for it on our fees (while the
 * sale stands, so not on one refunded in full), and what artists were charged for it on a cancellation or no-show fee
 * (counted with the session's payment, as the payments table shows it).
 * All but `payouts` (Wise sends artists' money from both) and `app` count what was paid on the website only.
 */
export type Figures = {
  collected: number; debts: number; card: number; refunded: number; artists: number; payouts: number; payoutFees: number; payoutsN: number; sales: number; kept: number; gstHst: number;
  /** Look spots artists paid for by card (lib/look-spots.ts): their price, which Blurbule keeps, and how many payments. */
  spots: number; spotsN: number;
  /** Our team's checks of tutorials, paid for by their artists (lib/look-checks.ts): their price and how many payments. */
  checks: number; checksN: number;
  /** Sales in the iPhone app. */
  app: AppFigures;
  /** What Blurbule kept on the website and its share of the app's sales, together. */
  keptAll: number;
};

/** The money that moved between two moments: the Cash flow tab's figures, and the Overview's, so the two always agree. */
export async function cashFigures(from: string, to: string): Promise<Figures> {
  const web = webPaymentSql();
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
       FROM payments WHERE status IN ('paid','refunded') AND paid_at >= ? AND paid_at < ? AND ${web}`,
    from,
    to,
  ))!;
  // Refunds and artists' shares are counted with the payment they belong to, so the figures, the months and the
  // payments table always add up the same.
  const inRange = `SELECT id FROM payments WHERE kind IN ('video','live') AND status IN ('paid','refunded') AND paid_at >= ?1 AND paid_at < ?2 AND ${web}`;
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
  const app = await appFigures(from, to);
  return {
    collected: pay.collected, debts: pay.debts, card, refunded, artists, payouts: po.c, payoutFees: po.f, payoutsN: po.n, sales: pay.sales, kept, gstHst,
    spots: Number(pay.spots), spotsN: Number(pay.spotsN), checks: Number(pay.checks), checksN: Number(pay.checksN),
    app, keptAll: kept + app.kept,
  };
}

/** The app's part: its sales between two moments, as AppFigures says. */
async function appFigures(from: string, to: string): Promise<AppFigures> {
  const appSql = appPaymentSql();
  const a = (await one<{
    paid: number; n: number; tutorials: number; tutorialsN: number; spots: number; spotsN: number; checks: number; checksN: number;
    refunded: number; apple: number; applePaid: number; appleOwes: number;
  }>(
    `SELECT COALESCE(SUM(total_cents), 0) AS paid, COUNT(*) AS n,
            COALESCE(SUM(CASE WHEN kind = 'video' THEN total_cents END), 0) AS tutorials, COUNT(CASE WHEN kind = 'video' THEN 1 END) AS "tutorialsN",
            COALESCE(SUM(CASE WHEN kind = 'room' THEN total_cents END), 0) AS spots, COUNT(CASE WHEN kind = 'room' THEN 1 END) AS "spotsN",
            COALESCE(SUM(CASE WHEN kind = 'check' THEN total_cents END), 0) AS checks, COUNT(CASE WHEN kind = 'check' THEN 1 END) AS "checksN",
            COALESCE(SUM(refunded_cents), 0) AS refunded,
            COALESCE(SUM(CASE WHEN refunded_cents < total_cents THEN apple_cents END), 0) AS apple,
            COALESCE(SUM(CASE WHEN refunded_cents < total_cents AND apple_paid_at IS NOT NULL THEN total_cents - refunded_cents - apple_cents END), 0) AS "applePaid",
            COALESCE(SUM(CASE WHEN refunded_cents < total_cents AND apple_paid_at IS NULL THEN total_cents - refunded_cents - apple_cents END), 0) AS "appleOwes"
       FROM payments WHERE status IN ('paid','refunded') AND paid_at >= ? AND paid_at < ? AND ${appSql}`,
    from,
    to,
  ))!;
  const inRange = `SELECT id FROM payments WHERE status IN ('paid','refunded') AND paid_at >= ?1 AND paid_at < ?2 AND ${appSql}`;
  // Artists' shares, as the website's are counted: with the GST/HST on our fees taken from them (a 'reversal' line), and
  // that tax counted as the CRA's while the sale stands.
  const artists = Number((await one<{ c: number }>(`SELECT COALESCE(SUM(amount_cents), 0) AS c FROM ledger WHERE type IN ('earning','reversal') AND payment_id IN (${inRange})`, from, to))!.c);
  const gstHst = Number(
    (await one<{ c: number }>(
      `SELECT COALESCE(SUM(-g.amount_cents), 0) AS c FROM ledger g WHERE g.charge_key LIKE 'gst-fee:%' AND g.payment_id IN (${inRange})
          AND (SELECT COALESCE(SUM(l.amount_cents), 0) FROM ledger l WHERE l.payment_id = g.payment_id AND l.type IN ('earning','reversal')) > 0`,
      from,
      to,
    ))!.c,
  );
  const tests = Number((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM payments WHERE paid_at >= ? AND paid_at < ? AND ${appTestSql()}`, from, to))!.n);
  const n = (k: keyof typeof a) => Number(a[k]);
  return {
    paid: n("paid"), n: n("n"), tutorials: n("tutorials"), tutorialsN: n("tutorialsN"), spots: n("spots"), spotsN: n("spotsN"), checks: n("checks"), checksN: n("checksN"),
    apple: n("apple"), refunded: n("refunded"), artists, gstHst,
    kept: n("paid") - n("apple") - n("refunded") - artists - gstHst,
    applePaid: n("applePaid"), appleOwes: n("appleOwes"), tests,
  };
}

/** Dollars with a minus sign when below nothing. */
export const signedUsd = (c: number) => (c < 0 ? `−${formatUsd(-c)}` : formatUsd(c));
