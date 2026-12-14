"use server";

import { requireUser } from "@/lib/auth";
import { siteOrigin } from "@/lib/site";
import { getPayment, stillPayable, stripeClientSecret, type Payment } from "@/lib/payments";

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
  try {
    const clientSecret = await stripeClientSecret(p.id, await siteOrigin());
    return clientSecret ? { clientSecret } : { error: "Card payments aren’t available right now. Try again in a few minutes." };
  } catch (err) {
    console.error(`[checkout] Stripe's form for payment ${p.id} couldn't be opened.`, err);
    return { error: "The card form didn’t load. Refresh the page to try again." };
  }
}
