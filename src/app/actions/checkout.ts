"use server";

import { refresh } from "@/lib/refresh";
import { IN_APP_BUY, openedByApp, requireUser } from "@/lib/auth";
import { siteOrigin } from "@/lib/site";
import { run } from "@/lib/db";
import { getPayment, needsTaxPlace, setLearnerPlace, stillPayable, stripeClientSecret, type Payment } from "@/lib/payments";
import { isLivingCountry } from "@/lib/countries";
import { caPostalCode, CA_PROVINCES, provincesForPostalCode } from "@/lib/tax-text";

// What the checkout page asks the server (components/CheckoutMethods.tsx): Stripe's card form, for the payer's own
// payment, while it can still be paid.

type Answer<T> = T & { error?: string };

async function ownPayment(paymentId: string) {
  const user = await requireUser(undefined, `/checkout/${paymentId}`);
  const p = typeof paymentId === "string" ? await getPayment(paymentId) : undefined;
  return p && p.user_id === user.id ? p : null;
}

/** Why a payment can't be paid any more, in the learner's words. */
function closedReason(p: Payment | null) {
  if (!p) return "This checkout isn’t available.";
  if (p.status === "paid") return "You’ve already paid for this.";
  if (p.status === "authorized") return "You’ve already sent this request.";
  return p.kind === "live"
    ? "This time is no longer reserved for you, so nothing was charged. Choose a time again."
    : "This checkout has expired, so nothing was charged. Start again.";
}

/** Opens Stripe's form: the secret it starts with. */
export async function openCardCheckout(paymentId: string): Promise<Answer<{ clientSecret?: string }>> {
  const p = await ownPayment(paymentId);
  if (!p || !await stillPayable(p)) return { error: closedReason(p) };
  // A tutorial (or anything else digital) isn't paid for with a card in a page opened inside the iPhone app; a live
  // session or what's owed still is (Apple's rules 3.1.1 and 3.1.3(d); auth.openedByApp).
  if (p.kind !== "live" && p.kind !== "settle" && await openedByApp()) return { error: IN_APP_BUY };
  if (needsTaxPlace(p)) return { error: "Add your billing address first, for sales tax." };
  try {
    const clientSecret = await stripeClientSecret(p.id, await siteOrigin());
    return clientSecret ? { clientSecret } : { error: "Card payments aren’t available right now. Try again in a few minutes." };
  } catch (err) {
    console.error(`[checkout] Stripe's form for payment ${p.id} couldn't be opened.`, err);
    return { error: "The card form didn’t load. Refresh the page to try again." };
  }
}

/**
 * The newsletter box on the checkout page (the user, 2026-12-15), ticked or not: kept with the payment, and they're
 * subscribed once it goes through (lib/payments.ts, buyerNewsletter). Their own tutorial or live session only, while
 * it's still to pay. False when it couldn't be saved.
 */
export async function setCheckoutNewsletter(paymentId: string, on: boolean): Promise<boolean> {
  const p = await ownPayment(paymentId);
  if (!p || p.kind === "settle" || p.status !== "pending") return false;
  return Number((await run("UPDATE payments SET newsletter = ? WHERE id = ? AND status = 'pending'", on ? 1 : 0, p.id)).changes) === 1;
}

export type TaxPlaceState = { error?: string; fieldErrors?: Record<string, string> } | undefined;

/**
 * Where the learner lives, for GST/HST (lib/sales-tax.ts): asked on the checkout page while Blurbule charges it, and kept
 * on their account for next time. In Canada, their postal code says which province (and the territory, for one starting
 * with X). The checkout's total is worked out again (payments.setLearnerPlace).
 */
export async function setTaxPlace(paymentId: string, _prev: TaxPlaceState, formData: FormData): Promise<TaxPlaceState> {
  const p = await ownPayment(paymentId);
  if (!p || p.kind === "settle" || p.status !== "pending") return { error: closedReason(p) };
  const country = String(formData.get("country") ?? "").trim().toUpperCase();
  if (!isLivingCountry(country)) return { fieldErrors: { country: "Choose your billing country." } };
  let province: string | null = null;
  let postalCode: string | null = null;
  if (country === "CA") {
    postalCode = caPostalCode(String(formData.get("postal_code") ?? ""));
    if (!postalCode) return { fieldErrors: { postal_code: "Enter your postal code, like K1A 0B1." } };
    const could = provincesForPostalCode(postalCode);
    const chosen = String(formData.get("province") ?? "").trim().toUpperCase();
    province = could.length === 1 ? could[0] : could.includes(chosen) ? chosen : null;
    if (!province) {
      return { fieldErrors: { province: `Choose ${could.map((c) => CA_PROVINCES[c]).join(" or ")}.` } };
    }
  }
  const done = await setLearnerPlace(p.id, { country, province, postalCode });
  if (done.error) return { error: done.error };
  refresh();
  return undefined;
}
