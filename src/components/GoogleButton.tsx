"use client";

import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};
/** The device's time zone, once in the browser ("" while rendering on the server). */
const useDeviceZone = () => useSyncExternalStore(noSubscribe, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => "");

/**
 * "Continue with Google", as Google's sign-in branding asks: their four-colour G, unchanged, beside the words, on white
 * with a grey edge and near-black text. A plain link, not a Next one: it goes to a route that leaves for Google, so
 * nothing should prefetch it. In the browser it carries the device's time zone (?tz), so an account made with Google
 * starts in it, as one made with the sign-up form does.
 */
export function GoogleButton({ href, label = "Continue with Google", className = "" }: { href: string; label?: string; className?: string }) {
  const zone = useDeviceZone();
  const to = zone ? `${href}${href.includes("?") ? "&" : "?"}tz=${encodeURIComponent(zone)}` : href;
  return (
    <a
      href={to}
      className={`btn w-full gap-3 border border-[#747775] bg-white font-semibold text-[#1f1f1f] hover:bg-[#f3f3f3] ${className}`}
    >
      <GoogleMark className="size-5 shrink-0" />
      {label}
    </a>
  );
}

/** Google's G mark, in its own colours. */
export function GoogleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** A line with a word in the middle, between two ways of doing the same thing. */
export function OrDivider({ label = "or" }: { label?: string }) {
  return (
    <div className="my-6 flex items-center gap-4">
      <span aria-hidden className="h-px flex-1 bg-line" />
      <span className="text-label text-ink-2">{label}</span>
      <span aria-hidden className="h-px flex-1 bg-line" />
    </div>
  );
}
