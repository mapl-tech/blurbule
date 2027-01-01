import "server-only";
import { after } from "next/server";
import { one, run, nowIso } from "./db";
import { DEBIT_CONSENT_VERSION } from "./legal";
import { artistCard, collectArtistDebt, stripeClient, usableCard } from "./payments";

// ---------------------------------------------------------------------------------------------
// The card an artist saves for what they may owe Blurbule (the user, 2026-12-12: "artists must save a card"): a
// cancellation fee, not joining a session, the card fee of a refund that was their fault, a lost dispute. It's charged
// at once (payments.collectArtistDebt); whatever it doesn't cover comes off their next payouts. Saved with Stripe (a
// setup checkout on the Payouts page), or with the test card form when Stripe isn't set up. They agree to the charges
// as they save it: the website's agreement (DEBIT_CONSENT_VERSION), or on a page the iPhone app opens the app's
// (DEBIT_CONSENT_APP_VERSION), recorded with the card (the user approved the card agreement proposal, 2026-12-29).
// ---------------------------------------------------------------------------------------------

export { artistCard, usableCard };

/** "Visa ending 4242". */
export const cardName = (c: { card_brand: string | null; card_last4: string | null }) => `${brandName(c.card_brand)} ending ${c.card_last4}`;

/** "Visa ending 4242, expires 12/28". */
export const cardWords = (c: { card_brand: string | null; card_last4: string | null; card_exp: string | null }) =>
  `${cardName(c)}${c.card_exp ? `, expires ${c.card_exp}` : ""}`;

const BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", jcb: "JCB", diners: "Diners Club", unionpay: "UnionPay" };
const brandName = (b: string | null) => (b ? BRANDS[b] ?? b.charAt(0).toUpperCase() + b.slice(1) : "Card");

/** Stripe's customer for the artist, made the first time. */
async function customerFor(expertId: string) {
  const stripe = stripeClient()!;
  const have = (await one<{ stripe_customer_id: string | null }>("SELECT stripe_customer_id FROM expert_profiles WHERE user_id = ?", expertId))?.stripe_customer_id;
  if (have) return have;
  const u = (await one<{ email: string; name: string }>("SELECT email, name FROM users WHERE id = ?", expertId))!;
  const c = await stripe.customers.create({ email: u.email, name: u.name, metadata: { user_id: expertId, side: "artist" } }, { idempotencyKey: `artist-customer-${expertId}` });
  await run("UPDATE expert_profiles SET stripe_customer_id = ? WHERE user_id = ?", c.id, expertId);
  return c.id;
}

/**
 * Starts saving a card with Stripe: the secret its form on the Payouts page opens with. Null when Stripe isn't set up
 * (the test card form is used instead). `consent`: the version of the agreement they ticked, kept with the checkout
 * and recorded with the card once Stripe has saved it (finishCardSetup).
 */
export async function cardSetupSecret(expertId: string, origin: string, consent: string = DEBIT_CONSENT_VERSION): Promise<string | null> {
  const stripe = stripeClient();
  if (!stripe) return null;
  const session = await stripe.checkout.sessions.create({
    mode: "setup",
    ui_mode: "embedded_page",
    currency: "usd",
    customer: await customerFor(expertId),
    allowed_payment_method_types: ["card"],
    // No Link box on a form that saves a card (the user, 2026-12-31: "yes hide link on both card forms"; Stripe showed its
    // "Save my information for faster checkout" box even with cards only). Link stays at purchase checkout (lib/payments.ts),
    // where it helps someone paying right now.
    wallet_options: { link: { display: "never" } },
    metadata: { expert_id: expertId, purpose: "artist_card", consent },
    setup_intent_data: { metadata: { expert_id: expertId }, description: "Card for what you may owe Blurbule" },
    return_url: `${origin}/studio/payouts/card?session_id={CHECKOUT_SESSION_ID}`,
  });
  return session.client_secret;
}

/**
 * The agreement a setup checkout was started with (cardSetupSecret's metadata), a version as lib/legal.ts writes them.
 * One started before it was kept there (2026-12-29) showed the website's wording of 2026-12-24, the only one then.
 */
const consentOf = (v: string | undefined) => (v && /^(app-)?\d{4}-\d{2}-\d{2}[a-z]?$/.test(v) ? v : "2026-12-24");

/** Stripe's setup checkout finished: the card it saved becomes theirs (checked with Stripe, never the redirect alone). */
export async function finishCardSetup(expertId: string, sessionId: string): Promise<boolean> {
  const stripe = stripeClient();
  if (!stripe) return false;
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["setup_intent.payment_method"] });
  if (session.mode !== "setup" || session.metadata?.expert_id !== expertId || session.status !== "complete") return false;
  const intent = session.setup_intent;
  if (!intent || typeof intent === "string" || intent.status !== "succeeded") return false;
  const pm = intent.payment_method;
  if (!pm || typeof pm === "string" || !pm.card) return false;
  const customer = typeof session.customer === "string" ? session.customer : session.customer?.id;
  if (customer) await stripe.customers.update(customer, { invoice_settings: { default_payment_method: pm.id } }).catch(() => {});
  await saveCard(expertId, { pm: pm.id, brand: pm.card.brand, last4: pm.card.last4, exp: `${String(pm.card.exp_month).padStart(2, "0")}/${String(pm.card.exp_year).slice(-2)}` }, consentOf(session.metadata?.consent));
  return true;
}

/** Test mode: Stripe's test numbers save as cards (4000 0000 0000 0341 saves, but every charge to it is declined). */
const TEST_CARDS: Record<string, string> = {
  "4242424242424242": "visa",
  "4000056655665556": "visa",
  "5555555555554444": "mastercard",
  "378282246310005": "amex",
  "6011111111111117": "discover",
  "4000000000000341": "visa",
};

/** One of Stripe's test numbers that test mode takes (digits only). */
export const isTestCardNumber = (number: string) => Object.hasOwn(TEST_CARDS, number);

/**
 * Test mode: one of Stripe's test numbers, read as Stripe would save it (also for learners' saved cards,
 * lib/learner-cards.ts). 4000 0000 0000 0002 is declined as Stripe declines it.
 */
/** The test card field a mistake is in, so a form can mark that field and take the person to it. */
export type TestCardField = "number" | "exp" | "cvc";

export function readTestCard(input: { number: string; exp: string; cvc: string }): { brand: string; last4: string; exp: string } | { error: string; field: TestCardField } {
  const number = input.number.replace(/[\s-]/g, "");
  if (number === "4000000000000002") return { error: "Your card was declined (test card for a decline).", field: "number" };
  const brand = TEST_CARDS[number];
  if (!brand) return { error: "In test mode, use a test card: 4242 4242 4242 4242 (or 4000 0000 0000 0341 for one that’s declined when charged).", field: "number" };
  const m = /^(\d{1,2})\s*\/\s*(\d{2})$/.exec(input.exp.trim());
  const month = m ? Number(m[1]) : 0;
  const year = m ? 2000 + Number(m[2]) : 0;
  const now = new Date();
  if (!m || month < 1 || month > 12 || year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1)) {
    return { error: "Enter the expiry date as MM/YY, in the future.", field: "exp" };
  }
  if (!/^\d{3,4}$/.test(input.cvc.trim())) return { error: "Enter the 3 or 4 digits on the back of the card.", field: "cvc" };
  return { brand, last4: number.slice(-4), exp: `${String(month).padStart(2, "0")}/${String(year).slice(-2)}` };
}

export async function saveTestCard(expertId: string, input: { number: string; exp: string; cvc: string }, consent: string = DEBIT_CONSENT_VERSION): Promise<{ ok: true } | { error: string }> {
  if (stripeClient()) return { error: "Cards are saved with Stripe’s form." };
  const card = readTestCard(input);
  if ("error" in card) return card;
  await saveCard(expertId, { pm: `test_pm_${card.last4}`, ...card }, consent);
  return { ok: true };
}

async function saveCard(expertId: string, c: { pm: string; brand: string; last4: string; exp: string }, consent: string) {
  const now = nowIso();
  await run(
    `UPDATE expert_profiles SET card_pm_id = ?, card_brand = ?, card_last4 = ?, card_exp = ?, card_saved_at = ?,
            debit_consent_at = ?, debit_consent_version = ?, card_keep_until = NULL WHERE user_id = ?`,
    c.pm, c.brand, c.last4, c.exp, now, now, consent, expertId,
  );
  // Anything they owe now is charged to it (waited for: work left running after a request may never finish).
  await collectArtistDebt(expertId).catch((err) => console.error(`[artist card] Charging artist ${expertId}'s new card failed.`, err));
  // Their published looks were waiting for it (the user, 2026-12-31; card-sql.LISTED): learners see them now, so the
  // reminders stop, and the learners they match are told once, as when their tax information goes in (saveTaxDetails).
  await run("UPDATE expert_profiles SET card_wait_since = NULL WHERE user_id = ?", expertId);
  if (await one("SELECT 1 FROM looks WHERE expert_id = ? AND status = 'published' AND kind = 'full' LIMIT 1", expertId)) {
    const tell = () =>
      import("./notifications")
        .then((m) => m.notifyNewMatch(expertId))
        .catch((err) => console.error(`[notifications] Telling ${expertId}'s matches failed.`, err));
    // After the answer where there is one (a form, the card webhook); straight away otherwise.
    try {
      after(tell);
    } catch {
      await tell();
    }
  }
}

/**
 * They ticked the website's card agreement (lib/legal.ts DEBIT_CONSENT_TEXT) for the card they saved in the iPhone app
 * under its shorter one, in a form that charges it for look spots or a team check, or before a renewal (the user
 * approved the card agreement proposal, 2026-12-29: asked once): recorded for that card, as if they had saved it here.
 */
export async function agreeFullCard(expertId: string) {
  await run(
    "UPDATE expert_profiles SET debit_consent_version = ?, debit_consent_at = ? WHERE user_id = ? AND card_pm_id IS NOT NULL AND debit_consent_version LIKE 'app-%'",
    DEBIT_CONSENT_VERSION, nowIso(), expertId,
  );
}

/**
 * Whether the artist has a card saved that can still be charged (needed before they sell tutorials or take bookings):
 * an expired one doesn't count.
 */
export const hasCard = async (expertId: string) => !!await usableCard(expertId);
