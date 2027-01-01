import "server-only";
import type Stripe from "stripe";
import { all, newId, one, run } from "./db";
import { readTestCard, type TestCardField } from "./artist-card";
import { learnerCustomer, stripeClient } from "./payments";

// ---------------------------------------------------------------------------------------------
// A learner's saved cards (the user, 2026-12-19: "yes implement it"), kept only to make checkout quicker: never charged
// unless they press Pay or Reserve, and refunds go back to the card a payment was made with, as always.
//   stripe – Stripe keeps them, on the learner's own Stripe customer (payments.learnerCustomer). Its checkout lists them,
//            newest first, and offers to save the card they pay with; they can also add one on their Payments page,
//            with Stripe's form. We see only the brand, the last 4 digits and the expiry date.
//   test   – with no Stripe, Stripe's test numbers are kept here (learner_test_cards), and the test checkout form offers
//            them the same way.
// They go when the learner removes them, or deletes their learner profile or account (forgetLearnerCards).
// ---------------------------------------------------------------------------------------------

export type SavedCard = { id: string; brand: string; last4: string; exp: string; expired: boolean };

/** More than anyone needs; Stripe's checkout lists up to 50. */
export const MAX_SAVED_CARDS = 10;

const BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", jcb: "JCB", diners: "Diners Club", unionpay: "UnionPay" };

/** "Visa ending 4242". */
export const savedCardName = (c: Pick<SavedCard, "brand" | "last4">) =>
  `${BRANDS[c.brand] ?? (c.brand ? c.brand.charAt(0).toUpperCase() + c.brand.slice(1) : "Card")} ending ${c.last4}`;

/** A card works to the end of the month on it ("12/34"). */
const isExpired = (exp: string) => {
  const m = /^(\d{2})\/(\d{2})$/.exec(exp);
  if (!m) return false;
  const now = new Date();
  const year = 2000 + Number(m[2]);
  return year < now.getUTCFullYear() || (year === now.getUTCFullYear() && Number(m[1]) < now.getUTCMonth() + 1);
};

const mmYy = (month: number, year: number) => `${String(month).padStart(2, "0")}/${String(year).slice(-2)}`;

/** The customer their cards are on with Stripe, if one was made (none is made just to look). */
const customerId = async (userId: string) =>
  (await one<{ stripe_customer_id: string | null }>("SELECT stripe_customer_id FROM users WHERE id = ?", userId))?.stripe_customer_id ?? null;

/**
 * The cards they saved, newest first, as checkout lists them: with Stripe, the ones its checkout shows (saved to be
 * shown again, allow_redisplay "always": every card saved on Blurbule is).
 */
export async function learnerCards(userId: string): Promise<SavedCard[]> {
  const stripe = stripeClient();
  if (!stripe) {
    const rows = await all<{ id: string; brand: string; last4: string; exp: string }>(
      "SELECT id, brand, last4, exp FROM learner_test_cards WHERE user_id = ? ORDER BY created_at DESC, id",
      userId,
    );
    return rows.map((r) => ({ ...r, expired: isExpired(r.exp) }));
  }
  const customer = await customerId(userId);
  if (!customer) return [];
  const list = await stripe.customers.listPaymentMethods(customer, { type: "card", limit: 50 });
  return list.data
    .filter((pm) => pm.card && pm.allow_redisplay === "always")
    .sort((a, b) => b.created - a.created)
    .map((pm) => {
      const exp = mmYy(pm.card!.exp_month, pm.card!.exp_year);
      return { id: pm.id, brand: pm.card!.brand, last4: pm.card!.last4, exp, expired: isExpired(exp) };
    });
}

/** One of their test cards (test mode only), for the test checkout. */
export async function learnerTestCard(userId: string, id: string): Promise<SavedCard | null> {
  if (stripeClient()) return null;
  const r = await one<{ id: string; brand: string; last4: string; exp: string }>(
    "SELECT id, brand, last4, exp FROM learner_test_cards WHERE id = ? AND user_id = ?",
    id,
    userId,
  );
  return r ? { ...r, expired: isExpired(r.exp) } : null;
}

/** Takes a saved card off their account: only one of their own. False when it isn't theirs (or is gone already). */
export async function removeLearnerCard(userId: string, id: string): Promise<boolean> {
  const stripe = stripeClient();
  if (!stripe) return Number((await run("DELETE FROM learner_test_cards WHERE id = ? AND user_id = ?", id, userId)).changes) > 0;
  const customer = await customerId(userId);
  if (!customer || !id.startsWith("pm_")) return false;
  let pm: Stripe.PaymentMethod;
  try {
    pm = await stripe.paymentMethods.retrieve(id);
  } catch {
    return false;
  }
  const owner = typeof pm.customer === "string" ? pm.customer : pm.customer?.id;
  if (owner !== customer) return false;
  await stripe.paymentMethods.detach(id);
  return true;
}

/**
 * Test mode: saves one of Stripe's test numbers to their account, as Stripe would (on the Payments page, or ticked at
 * checkout once the payment went through). The same card saved again isn't kept twice.
 */
export async function saveLearnerTestCard(userId: string, input: { number: string; exp: string; cvc: string }): Promise<{ ok: true } | { error: string; field?: TestCardField }> {
  if (stripeClient()) return { error: "Cards are saved with Stripe’s form." };
  const card = readTestCard(input);
  if ("error" in card) return card;
  const have = await all<{ brand: string; last4: string; exp: string }>("SELECT brand, last4, exp FROM learner_test_cards WHERE user_id = ?", userId);
  if (have.some((c) => c.brand === card.brand && c.last4 === card.last4 && c.exp === card.exp)) return { ok: true };
  if (have.length >= MAX_SAVED_CARDS) return { error: `You can save up to ${MAX_SAVED_CARDS} cards. Remove one first.` };
  await run("INSERT INTO learner_test_cards (id, user_id, brand, last4, exp) VALUES (?, ?, ?, ?, ?)", newId(), userId, card.brand, card.last4, card.exp);
  return { ok: true };
}

/**
 * Starts adding a card with Stripe on the Payments page: the secret its form opens with (a setup checkout, which takes
 * no money). Null without Stripe (the test form is used), or when they already have the most cards.
 */
export async function learnerCardSetupSecret(userId: string, origin: string): Promise<string | null> {
  const stripe = stripeClient();
  if (!stripe) return null;
  if ((await learnerCards(userId)).length >= MAX_SAVED_CARDS) return null;
  const customer = await learnerCustomer(userId);
  if (!customer) return null;
  const session = await stripe.checkout.sessions.create({
    mode: "setup",
    ui_mode: "embedded_page",
    currency: "usd",
    customer,
    allowed_payment_method_types: ["card"],
    // No Link box on a form that saves a card (the user, 2026-12-31: "yes hide link on both card forms"; Stripe showed its
    // "Save my information for faster checkout" box even with cards only). Link stays at purchase checkout (lib/payments.ts),
    // where it helps someone paying right now.
    wallet_options: { link: { display: "never" } },
    metadata: { user_id: userId, purpose: "learner_card" },
    setup_intent_data: { metadata: { user_id: userId }, description: "Card saved for checkout on Blurbule" },
    return_url: `${origin}/payments/card?session_id={CHECKOUT_SESSION_ID}`,
  });
  return session.client_secret;
}

/**
 * Stripe's setup checkout finished (its return page, or the webhook): the card it saved is marked to be shown again,
 * so checkout lists it. Checked with Stripe, never the redirect alone. False when it isn't theirs or didn't finish.
 */
export async function finishLearnerCardSetup(userId: string, sessionId: string): Promise<boolean> {
  const stripe = stripeClient();
  if (!stripe) return false;
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["setup_intent.payment_method"] });
  if (session.mode !== "setup" || session.metadata?.purpose !== "learner_card" || session.metadata?.user_id !== userId || session.status !== "complete") {
    return false;
  }
  const intent = session.setup_intent;
  if (!intent || typeof intent === "string" || intent.status !== "succeeded") return false;
  const pm = intent.payment_method;
  if (!pm || typeof pm === "string" || !pm.card) return false;
  if (pm.allow_redisplay !== "always") await stripe.paymentMethods.update(pm.id, { allow_redisplay: "always" });
  return true;
}

/**
 * Their saved cards go: when they delete their learner profile or account. With Stripe, their Stripe customer is
 * deleted, which takes every card off it; if Stripe can't be reached, the scheduled jobs try again
 * (forgetLeftLearnerCards).
 */
export async function forgetLearnerCards(userId: string) {
  await run("DELETE FROM learner_test_cards WHERE user_id = ?", userId);
  const stripe = stripeClient();
  const customer = await customerId(userId);
  if (!customer) return;
  if (stripe) {
    await stripe.customers.del(customer).catch((err: { code?: string }) => {
      // Gone already (by Stripe, or a try before this one that stopped half way).
      if (err.code !== "resource_missing") throw err;
    });
  }
  await run("UPDATE users SET stripe_customer_id = NULL WHERE id = ? AND stripe_customer_id = ?", userId, customer);
}

/** Learners who left (their learner profile or whole account) whose Stripe customer is still there: forgotten now. */
export async function forgetLeftLearnerCards() {
  const left = await all<{ id: string }>(
    "SELECT id FROM users WHERE stripe_customer_id IS NOT NULL AND learner_since IS NULL AND learner_left_at IS NOT NULL LIMIT 20",
  );
  for (const u of left) {
    await forgetLearnerCards(u.id).catch((err) => console.error(`[learner cards] Removing learner ${u.id}'s saved cards failed; trying again with the next run.`, err));
  }
}
