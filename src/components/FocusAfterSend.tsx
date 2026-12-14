"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

// When a learner sends their checklist or a problem report, the server swaps the form for what they sent
// (LearnerCheckSection), and the focused button goes with it. The form marks the payment here as it sends, and the
// result takes the focus when it arrives, so keyboard and screen-reader users hear that it went through. A page opened
// later, with nothing just sent, leaves the focus where it is; so does a mark more than a minute old (a send cut short
// by leaving the page).
const KEY = "blurbule:sent";
const FRESH_MS = 60_000;

export function markSent(paymentId: string) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ id: paymentId, at: Date.now() }));
  } catch {}
}

function takeMark(paymentId: string) {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return false;
    const mark = JSON.parse(raw) as { id?: unknown; at?: unknown };
    if (mark.id !== paymentId) return false;
    sessionStorage.removeItem(KEY);
    return typeof mark.at === "number" && Date.now() - mark.at < FRESH_MS;
  } catch {
    return false;
  }
}

/** The server answered with an error, so the form stays: nothing to focus. */
export function clearSent() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}

export function FocusAfterSend({
  paymentId,
  labelledBy,
  describedBy,
  className,
  children,
}: {
  paymentId: string;
  labelledBy: string;
  describedBy?: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [justSent, setJustSent] = useState(false);
  // Before the first paint, so the settle-in starts from nothing rather than flashing the card first.
  useLayoutEffect(() => {
    // The mark lives in sessionStorage, which only the browser has, so it's read after hydration, once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (takeMark(paymentId)) setJustSent(true);
  }, [paymentId]);
  useEffect(() => {
    if (justSent) ref.current?.focus();
  }, [justSent]);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className={["focus-result", justSent && "sent-in", className].filter(Boolean).join(" ")}
    >
      {children}
    </div>
  );
}
