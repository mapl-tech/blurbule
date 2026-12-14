import type Stripe from "stripe";
import { settleCheckout, stripeWebhookClient } from "@/lib/payments";
import { recordStripeDispute } from "@/lib/disputes";
import { finishCardSetup } from "@/lib/artist-card";

// Stripe → Blurbule, at /api/stripe/webhook, signed with STRIPE_WEBHOOK_SECRET. The events to send it:
//   checkout.session.completed  a payment went through (also confirmed on the return page, so either path works; a
//                               live session's is a hold on the card, charged once the artist confirms), or an artist
//                               saved their card (also confirmed when they come back to the Payouts page).
//   charge.dispute.created, charge.dispute.updated, charge.dispute.closed
//                               a learner's bank disputed a payment (lib/disputes.ts): recorded for our team, and the
//                               artist's payment for it waits until it's decided.
export async function POST(req: Request) {
  const stripe = stripeWebhookClient();
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!stripe || !secret) return new Response("Stripe not configured", { status: 404 });
  const sig = req.headers.get("stripe-signature");
  if (!sig) return new Response("Missing signature", { status: 400 });
  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, secret);
  } catch {
    return new Response("Bad signature", { status: 400 });
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    if (session.mode === "setup") {
      const expertId = session.metadata?.expert_id;
      if (expertId) await finishCardSetup(expertId, session.id);
    } else {
      const paymentId = session.metadata?.payment_id;
      if (paymentId) await settleCheckout(paymentId, session);
    }
  }
  if (event.type === "charge.dispute.created" || event.type === "charge.dispute.updated" || event.type === "charge.dispute.closed") {
    await recordStripeDispute(event.data.object);
  }
  return Response.json({ received: true });
}
