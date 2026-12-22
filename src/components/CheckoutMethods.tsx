"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { openCardCheckout } from "@/app/actions/checkout";

// How people pay on Blurbule's checkout page (the user, 2026-12-12: Stripe only: cards, Apple Pay, Google Pay and Link,
// on Blurbule's own page): Stripe's form, which shows Apple Pay or Google Pay on the devices that have them and Link for
// people who've saved a card with it. Card details go straight to Stripe and never pass through Blurbule. In test mode
// the test card form stands in for Stripe's (children). StripeEmbedded is also how artists save their card.

type EmbeddedCheckout = { mount: (el: HTMLElement) => void; destroy: () => void };
type StripeJs = {
  createEmbeddedCheckoutPage?: (o: { fetchClientSecret: () => Promise<string> }) => Promise<EmbeddedCheckout>;
  initEmbeddedCheckout?: (o: { fetchClientSecret: () => Promise<string> }) => Promise<EmbeddedCheckout>;
};

declare global {
  interface Window {
    Stripe?: (key: string) => StripeJs;
  }
}

/** Each outside script once per page, however many times it's asked for. */
const scripts = new Map<string, Promise<void>>();
function loadScript(src: string) {
  let loading = scripts.get(src);
  if (!loading) {
    loading = new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        scripts.delete(src);
        s.remove();
        reject(new Error(`${src} didn't load`));
      };
      document.head.appendChild(s);
    });
    scripts.set(src, loading);
  }
  return loading;
}

/** The lock and the line that card details go to Stripe, under any card form. `paying`: on checkout, where Stripe takes the payment. */
export function CardSafety({ paying = false }: { paying?: boolean }) {
  return (
    <p className="flex items-start gap-2 text-label text-ink-2">
      <svg viewBox="0 0 20 20" aria-hidden className="mt-0.5 size-4 shrink-0">
        <rect x="4" y="9" width="12" height="8.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M7 9V6.5a3 3 0 0 1 6 0V9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      {paying ? "Stripe takes the payment, and your card details go straight to them." : "Card details go straight to Stripe."} We never see your full
      card number.
    </p>
  );
}

export function CheckoutMethods({
  paymentId,
  stripeKey,
  children,
  extra,
}: {
  paymentId: string;
  /** Stripe's publishable key; null in test mode, when the test form (children) is shown instead. */
  stripeKey: string | null;
  children?: ReactNode;
  /**
   * Under Stripe's form, whose Pay button is inside it: the newsletter box (CheckoutNewsletter). The test form shows it
   * above its own button instead, so it's left out here in test mode.
   */
  extra?: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const fetchSecret = useCallback(async () => {
    const r = await openCardCheckout(paymentId);
    if (!r.clientSecret) throw new Error(r.error ?? "The card form didn’t load. Refresh the page to try again.");
    return r.clientSecret;
  }, [paymentId]);

  return (
    <div className="flex flex-col gap-5">
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      {stripeKey ? <StripeEmbedded stripeKey={stripeKey} fetchSecret={fetchSecret} onError={setError} /> : children}
      {stripeKey && extra}
      <CardSafety paying />
    </div>
  );
}

/**
 * Stripe's embedded form: cards, plus Apple Pay, Google Pay and Link where the device and person have them, for paying
 * or (with a setup session) saving a card. `fetchSecret` gets the session's secret from the server, and throws with the
 * words to show when it can't.
 */
export function StripeEmbedded({
  stripeKey,
  fetchSecret,
  onError,
  loadingText = "Loading the card form…",
}: {
  stripeKey: string;
  fetchSecret: () => Promise<string>;
  onError: (e: string | null) => void;
  loadingText?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let gone = false;
    let checkout: EmbeddedCheckout | null = null;
    loadScript("https://js.stripe.com/endive/stripe.js")
      .then(async () => {
        if (gone || !window.Stripe || !box.current) return;
        const stripe = window.Stripe(stripeKey);
        const create = stripe.createEmbeddedCheckoutPage ?? stripe.initEmbeddedCheckout;
        if (!create) throw new Error("Stripe's embedded checkout isn't available");
        const opened = await create.call(stripe, {
          fetchClientSecret: async () => {
            try {
              return await fetchSecret();
            } catch (err) {
              onError((err as Error).message || "The card form didn’t load. Refresh the page to try again.");
              throw err;
            }
          },
        });
        if (gone) return opened.destroy();
        checkout = opened;
        opened.mount(box.current);
        setState("ready");
      })
      .catch(() => {
        if (!gone) setState("failed");
      });
    return () => {
      gone = true;
      checkout?.destroy();
    };
  }, [stripeKey, fetchSecret, onError]);

  return (
    <div>
      {state === "loading" && (
        <p className="flex min-h-40 items-center justify-center rounded-[20px] border border-line text-small text-ink-2" role="status">
          {loadingText}
        </p>
      )}
      {state === "failed" && (
        <p className="notice notice-error" role="alert">
          The card form didn’t load. Check your connection and refresh the page.
        </p>
      )}
      <div ref={box} />
    </div>
  );
}
