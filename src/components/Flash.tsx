"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";

/** Confirmations for things that end somewhere else: the page they land on shows what happened. */
const MESSAGES = {
  deleted: "Your face data is deleted: your photo, measurements, features, skin tone, undertone and skin type.",
  closed: "Your account is deleted. Thank you for being part of Blurbule.",
  reset: "Your new password is saved and you’re logged in. Every other device has been logged out.",
  // The first proof of an address nobody had confirmed (lib/account.ts, startFresh): by a reset link, then by Google.
  fresh: "Your name and new password are saved, and you’re logged in. Take a new face photo to carry on.",
  "fresh-google":
    "You’re logged in with Google. This email address hadn’t been confirmed before, so in case someone else signed up with it by mistake, the account now has your name from Google and no face photo. Take a new one to carry on.",
} as const;
const KEYS = Object.keys(MESSAGES) as (keyof typeof MESSAGES)[];

export function Flash() {
  const params = useSearchParams();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const key = KEYS.find((k) => params.get(k) === "1");
  if (!key || dismissed === key) return null;
  return (
    <div className="container-page pt-4">
      <div className="notice notice-success flex items-start justify-between gap-4" role="status">
        <p>{MESSAGES[key]}</p>
        <button
          type="button"
          onClick={() => setDismissed(key)}
          className="-my-2 -mr-2 flex size-11 shrink-0 items-center justify-center rounded-[10px] text-[22px] leading-none hover:bg-black/5"
          aria-label="Dismiss"
        >
          <span aria-hidden>×</span>
        </button>
      </div>
    </div>
  );
}
