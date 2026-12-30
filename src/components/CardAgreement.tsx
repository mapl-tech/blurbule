"use client";

import Link from "next/link";
import { useId } from "react";
import { DEBIT_CONSENT_APP_TEXT, DEBIT_CONSENT_TEXT } from "@/lib/legal";

// The artist's card agreement (lib/legal.ts): the website's, the iPhone app's shorter one on pages the app opens, and the
// box that asks once for the website's before a card saved in the app is charged for look spots or a team check (the
// user approved the card agreement proposal, 2026-12-29: previews/2026-12-29-card-agreement).

/**
 * The card agreement's words: the website's, or on a page the iPhone app opens the app's (`inApp`). Its "Terms of
 * Service" links to where the terms list every charge (Artist payouts), in a new tab, so the form here stays as it was
 * left.
 */
export function CardAgreementWords({ inApp = false }: { inApp?: boolean }) {
  const text = inApp ? DEBIT_CONSENT_APP_TEXT : DEBIT_CONSENT_TEXT;
  const parts = text.split("Terms of Service");
  if (parts.length !== 2) return <>{text}</>;
  return (
    <>
      {parts[0]}
      <Link href="/terms#artist-payouts" target="_blank" className="link">
        Terms of Service<span className="sr-only"> (opens in a new tab)</span>
      </Link>
      {parts[1]}
    </>
  );
}

/**
 * In a form that charges a card saved in the iPhone app for look spots or a team check, or before a renewal: why it's
 * asked, in one line, then the website's agreement in full beside its box, never ticked for them (no pre-ticked
 * consent), asked once (actions/studio.ts cardAgreed records it with the card). Sent as agree_card; left unticked, the
 * form says so under the box, and the button beside it stays as it was, so nothing is hidden from them.
 */
export function CardAgreementBox({ error, className = "mt-5" }: { error?: string; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <p id={`${id}-why`} className="text-small text-ink-2">
        You saved this card in the Blurbule app, where it’s only for what you owe. To use it for look spots and team checks
        too, agree once:
      </p>
      <label className="card mt-2 flex cursor-pointer gap-3 p-4">
        <input
          type="checkbox"
          name="agree_card"
          aria-describedby={error ? `${id}-why ${id}-err` : `${id}-why`}
          aria-invalid={error ? true : undefined}
          className="mt-1 size-5 shrink-0 accent-[var(--berry)]"
        />
        <span className="text-small text-ink">
          <CardAgreementWords />
        </span>
      </label>
      {error && (
        <p id={`${id}-err`} className="mt-1.5 text-label text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
