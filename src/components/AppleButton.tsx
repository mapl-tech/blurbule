"use client";

import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};
/** The device's time zone, once in the browser ("" while rendering on the server). */
const useDeviceZone = () => useSyncExternalStore(noSubscribe, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => "");

/**
 * "Continue with Apple", as Apple's Human Interface Guidelines ask: Apple's own black button, the picture Apple's button
 * service makes (appleid.cdn-apple.com/appleid/button: black, no border, capsule, 48 tall, the "Continue" title), kept
 * on this site so no visit goes to Apple until someone presses it. It sits in a black pill the height of every button
 * here, so it's as wide as Continue with Google beside it ("no smaller than other sign-in buttons"), and the picture's
 * rounded ends disappear into it. The picture's words are the link's name. A plain link, not a Next one: it goes to a
 * route that leaves for Apple, so nothing should prefetch it. In the browser it carries the device's time zone (?tz), so
 * an account made with Apple starts in it, as one made with the sign-up form does.
 */
export function AppleButton({ href, className = "" }: { href: string; className?: string }) {
  const zone = useDeviceZone();
  const to = zone ? `${href}${href.includes("?") ? "&" : "?"}tz=${encodeURIComponent(zone)}` : href;
  return (
    <a href={to} className={`btn w-full overflow-hidden bg-black p-0 font-semibold text-white ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/apple/continue-with-apple.png"
        srcSet="/brand/apple/continue-with-apple@2x.png 2x, /brand/apple/continue-with-apple@3x.png 3x"
        width={260}
        height={48}
        alt="Continue with Apple"
        draggable={false}
        // Never squeezed: in a pill narrower than the picture (no screen here is), its black ends are cut, not its words.
        className="block h-12 w-[260px] max-w-full shrink-0 select-none object-cover object-center"
      />
    </a>
  );
}
