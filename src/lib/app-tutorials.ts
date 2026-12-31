import "server-only";
import { randomUUID } from "node:crypto";
import type { JWSTransactionDecodedPayload } from "@apple/app-store-server-library";
import { all, one, run, tx, newId, nowIso } from "./db";
import { appleTransaction, type AppleEnvironment } from "./apple-iap";
import { APPLE_COMMISSION, appPrice, applePricePointAtLeast } from "./app-store";
import { wholeDollarPriceAtLeast } from "./apple-prices";
import { EXPERT_FEE_RATE, MAX_PRICE_CENTS, MIN_PRICE_CENTS } from "./money";
import { TUTORIAL_ON_SALE_SQL, applyArtistFeeTax, getPayment, learnerOwes, newPaymentId, refundPayment, reportWindowEnd, type Payment } from "./payments";
import { snapshotLook } from "./snapshots";
import { suspendedNote } from "./admin-moderate";
import { hasPurchased } from "./queries";
import { notifyQuiet } from "./notifications";
import { REPORT_HOURS } from "./booking-rules";
import { keepArtistTaxNumber } from "./tax";
import type { FeesShown } from "./studio-overview";

// Tutorials bought in the iPhone app, through Apple (in-app purchase; the user, 2026-12-22: tutorials are sold in the
// app too, the artist paid "After Apple pays"; 2026-12-24: "the mobile app should take payments on the app not link to
// the website").
//   - Each price the app sells at is its own App Store product, a consumable: com.blurbule.app.tutorial.<US cents>, one
//     per price a tutorial can come to (appPrice: the website's price, a third added and rounded up to the next whole
//     dollar on Apple's list; the user, 2026-12-28). Which tutorial a purchase is for is the purchase the app started here (startAppBuy), whose
//     token the app hands Apple as the App Store account token, so Apple's signed transaction names it.
//   - Apple adds any taxes and keeps its commission; there's no card fee. What the buyer paid in their own currency is
//     kept as Apple signed it. The artist earns their price less the 20% platform fee, as on the website, once the
//     learner's REPORT_HOURS are up (or their checklist is in) AND Apple has paid Blurbule for the month it was sold in
//     (apple_paid_at, set from the admin page when Apple's payment arrives: applePaidUpTo).
//   - Bought means theirs: Apple has the money, so a purchase that comes in is granted even if the tutorial went off sale
//     in the minute it took (it's what they saw; the snapshot keeps it). One they had already isn't granted twice, and
//     the app says Apple can refund it.
//   - Only Apple can refund: when it does (its REFUND notification), the tutorial leaves their library and the artist
//     isn't paid for it, the way a refund on the website works (payments.refundPayment); Apple reversing a refund
//     (REFUND_REVERSED) gives it back.
// Only Apple's Production purchases are real money: Sandbox (TestFlight, App Review) and Xcode (StoreKit testing) ones
// are kept apart and never paid out (payouts.PAYABLE_SQL).

export const TUTORIAL_PRODUCT_PREFIX = "com.blurbule.app.tutorial.";

/** The App Store product that sells at `cents` US cents (a price Apple allows). */
export const tutorialProductId = (cents: number) => `${TUTORIAL_PRODUCT_PREFIX}${cents}`;

/**
 * The US cents an App Store tutorial product sells at, or null for any other product: today's whole-dollar ones, and
 * the 99-cent ones tutorials sold at until 2026-12-28 (a purchase started then, or Apple refunding one, still comes in).
 */
export function centsOfTutorialProduct(id: string | null | undefined): number | null {
  const m = id?.match(/^com\.blurbule\.app\.tutorial\.(\d{2,7})$/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(n) && n > 0 && (wholeDollarPriceAtLeast(n) === n || applePricePointAtLeast(n) === n) ? n : null;
}

/** The App Store product a tutorial priced `priceCents` by its artist is sold as. */
export const tutorialProductFor = (priceCents: number) => tutorialProductId(appPrice(priceCents).totalCents);

/**
 * Every App Store tutorial product there has to be: one per price a tutorial can come to, from the lowest price an
 * artist can set to the highest. For setting them up in App Store Connect (tools) and the test copy's StoreKit file.
 */
export function allTutorialProducts(): { id: string; cents: number }[] {
  const seen = new Set<number>();
  const most = appPrice(MAX_PRICE_CENTS).totalCents;
  for (let c = appPrice(MIN_PRICE_CENTS).totalCents; c <= most; c = wholeDollarPriceAtLeast(c + 1)) seen.add(c);
  return [...seen].map((cents) => ({ id: tutorialProductId(cents), cents }));
}

/** Whether a tutorial can be bought by this learner now, in words for the app when it can't. */
async function cantBuy(user: { id: string; learns: number | boolean; email_verified_at: string | null }, lookId: string, fees: FeesShown) {
  if (!user.learns) return "To unlock it, start learning with this account.";
  if (!user.email_verified_at) return "Confirm your email to unlock this tutorial.";
  if (await suspendedNote(user.id)) return "Your account can’t buy tutorials right now.";
  // Outside the US the app can't point to the website (the user, 2026-12-28: "A").
  if ((await learnerOwes(user.id)) > 0)
    return fees === "app-link" ? "Pay what you owe first: your Payments page on blurbule.com says how." : "You can’t unlock tutorials until what you owe is paid.";
  const look = await one<{ expert_id: string; price_cents: number }>(`SELECT l.expert_id, l.price_cents FROM looks l WHERE l.id = ? AND ${TUTORIAL_ON_SALE_SQL}`, lookId);
  if (!look) return "This tutorial isn’t on sale any more.";
  if (look.expert_id === user.id) return "This is your own look.";
  if (await hasPurchased(user.id, lookId)) return "This tutorial is yours already.";
  return { look };
}

/**
 * Starts buying a tutorial in the app: checked as the website's Unlock is (commerce.buyLook), with the box agreeing to
 * start straight away ticked. The product the app buys from Apple and the token it gives Apple with it, or why not.
 */
export async function startAppBuy(
  user: { id: string; learns: number | boolean; email_verified_at: string | null },
  lookId: string,
  agreed: boolean,
  fees: FeesShown,
): Promise<{ productId: string; token: string; cents: number } | { error: string }> {
  if (!agreed) return { error: "Tick the box to unlock the tutorial." };
  const can = await cantBuy(user, lookId, fees);
  if (typeof can === "string") return { error: can };
  const price = appPrice(can.look.price_cents);
  const productId = tutorialProductId(price.totalCents);
  const snapshotId = await snapshotLook(lookId);
  const token = randomUUID();
  await run(
    "INSERT INTO app_tutorial_buys (token, user_id, look_id, product_id, price_cents, app_cents, snapshot_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    token, user.id, lookId, productId, can.look.price_cents, price.totalCents, snapshotId, nowIso(),
  );
  return { productId, token, cents: price.totalCents };
}

type Buy = { token: string; user_id: string; look_id: string; product_id: string; price_cents: number; app_cents: number; snapshot_id: string | null; payment_id: string | null };

/** What finishing a purchase came to: the tutorial is theirs (`twice`: it was already, so Apple can refund this one). */
export type Finished = { ok: true; lookId: string; paymentId: string; twice: boolean } | { error: string; status: number };

const iso = (ms: number | undefined | null) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);

/** The country of an App Store storefront (Apple's three letters), as payments keep it: US or CA, else as Apple said. */
const COUNTRY: Record<string, string> = { USA: "US", CAN: "CA" };

/**
 * Records a tutorial purchase Apple signed (checked: lib/apple-iap.ts). Whose it is: the purchase the app started here
 * that its App Store account token names; `from`, when the app sent it, must be that learner. Once per transaction:
 * the same one again (the app's second try, or Apple's notification after it) finds the payment it became.
 */
export async function recordAppleTutorial(t: JWSTransactionDecodedPayload, env: AppleEnvironment, from?: string): Promise<Finished> {
  const cents = centsOfTutorialProduct(t.productId);
  if (!cents || !t.transactionId) return { error: "That isn’t a tutorial purchase.", status: 400 };
  if (t.revocationDate) return { error: "Apple has refunded this purchase.", status: 409 };
  const buy = t.appAccountToken ? await one<Buy>("SELECT * FROM app_tutorial_buys WHERE token = ?", t.appAccountToken.toLowerCase()) : undefined;
  if (!buy || buy.product_id !== t.productId) return { error: "We couldn’t match this purchase to a tutorial. Contact us and we’ll sort it out.", status: 409 };
  if (from && buy.user_id !== from) return { error: "This purchase belongs to another account.", status: 403 };

  const look = await one<{ expert_id: string; title: string }>("SELECT expert_id, title FROM looks WHERE id = ?", buy.look_id);
  if (!look) return { error: "We couldn’t find that tutorial. Contact us and we’ll sort it out.", status: 409 };
  const paidAt = iso(t.purchaseDate) ?? nowIso();
  const made = await tx(async () => {
    const had = await one<{ id: string }>("SELECT id FROM payments WHERE apple_transaction_id = ? FOR UPDATE", t.transactionId);
    if (had) return { id: had.id, fresh: false, twice: !(await one("SELECT 1 FROM purchases WHERE payment_id = ?", had.id)) };
    // The money, in US cents: the app's price (Apple's own in another storefront is its equal), Apple's commission, the
    // platform fee and the artist's share, as the website's are kept (money.splitFees), with no card fee and no tax of ours.
    const expertFee = Math.round(buy.price_cents * EXPERT_FEE_RATE);
    const expertNet = buy.price_cents - expertFee;
    const appleCents = Math.round(cents * APPLE_COMMISSION);
    const id = await newPaymentId();
    await run(
      `INSERT INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents, total_cents, expert_net_cents,
         platform_cents, status, provider, provider_ref, paid_at, instant_access_at, snapshot_id, buyer_country,
         apple_transaction_id, apple_environment, apple_cents, apple_storefront, apple_currency, apple_price_milli)
       VALUES (?, ?, ?, 'video', ?, ?, ?, ?, ?, ?, ?, 'paid', 'apple', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, buy.user_id, look.expert_id, buy.look_id, buy.price_cents, cents - buy.price_cents, expertFee, cents, expertNet,
      cents - appleCents - expertNet, t.transactionId, paidAt, paidAt, buy.snapshot_id, t.storefront ? (COUNTRY[t.storefront] ?? t.storefront) : null,
      t.transactionId, env, appleCents, t.storefront ?? null, t.currency ?? null, typeof t.price === "number" ? t.price : null,
    );
    await run("UPDATE app_tutorial_buys SET payment_id = ? WHERE token = ?", id, buy.token);
    // Theirs, unless it was already (another purchase of it): then nothing is granted or earned, and Apple can refund it.
    const granted = Number((await run("INSERT OR IGNORE INTO purchases (user_id, look_id, payment_id) VALUES (?, ?, ?)", buy.user_id, buy.look_id, id)).changes);
    if (!granted) {
      await run("UPDATE payments SET transfer_ref = 'none' WHERE id = ?", id);
      return { id, fresh: true, twice: true };
    }
    // The artist's share: theirs once the learner's time to report a problem is up, and sent once Apple has paid us too.
    await run(
      "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at) VALUES (?, ?, ?, 'earning', ?, ?, ?)",
      newId(), look.expert_id, id, expertNet, "Tutorial video sale in the app", reportWindowEnd(nowIso()),
    );
    return { id, fresh: true, twice: false };
  });
  if (made.fresh && !made.twice) {
    const p = (await getPayment(made.id))!;
    await applyArtistFeeTax(p.id).catch((err) => console.error(`[app tutorials] Couldn't work out the GST/HST on the fees of payment ${p.id}.`, err));
    if (p.tax_artist_cents > 0) await keepArtistTaxNumber(p);
    // Apple sends the receipt. The checklist, as after a website purchase (payments.markPaid).
    await notifyQuiet(p.user_id, {
      title: "Check your tutorial",
      body: `Once you’ve watched “${look.title}”, tick its checklist within ${REPORT_HOURS} hours, so we know it had everything.`,
      path: `/looks/${p.ref_id}`,
    }).catch((err) => console.error("[app tutorials] Couldn't send the tutorial's checklist notice.", err));
  }
  return { ok: true, lookId: buy.look_id, paymentId: made.id, twice: made.twice };
}

/**
 * Finishes purchases the app sends (`transactions`, Apple's signed JWS, at most 10): each recorded once. `done`: the
 * ones recorded (by Apple's transaction ID), which the app then finishes with Apple; `problem`: why one wasn't, in words
 * for the app (that one stays unfinished, so it comes back and is tried again).
 */
export async function finishAppBuys(userId: string, transactions: string[]) {
  const done: { transaction: string; look: string; twice: boolean }[] = [];
  let problem: string | null = null;
  for (const jws of transactions.slice(0, 10)) {
    const t = await appleTransaction(jws);
    if (!t) {
      problem ??= "Apple’s confirmation didn’t check out. Try again in a moment.";
      continue;
    }
    if (!centsOfTutorialProduct(t.value.productId)) continue;
    const r = await recordAppleTutorial(t.value, t.env, userId);
    if ("ok" in r) done.push({ transaction: t.value.transactionId!, look: r.lookId, twice: r.twice });
    else {
      problem ??= r.error;
      console.error(`[app tutorials] Couldn't record Apple transaction ${t.value.transactionId} for user ${userId}: ${r.error}`);
    }
  }
  return { done, problem };
}

/**
 * Apple refunded (or revoked) a tutorial bought in the app: it leaves their library, and the artist isn't paid for it,
 * as a refund on the website (payments.refundPayment). Once: a payment already refunded changes nothing.
 */
export async function appleRefunded(t: JWSTransactionDecodedPayload): Promise<void> {
  if (!t.transactionId) return;
  const p = await one<Payment>("SELECT * FROM payments WHERE apple_transaction_id = ?", t.transactionId);
  if (!p || p.status !== "paid") return;
  await run("DELETE FROM purchases WHERE payment_id = ?", p.id);
  await refundPayment(p.id, "Refunded by Apple", { memo: "Apple refunded the learner", fault: "nobody", byApple: true });
}

/** Apple reversed a refund it had made: the tutorial is theirs again, and the artist's share with it. */
export async function appleRefundReversed(t: JWSTransactionDecodedPayload): Promise<void> {
  if (!t.transactionId) return;
  const p = await one<Payment>("SELECT * FROM payments WHERE apple_transaction_id = ?", t.transactionId);
  if (!p || p.status !== "refunded") return;
  await tx(async () => {
    if (!Number((await run("UPDATE payments SET status = 'paid', refunded_cents = 0, refunded_at = NULL, refund_reason = NULL WHERE id = ? AND status = 'refunded'", p.id)).changes)) return;
    await run("INSERT OR IGNORE INTO purchases (user_id, look_id, payment_id) VALUES (?, ?, ?)", p.user_id, p.ref_id, p.id);
    await run("INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at) VALUES (?, ?, ?, 'earning', ?, ?, ?)",
      newId(), p.expert_id, p.id, p.expert_net_cents, "Apple reversed a refund", nowIso());
    if (p.transfer_ref === "none") await run("UPDATE payments SET transfer_ref = NULL WHERE id = ?", p.id);
  });
}

/**
 * Apple has paid Blurbule for the app's sales made up to `upTo` (an ISO date, the end of Apple's month its payment
 * covers): their artists' shares can be sent now. How many sales that let go.
 */
export async function applePaidUpTo(upTo: string, now = nowIso()): Promise<number> {
  const end = new Date(`${upTo.slice(0, 10)}T23:59:59.999Z`).toISOString();
  return Number(
    (await run("UPDATE payments SET apple_paid_at = ? WHERE provider = 'apple' AND apple_paid_at IS NULL AND apple_environment = 'Production' AND paid_at <= ?", now, end)).changes,
  );
}

/** App sales whose artists' shares wait for Apple's payment, by calendar month (UTC), for the admin page. */
export async function awaitingApple() {
  return await all<{ month: string; sales: number; cents: number; artist_cents: number }>(
    `SELECT substr(paid_at, 1, 7) AS month, COUNT(*) AS sales, SUM(total_cents - apple_cents) AS cents, SUM(expert_net_cents) AS artist_cents
       FROM payments WHERE provider = 'apple' AND apple_paid_at IS NULL AND apple_environment = 'Production' AND status = 'paid'
      GROUP BY 1 ORDER BY 1`,
  );
}
