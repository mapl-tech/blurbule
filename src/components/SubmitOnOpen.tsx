"use client";

import { useEffect, useRef } from "react";

/**
 * Sends the form it sits in as soon as the page opens, so following an emailed link is the whole step (the user,
 * 2026-12-15: "clicking the confirmation link should suffice as accepting"). Mail scanners that open links without
 * running the page don't send it. Without JavaScript, the form's own button is still there.
 */
export function SubmitOnOpen() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    ref.current?.closest("form")?.requestSubmit();
  }, []);
  return <span ref={ref} hidden />;
}
