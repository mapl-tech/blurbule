"use client";

import { useRef, useState } from "react";
import { setCheckoutNewsletter } from "@/app/actions/checkout";
import { NewsletterTick } from "./AuthForms";

/**
 * The newsletter box on the checkout page (the user, 2026-12-15), at the bottom of the card form ("put the newsletter
 * box on the bottom not top"): just above the test form's button, and under Stripe's form, whose Pay button is inside
 * it and out of our reach. Each tick is saved with the payment straight away, and they're subscribed once it goes
 * through. Shown only to someone not already getting it.
 */
export function CheckoutNewsletter({ paymentId, initial }: { paymentId: string; initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [failed, setFailed] = useState(false);
  // Only the latest tick's answer counts (server actions run one after another, so it's also the one saved last).
  const latest = useRef(0);

  const change = async (next: boolean) => {
    setOn(next);
    setFailed(false);
    const call = ++latest.current;
    const saved = await setCheckoutNewsletter(paymentId, next).catch(() => false);
    if (call !== latest.current) return;
    if (!saved) {
      setOn(!next);
      setFailed(true);
    }
  };

  return (
    <div className="rounded-[20px] bg-paper-2 p-4">
      <NewsletterTick checked={on} onChange={change} />
      {failed && (
        <p className="mt-2 text-label font-semibold text-danger" role="alert">
          That didn’t save. Check your connection and try again.
        </p>
      )}
    </div>
  );
}
