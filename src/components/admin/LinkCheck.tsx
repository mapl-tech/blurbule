"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { checkLinkByHand } from "@/app/actions/admin";

/** One of the two answers, saying it's being saved while it is. */
function Answer({ children, tone }: { children: ReactNode; tone: "yes" | "no" }) {
  const { pending } = useFormStatus();
  return (
    <button disabled={pending} className={`btn btn-sm ${tone === "yes" ? "btn-secondary" : "btn-ghost text-danger"}`}>
      {pending ? "Saving…" : children}
    </button>
  );
}

/**
 * Our team's answer on a store link the checker couldn't open (the Affiliates page; the user, 2026-12-15): it's the
 * product the artist named, so learners get it, or a different one, so the artist is asked to fix it.
 */
export function LinkCheck({ productId, product }: { productId: string; product: string }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <form action={checkLinkByHand.bind(null, productId, true)}>
        <Answer tone="yes">
          It matches<span className="sr-only">: the link is for {product}</span>
        </Answer>
      </form>
      <form action={checkLinkByHand.bind(null, productId, false)}>
        <Answer tone="no">
          Different product<span className="sr-only"> from {product}</span>
        </Answer>
      </form>
    </div>
  );
}
