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

export function Analytics() {
  const pathname = usePathname();
  const [choice, setChoice] = useState<Choice>(null);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const counted = useRef<string | null>(null);
  const card = useRef<HTMLElement>(null);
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
      setOpen(true);
      setAsked(true);
    };
    addEventListener(OPEN_EVENT, reopen);
    return () => removeEventListener(OPEN_EVENT, reopen);
  }, []);

  useEffect(() => {
    if (asked && open) card.current?.focus();
  }, [asked, open]);

  // While the card is up, the page keeps whatever has keyboard focus clear of it (WCAG 2.4.11): the browser scrolls a
  // focused link or button above the card instead of leaving it underneath. Its old bottom padding comes back on close.
  const shown = !!GA_ID && ready && open && !unCounted(pathname);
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
    setAsked(false);
  };

  return (
    // A small note in the bottom-right corner (the user, 2026-12-31: "the cookie banner should be on bottom", "cookie
    // banner should be bottom left and make it less disruptive", then, once Netlify's badge was gone and the note sat over
    // the portal's side menu, "move that bottom right"). From 640px it sits in the corner; narrower, it spans the screen
    // above the pages' sticky action bars. While it shows, the legal pages' Contents button moves up above it
    // (globals.css, data-cookie-card). Accept and Decline look the same: neither is pushed.
    <div className="pointer-events-none fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 sm:bottom-5 sm:left-auto sm:right-5">
      <section
        ref={card}
        tabIndex={-1}
        aria-labelledby={`${id}-h`}
        className="pointer-events-auto card w-full rounded-2xl px-4 py-3.5 shadow-soft outline-none focus-visible:outline-3 focus-visible:outline-berry sm:w-[24.5rem]"
        data-cookie-card
      >
        <h2 id={`${id}-h`} className="text-[15px] leading-snug font-semibold text-ink">
          Can we count your visit?
        </h2>
        <p className="mt-0.5 text-small text-ink-2">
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
        <div className="mt-3 grid grid-cols-2 gap-2">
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
        onClick={() => {
          dispatchEvent(new Event(OPEN_EVENT));
          scrollTo({ top: 0 });
        }}
        className="inline-flex min-h-11 min-w-11 cursor-pointer items-center text-label text-ink-2 hover:text-rose-700"
      >
        Cookie settings
      </button>
    </li>
  );
}
