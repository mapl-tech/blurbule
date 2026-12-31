import "server-only";
// Our team's check of tutorials, bought in the iPhone app through Apple (the user, 2026-12-25: "Sell it through Apple",
// then "Yes" to the written proposal, proposals/2026-12-25-app-browser-purchases.md Part 2): $2.59 a tutorial (the
// website's price, CHECK_CENTS, without its card fee), several in one Apple charge, recorded as a tutorial bought through
// Apple is (lib/app-tutorials.ts). One App Store consumable, bought with Apple's quantity, one per tutorial ticked; which
// tutorials it's for is the purchase the app started here (app_check_buys, db/38), named by the App Store account token
// the app gives Apple with it. Once Apple confirms it, each tutorial's check goes to our team as a paid website check
// does (look-checks.openPaidChecks). Apple refunds it itself: checks not done yet close undone, and a check already done
// keeps its result (a Verified badge it earned stays).
import { randomUUID } from "node:crypto";
import type { JWSTransactionDecodedPayload } from "@apple/app-store-server-library";
import { all, one, run, tx, nowIso } from "./db";
import { appleTransaction, type AppleEnvironment } from "./apple-iap";
import { APPLE_COMMISSION } from "./app-store";
import { CHECK_CENTS } from "./look-check-rules";
import { formatUsd } from "./money";
import { newPaymentId, refundPayment, type Payment } from "./payments";
import { appCheckable, appleCheckRefund, checkedWords, openPaidChecks } from "./look-checks";
import { notifyPayout } from "./notifications";
import { mailTeamAlert } from "./mails";

/** The App Store product: one tutorial's check, at $2.59 (Apple's price point for CHECK_CENTS). */
export const CHECK_PRODUCT_ID = "com.blurbule.app.check";

/** The most tutorials one Apple purchase can check: Apple sells a consumable 10 at a time at most. */
export const APP_CHECK_MOST = 10;

/** Whose looks, in what order, and how many: the purchase the app started. */
type CheckBuy = { token: string; user_id: string; look_ids: string; quantity: number; payment_id: string | null };

/**
 * Starts buying our team's check of the tutorials an artist ticked in the app: checked as the website checks them
 * (look-checks.appCheckable). The product, how many, and the token the app gives Apple with it, or why not.
 */
export async function startAppCheck(
  user: { id: string; teaches: number | boolean },
  lookIds: string[],
): Promise<{ productId: string; token: string; quantity: number; cents: number } | { error: string }> {
  if (!user.teaches) return { error: "Only artists can have their tutorials checked." };
  const ids = [...new Set(lookIds.map(String))];
  if (ids.length > APP_CHECK_MOST) return { error: `Tick up to ${APP_CHECK_MOST} tutorials at a time.` };
  const can = await appCheckable(user.id, ids);
  if ("error" in can) return can;
  const token = randomUUID();
  await run(
    "INSERT INTO app_check_buys (token, user_id, look_ids, quantity, created_at) VALUES (?, ?, ?, ?, ?)",
    token, user.id, JSON.stringify(can.looks.map((l) => l.id)), can.looks.length, nowIso(),
  );
  return { productId: CHECK_PRODUCT_ID, token, quantity: can.looks.length, cents: CHECK_CENTS * can.looks.length };
}

/**
 * The artist cancelled at Apple's sheet (StoreKit's userCancelled: nothing was or will be charged), so the purchase the
 * app started lets go of its tutorials at once, rather than holding them for a day (look-checks.APP_CHECK_WAIT_MS).
 * Only one of theirs that Apple's charge hasn't come in for.
 */
export async function cancelAppCheck(userId: string, token: string) {
  await run("DELETE FROM app_check_buys WHERE token = ? AND user_id = ? AND payment_id IS NULL", token.toLowerCase(), userId);
}

/** What finishing a check purchase came to: the tutorials sent to our team, and any left out (`skipped`). */
export type CheckFinished =
  | { ok: true; paymentId: string; opened: string[]; skipped: string[] }
  | { error: string; status: number };

const iso = (ms: number | undefined | null) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const COUNTRY: Record<string, string> = { USA: "US", CAN: "CA" };

/**
 * Records a check purchase Apple signed (checked: lib/apple-iap.ts), and sends its tutorials to our team. Whose it is:
 * the purchase the app started here that its App Store account token names; `from`, when the app sent it, must be that
 * artist. Once per transaction: the same one again (the app's second try, or Apple's notification after it) finds the
 * payment it became.
 */
export async function recordAppleCheck(t: JWSTransactionDecodedPayload, env: AppleEnvironment, from?: string): Promise<CheckFinished> {
  if (t.productId !== CHECK_PRODUCT_ID || !t.transactionId) return { error: "That isn’t a check purchase.", status: 400 };
  if (t.revocationDate) return { error: "Apple has refunded this purchase.", status: 409 };
  const buy = t.appAccountToken ? await one<CheckBuy>("SELECT * FROM app_check_buys WHERE token = ?", t.appAccountToken.toLowerCase()) : undefined;
  if (!buy) return { error: "We couldn’t match this purchase to your tutorials. Contact us and we’ll sort it out.", status: 409 };
  if (from && buy.user_id !== from) return { error: "This purchase belongs to another account.", status: 403 };
  const quantity = Math.max(1, Number(t.quantity ?? 1));
  const lookIds = (JSON.parse(buy.look_ids) as string[]).slice(0, quantity);
  const cents = CHECK_CENTS * quantity;
  const paidAt = iso(t.purchaseDate) ?? nowIso();

  const made = await tx(async () => {
    const had = await one<{ id: string }>("SELECT id FROM payments WHERE apple_transaction_id = ? FOR UPDATE", t.transactionId);
    if (had) return { id: had.id, fresh: false };
    // The money, in US cents, as a website check's is kept (price_cents its checks, no card fee, no tax of ours: Apple
    // adds any taxes itself), with Apple's commission. The artist pays it, so it's theirs (user_id and expert_id both).
    const appleCents = Math.round(cents * APPLE_COMMISSION);
    const id = await newPaymentId();
    await run(
      `INSERT INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents, total_cents, expert_net_cents,
         platform_cents, status, provider, provider_ref, paid_at, buyer_country, transfer_ref,
         apple_transaction_id, apple_environment, apple_cents, apple_storefront, apple_currency, apple_price_milli)
       VALUES (?, ?, ?, 'check', ?, ?, 0, 0, ?, 0, ?, 'paid', 'apple', ?, ?, ?, 'none', ?, ?, ?, ?, ?, ?)`,
      id, buy.user_id, buy.user_id, buy.token, cents, cents, cents - appleCents, t.transactionId, paidAt,
      t.storefront ? (COUNTRY[t.storefront] ?? t.storefront) : null,
      t.transactionId, env, appleCents, t.storefront ?? null, t.currency ?? null, typeof t.price === "number" ? t.price : null,
    );
    await run("UPDATE app_check_buys SET payment_id = ? WHERE token = ?", id, buy.token);
    return { id, fresh: true };
  });
  if (!made.fresh) {
    const checks = await all<{ look_id: string }>("SELECT look_id FROM look_checks WHERE payment_id = ? ORDER BY created_at, id", made.id);
    const opened = checks.map((c) => c.look_id);
    return { ok: true, paymentId: made.id, opened, skipped: lookIds.filter((id) => !opened.includes(id)) };
  }
  // Its checks: the payment's ref_id is the purchase's token, the checks' batch (look-checks IN_BATCH).
  const r = await openPaidChecks(buy.user_id, lookIds, made.id, buy.token);
  const many = r.opened.length > 1;
  if (r.opened.length) {
    await notifyPayout(buy.user_id, {
      title: many ? "Your tutorial checks are paid for" : "Your tutorial check is paid for",
      body: `You paid ${formatUsd(cents)} through Apple for our team’s check of ${checkedWords(r.opened.map((l) => l.title))}. We’ll check ${many ? "them" : "it"} and let you know.`,
      path: many ? "/studio/looks" : `/studio/looks/${r.opened[0].id}`,
    }).catch((err) => console.error(`[app checks] Couldn't tell artist ${buy.user_id} their check is paid for.`, err));
  }
  if (r.skipped.length) {
    console.error(`[app checks] Payment ${made.id}: ${r.skipped.length} tutorial(s) couldn't be checked any more (${r.skipped.map((l) => l.id).join(", ")}).`);
    await tellSkipped(buy.user_id, made.id, t, r.skipped, cents / quantity).catch((err) =>
      console.error(`[app checks] Couldn't tell artist ${buy.user_id} or our team about payment ${made.id}'s skipped checks.`, err),
    );
  }
  return { ok: true, paymentId: made.id, opened: r.opened.map((l) => l.id), skipped: r.skipped.map((l) => l.id) };
}

/**
 * Apple's charge for a check came in for tutorials that can't be checked any more (the user, 2026-12-30: "yes" to the
 * money proposal's fix 2): most often one already checked, paid for by card on the website while the app's purchase
 * waited. Only Apple can refund an App Store purchase, so nothing moves by itself: the artist hears how to ask Apple, as
 * the app says for a tutorial they already had, and our team is emailed with what they need.
 */
async function tellSkipped(userId: string, paymentId: string, t: JWSTransactionDecodedPayload, skipped: { id: string; title: string }[], eachCents: number) {
  const one_ = skipped.length === 1;
  await notifyPayout(userId, {
    title: one_ ? "Your check can be refunded" : "Your checks can be refunded",
    body: `Apple charged you for our team’s check of ${checkedWords(skipped.map((l) => l.title))}, but ${one_ ? "it" : "they"} couldn’t be checked any more. Ask Apple for a refund at reportaproblem.apple.com.`,
    path: "/studio/looks",
    ref: paymentId,
  });
  const who = await one<{ display_name: string; email: string }>("SELECT display_name, email FROM users WHERE id = ?", userId);
  const lines: string[] = [];
  for (const l of skipped) {
    const other = await one<{ payment_id: string | null; status: string }>(
      "SELECT payment_id, status FROM look_checks WHERE look_id = ? AND (payment_id IS NULL OR payment_id <> ?) ORDER BY created_at DESC LIMIT 1",
      l.id, paymentId,
    );
    lines.push(`“${l.title}” (look ${l.id}): ${other ? `already has a check (${other.status}${other.payment_id ? `, payment ${other.payment_id}` : ""}).` : "can’t be checked any more (deleted, off sale or Verified)."}`);
  }
  await mailTeamAlert(
    "A check bought in the app couldn’t go ahead",
    [
      `${who?.display_name ?? "An artist"} (${who?.email ?? userId}) paid Apple for our team’s check of ${skipped.length} tutorial${one_ ? "" : "s"} that couldn’t be checked: ${formatUsd(eachCents * skipped.length)} of payment ${paymentId}, Apple transaction ${t.transactionId}${t.purchaseDate ? `, bought ${new Date(t.purchaseDate).toUTCString()}` : ""}.`,
      ...lines,
      "Only Apple can refund an App Store purchase, so nothing was refunded here. The artist was told to ask Apple at reportaproblem.apple.com.",
    ],
    `/admin/cases/${paymentId}`,
    "orders",
  );
}

/**
 * Finishes check purchases the app sends (`transactions`, Apple's signed JWS, at most 10): each recorded once. `done`:
 * the ones recorded (by Apple's transaction ID), which the app then finishes with Apple; `problem`: why one wasn't, in
 * words for the app (that one stays unfinished, so it comes back and is tried again).
 */
export async function finishAppChecks(userId: string, transactions: string[]) {
  const done: { transaction: string; opened: string[]; skipped: string[] }[] = [];
  let problem: string | null = null;
  for (const jws of transactions.slice(0, 10)) {
    const t = await appleTransaction(jws);
    if (!t) {
      problem ??= "Apple’s confirmation didn’t check out. Try again in a moment.";
      continue;
    }
    if (t.value.productId !== CHECK_PRODUCT_ID) continue;
    const r = await recordAppleCheck(t.value, t.env, userId);
    if ("ok" in r) done.push({ transaction: t.value.transactionId!, opened: r.opened, skipped: r.skipped });
    else {
      problem ??= r.error;
      console.error(`[app checks] Couldn't record Apple transaction ${t.value.transactionId} for user ${userId}: ${r.error}`);
    }
  }
  return { done, problem };
}

/**
 * Apple refunded (or revoked) a check bought in the app (the user, 2026-12-25): its checks not done yet close undone;
 * one already done keeps its result, and a Verified badge it earned stays. Once: a payment already refunded changes nothing.
 */
export async function appleCheckRefunded(t: JWSTransactionDecodedPayload): Promise<void> {
  if (!t.transactionId) return;
  const p = await one<Payment>("SELECT * FROM payments WHERE apple_transaction_id = ? AND kind = 'check'", t.transactionId);
  if (!p || p.status !== "paid") return;
  await appleCheckRefund(p.id);
  await refundPayment(p.id, "Refunded by Apple", { memo: "Apple refunded the artist", fault: "nobody", byApple: true });
}

/** Apple reversed a refund it had made: the payment stands again, and the checks it closed go back as they were. */
export async function appleCheckRefundReversed(t: JWSTransactionDecodedPayload): Promise<void> {
  if (!t.transactionId) return;
  const p = await one<Payment>("SELECT * FROM payments WHERE apple_transaction_id = ? AND kind = 'check'", t.transactionId);
  if (!p || p.status !== "refunded") return;
  const back = Number((await run("UPDATE payments SET status = 'paid', refunded_cents = 0, refunded_at = NULL, refund_reason = NULL WHERE id = ? AND status = 'refunded'", p.id)).changes);
  if (back) await appleCheckRefund(p.id, true);
}
