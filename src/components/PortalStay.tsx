"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { IN_PORTAL, isPortalPath, portalHref } from "@/lib/portal-links";

/** How long the website's header may stay out of sight while a portal page is on its way, at most. */
const NAV_HIDE_MS = 8000;
let hideTimer: number | undefined;
/** The part of the next page a link in the portal asked for (the Library's #tutorial: a look's video), until it's in. */
let pendingPart: string | null = null;

/** The website's header out of sight until the next portal page is in (globals.css html[data-portal-nav]). */
function hideSiteHeader() {
  document.documentElement.dataset.portalNav = "1";
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    delete document.documentElement.dataset.portalNav;
    pendingPart = null;
  }, NAV_HIDE_MS);
}

/**
 * Keeps someone in their portal (the user, 2027-01-01: "pages opened from within the portal should have the portal
 * header. pages outside the portal should have the home page header"), from inside the portal's frame:
 * - a link in the portal to one of the website's pages the portal opens (a look, an artist, booking) opens it in the
 *   portal (lib/portal-links.ts), as do "open in a new tab" and the keyboard;
 * - going from one portal page to another, the website's header stays out of sight until the next page is in, where it
 *   used to show for a moment while that page loaded.
 * Links elsewhere (View website, Help, the legal pages) leave the portal, and the website's header shows.
 */
export function PortalStay() {
  const router = useRouter();
  const pathname = usePathname();
  const mark = useRef<HTMLSpanElement>(null);

  // In: this frame is on show (a frame on its way out is kept hidden by React while the next page loads, and says nothing).
  // A part of the page the link asked for (a look's video, from the Library) is brought into view once it's there: the
  // page's own move happens while it's still loading, when the part isn't there yet.
  useEffect(() => {
    if (!mark.current || mark.current.closest('[style*="display: none"]')) return;
    window.clearTimeout(hideTimer);
    delete document.documentElement.dataset.portalNav;
    const id = pendingPart;
    if (!id) return;
    let frame = 0;
    const show = () => {
      const part = document.getElementById(id);
      if (!part || part.closest('[style*="display: none"]')) return false;
      // After the frame's own layout has settled (two frames), where the page's move can't undo it. Asked for until then
      // (an effect run twice, as React does while building the site, cancels the first).
      frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => {
        if (pendingPart !== id) return;
        pendingPart = null;
        part.scrollIntoView({ block: "start", behavior: "instant" });
      })));
      return true;
    };
    if (show()) return () => cancelAnimationFrame(frame);
    const watch = new MutationObserver(() => show() && watch.disconnect());
    watch.observe(document.body, { childList: true, subtree: true });
    const stop = window.setTimeout(() => watch.disconnect(), NAV_HIDE_MS);
    return () => {
      watch.disconnect();
      window.clearTimeout(stop);
      cancelAnimationFrame(frame);
    };
  }, [pathname]);

  useEffect(() => {
    // A link on the page while the portal shows: anywhere but the website's header, which is out of sight then. A portal
    // page left behind (kept hidden by React while the next one loads) has nothing to say.
    const linkIn = (e: Event) => {
      if (!mark.current || mark.current.closest('[style*="display: none"]')) return null;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      return a instanceof HTMLAnchorElement && !a.closest("[data-site-header]") ? a : null;
    };
    // Before a new tab or a keyboard press can use it, the link itself says the portal's page.
    const rewrite = (e: Event) => {
      const a = linkIn(e);
      const to = a && portalHref(a.getAttribute("href") ?? "");
      if (a && to && to !== a.getAttribute("href")) a.setAttribute("href", to);
    };
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = linkIn(e);
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      const to = portalHref(`${url.pathname}${url.search}${url.hash}`);
      // A link to a part of the page on show (#products) is left to the browser.
      if (to && url.hash && to.split("#")[0] === `${window.location.pathname}${window.location.search}`) return;
      if (to) {
        // In place of the link's own way there (Next's Link reads its href from props, not from the page).
        e.preventDefault();
        e.stopPropagation();
        hideSiteHeader();
        pendingPart = url.hash ? decodeURIComponent(url.hash.slice(1)) : null;
        router.push(to);
      } else if (isPortalPath(url.pathname) && url.pathname !== window.location.pathname) {
        hideSiteHeader();
      }
    };
    // Back and forward, from a portal page to another.
    const pop = () => {
      if (isPortalPath(window.location.pathname) || new URLSearchParams(window.location.search).get("in") === IN_PORTAL) hideSiteHeader();
    };
    // On the window, so it comes before the page's own handlers (Next's Link's among them, on the document).
    window.addEventListener("click", click, true);
    window.addEventListener("popstate", pop);
    for (const type of ["pointerdown", "focusin", "contextmenu"]) document.addEventListener(type, rewrite, true);
    return () => {
      window.removeEventListener("click", click, true);
      window.removeEventListener("popstate", pop);
      for (const type of ["pointerdown", "focusin", "contextmenu"]) document.removeEventListener(type, rewrite, true);
    };
  }, [router]);

  return <span ref={mark} hidden />;
}
