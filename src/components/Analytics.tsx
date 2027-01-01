"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { cleanPath } from "@/lib/analytics-path";

/**
 * Visitor counts with Google Analytics (the user, 2026-12-30: "help me track visitors to the site", answered "Google
 * Analytics"), only with consent. Off unless NEXT_PUBLIC_GA_ID holds the site's Measurement ID (G-…), set on Netlify.
 *
 * Nothing from Google loads until someone chooses Accept on the cookie card: Decline, or no choice at all, and no script,
 * no cookie, no request. Accept and Decline are the same size and weight (no nudging). The choice is kept in this browser
 * (localStorage) so we don't ask again, and Cookie settings in the footer opens the card to change it; declining after
 * accepting stops Google Analytics and removes its cookies. Never on our team's admin pages.
 *
 * What's sent is trimmed (cleanPath): no query string except campaign tags (utm_*), no codes that identify a session,
 * payment, account or link, and only the site's name for a referrer from another site. Google signals and ad
 * personalisation are off (Consent Mode: ads denied). The card sits under the header, at the top of the page, not
 * pinned to the screen, so it never covers a form or the deck as someone scrolls.
 */

const GA_ID = /^G-[A-Z0-9]{4,20}$/.test(process.env.NEXT_PUBLIC_GA_ID ?? "") ? process.env.NEXT_PUBLIC_GA_ID! : null;
const CHOICE = "blurbule-analytics";
const OPEN_EVENT = "mmu:cookie-settings";

type Choice = "yes" | "no" | null;
type Gtag = (...args: unknown[]) => void;
declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
  }
}

/** Is Google Analytics set up for this site? (The footer's Cookie settings shows only then.) */
export const analyticsOn = () => !!GA_ID;

function readChoice(): Choice {
  try {
    const v = localStorage.getItem(CHOICE);
    return v === "yes" || v === "no" ? v : null;
  } catch {
    return null;
  }
}

/** Pages only our team uses: never counted, and no card. */
const unCounted = (path: string) => path === "/admin" || path.startsWith("/admin/");
/**
 * Where the card doesn't come up by itself (the user, 2026-12-31: "The cookie banner should not be shown when users log
 * in"): the log-in and sign-up pages, and every page once they're signed in. Analytics stays off for them unless they
 * said yes before, and Cookie settings in the footer still opens the card.
 */
const SIGN_IN_PAGES = ["/login", "/signup", "/forgot-password", "/reset-password"];
const signInPage = (path: string) => SIGN_IN_PAGES.some((p) => path === p || path.startsWith(`${p}/`));

/** Where they came from: a page of ours, trimmed the same way, or just the other site's address. */
function cleanReferrer(): string | undefined {
  if (!document.referrer) return undefined;
  try {
    const ref = new URL(document.referrer);
    return ref.origin === location.origin ? `${location.origin}${cleanPath(ref.pathname)}` : `${ref.origin}/`;
  } catch {
    return undefined;
  }
}

function startGoogle(id: string) {
  if (window.gtag) {
    (window as unknown as Record<string, unknown>)[`ga-disable-${id}`] = false;
    window.gtag("consent", "update", { analytics_storage: "granted" });
    return;
  }
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    // gtag.js reads the arguments object itself.
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  window.gtag("consent", "default", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "granted" });
  window.gtag("js", new Date());
  window.gtag("config", id, {
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    page_location: `${location.origin}${cleanPath(location.pathname, location.search)}`,
  });
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(s);
}

function stopGoogle(id: string) {
  (window as unknown as Record<string, unknown>)[`ga-disable-${id}`] = true;
  window.gtag?.("consent", "update", { analytics_storage: "denied" });
  // Its cookies go: _ga and _ga_<id>, set on this host or the site's own domain.
  const host = location.hostname.split(".");
  for (const name of document.cookie.split(";").map((c) => c.split("=")[0].trim()).filter((n) => n === "_ga" || n.startsWith("_ga_"))) {
    for (let i = 0; i < host.length - 1 || i === 0; i++) {
      const domain = host.slice(i).join(".");
      document.cookie = `${name}=; Max-Age=0; path=/; domain=${domain}`;
      document.cookie = `${name}=; Max-Age=0; path=/; domain=.${domain}`;
    }
    document.cookie = `${name}=; Max-Age=0; path=/`;
  }
}

function sendPageView() {
  if (!window.gtag) return;
  window.gtag("set", { page_location: `${location.origin}${cleanPath(location.pathname, location.search)}`, page_referrer: cleanReferrer(), page_title: document.title });
  window.gtag("event", "page_view");
}

export function Analytics({ signedIn = false }: { signedIn?: boolean }) {
  const pathname = usePathname();
  const [choice, setChoice] = useState<Choice>(null);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const counted = useRef<string | null>(null);
  const card = useRef<HTMLElement>(null);
  // What had focus when Cookie settings opened the card (the footer button): focus goes back there after the answer.
  const opener = useRef<HTMLElement | null>(null);
  const [asked, setAsked] = useState(false);
  const id = useId();

  // What they chose before, read once the page runs (it lives in this browser), and the footer's Cookie settings.
  useEffect(() => {
    if (!GA_ID) return;
    const c = readChoice();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setChoice(c);
    setOpen(c === null);
    setReady(true);
    // Opened from the footer: keyboard and screen reader users are taken to it.
    const reopen = () => {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOpen(true);
      setAsked(true);
    };
    addEventListener(OPEN_EVENT, reopen);
    return () => removeEventListener(OPEN_EVENT, reopen);
  }, []);

  useEffect(() => {
    // The card is fixed in the corner, always in view: the page stays where it is.
    if (asked && open) card.current?.focus({ preventScroll: true });
  }, [asked, open]);

  // While the card is up, the page keeps whatever has keyboard focus clear of it (WCAG 2.4.11): the browser scrolls a
  // focused link or button above the card instead of leaving it underneath. Its old bottom padding comes back on close.
  // Asked for from Cookie settings, it comes up anywhere; by itself, only for visitors away from the sign-in pages.
  const shown = !!GA_ID && ready && open && !unCounted(pathname) && (asked || (!signedIn && !signInPage(pathname)));
  useEffect(() => {
    const el = card.current;
    if (!shown || !el) return;
    const html = document.documentElement;
    const before = html.style.scrollPaddingBottom;
    const base = parseFloat(getComputedStyle(html).scrollPaddingBottom) || 0;
    const fit = () => {
      html.style.scrollPaddingBottom = `${Math.max(base, Math.ceil(innerHeight - el.getBoundingClientRect().top) + 12)}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      removeEventListener("resize", fit);
      html.style.scrollPaddingBottom = before;
    };
  }, [shown]);

  // Each page opened, once, after a yes. Client-side page changes too; never our team's pages.
  useEffect(() => {
    if (!GA_ID || choice !== "yes" || unCounted(pathname)) return;
    startGoogle(GA_ID);
    const key = `${pathname}${location.search}`;
    if (counted.current === key) return;
    counted.current = key;
    // After the page's own title is in place.
    const t = setTimeout(sendPageView, 0);
    return () => clearTimeout(t);
  }, [choice, pathname]);

  if (!shown) return null;

  const choose = (c: "yes" | "no") => {
    try {
      localStorage.setItem(CHOICE, c);
    } catch {}
    if (c === "no") stopGoogle(GA_ID);
    setChoice(c);
    setOpen(false);
    if (asked && opener.current?.isConnected) opener.current.focus();
    opener.current = null;
    setAsked(false);
  };

  return (
    // A small, quiet note in the bottom-left corner (the user, 2026-12-31: "The cookie banner should be in the bottom left
    // of the screen and not be too prominant"; earlier "cookie banner should be bottom left and make it less
    // disruptive"). It was moved right while it sat over the portal's side menu; it no longer comes up for anyone signed
    // in, so the corner is free. The same words as before, run together, and two equal buttons: Accept and Decline look
    // the same, neither is pushed.
    // Narrower than 640px it spans the screen above the pages' sticky action bars, 16px from each edge like the legal
    // pages' Contents button (Sentinel's mobile gutter).
    <div className="pointer-events-none fixed inset-x-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 sm:right-auto sm:bottom-4 sm:left-4">
      <section
        ref={card}
        tabIndex={-1}
        aria-labelledby={`${id}-h`}
        // Opened from Cookie settings, Escape closes it with the answer unchanged and takes focus back to that button.
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !asked) return;
          e.stopPropagation();
          setOpen(false);
          setAsked(false);
          if (opener.current?.isConnected) opener.current.focus();
          opener.current = null;
        }}
        className="pointer-events-auto w-full rounded-xl border border-line bg-card px-3.5 py-3 shadow-sm outline-none focus-visible:outline-3 focus-visible:outline-berry sm:w-[22rem]"
        data-cookie-card
      >
        <p className="text-small text-ink-2">
          <span id={`${id}-h`} className="font-semibold text-ink">
            Can we count your visit?
          </span>{" "}
          Google Analytics cookies, no ads.{" "}
          <a href="/privacy#cookies-and-device-storage" className="link whitespace-nowrap">
            Cookie details
          </a>
        </p>
        {choice && (
          <p className="mt-1 text-small text-ink-2" role="status">
            Right now: {choice === "yes" ? "accepted" : "declined"}.
          </p>
        )}
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => choose("yes")}>
            Accept
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => choose("no")}>
            Decline
          </button>
        </div>
      </section>
    </div>
  );
}

/** The footer's Cookie settings: opens the card again. Only when Google Analytics is set up. */
export function CookieSettingsButton() {
  if (!GA_ID) return null;
  return (
    <li>
      <button
        type="button"
        // No jump to the top any more: that was for when the card sat under the header (2026-12-30). It opens in the
        // bottom corner, in view wherever the page is.
        onClick={() => dispatchEvent(new Event(OPEN_EVENT))}
        className="inline-flex min-h-11 min-w-11 cursor-pointer items-center text-label text-ink-2 hover:text-rose-700"
      >
        Cookie settings
      </button>
    </li>
  );
}
