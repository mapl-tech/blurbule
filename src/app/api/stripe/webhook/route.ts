import type Stripe from "stripe";
import { checkStripeRefund, noticeFraudWarning, settleCheckout, stripeWebhookClient } from "@/lib/payments";
import { recordStripeDispute } from "@/lib/disputes";
import { finishCardSetup } from "@/lib/artist-card";
import { finishLearnerCardSetup } from "@/lib/learner-cards";

// Stripe → Blurbule, at /api/stripe/webhook, signed with STRIPE_WEBHOOK_SECRET. The events to send it:
//   checkout.session.completed  a payment went through (also confirmed on the return page, so either path works; a
//                               live session's is a hold on the card, charged once the artist confirms), or an artist
//                               saved their card (also confirmed when they come back to the Payouts page), or a learner
//                               saved one for checkout (also confirmed when they come back to the Payments page).
//   charge.dispute.created, charge.dispute.updated, charge.dispute.closed
//                               a learner's bank disputed a payment (lib/disputes.ts): recorded for our team, and the
//                               artist's payment for it waits until it's decided.
//   refund.created, refund.updated, refund.failed, charge.refund.updated
//                               a refund made outside the site (Stripe's dashboard), or one Stripe took and then failed:
//                               our team is emailed (payments.checkStripeRefund; logic audit 2026-12-18, #14).
//   radar.early_fraud_warning.created
//                               the card's bank says a payment may be fraud, before any dispute: our team is emailed,
//                               to refund it while that's cheaper (payments.noticeFraudWarning; money audit 2026-12-19).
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
      // A card a learner saved on their Payments page (lib/learner-cards.ts), also finished on its return page.
      const learnerId = session.metadata?.purpose === "learner_card" ? session.metadata.user_id : undefined;
      if (learnerId) await finishLearnerCardSetup(learnerId, session.id);
    } else {
      const paymentId = session.metadata?.payment_id;
      if (paymentId) await settleCheckout(paymentId, session);
    }
  }
  if (event.type === "charge.dispute.created" || event.type === "charge.dispute.updated" || event.type === "charge.dispute.closed") {
    await recordStripeDispute(event.data.object);
  }
  if (event.type === "refund.created" || event.type === "refund.updated" || event.type === "refund.failed" || event.type === "charge.refund.updated") {
    await checkStripeRefund(event.data.object);
  }
  if (event.type === "radar.early_fraud_warning.created") await noticeFraudWarning(event.data.object);
  return Response.json({ received: true });
}
