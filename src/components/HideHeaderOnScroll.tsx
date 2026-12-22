"use client";

import { useEffect } from "react";

/** How far the page has to move one way before the header follows: a thumb's small wobble doesn't flick it. */
const NUDGE_PX = 8;

/**
 * On a phone, a look's page gives the site's header back to the look while you read (the user, 2026-12-19: yes to
 * "On phone look pages, hide the header while scrolling down? The header, buy bar and tabs cover 24% of the screen"):
 * the header slides up out of the way as the page scrolls down, and comes back the moment it scrolls up, as browsers
 * do with their own address bar. It always shows near the top of the page, while its menu is open, and as soon as
 * anything in it has keyboard focus (globals.css keeps it in place without the slide then, so Tab never makes the page
 * jump). Phones only, under 768px, where the buy bar is; people who ask for less motion get no slide.
 */
export function HideHeaderOnScroll() {
  useEffect(() => {
    const header = document.querySelector<HTMLElement>("[data-site-header]");
    if (!header) return;
    const phone = window.matchMedia("(max-width: 767.98px)");
    let lastY = Math.max(0, window.scrollY);
    let frame = 0;
    const hide = (hidden: boolean) => header.toggleAttribute("data-scroll-hidden", hidden);
    const update = () => {
      frame = 0;
      const y = Math.max(0, window.scrollY);
      // Its own place at the top of the page is in view, its menu is open, or Tab is in it: it stays.
      if (!phone.matches || y <= header.offsetHeight || header.querySelector("details[open]") || header.contains(document.activeElement)) {
        hide(false);
        lastY = y;
        return;
      }
      if (Math.abs(y - lastY) < NUDGE_PX) return;
      hide(y > lastY);
      lastY = y;
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const onFocus = () => hide(false);
    window.addEventListener("scroll", onScroll, { passive: true });
    header.addEventListener("focusin", onFocus);
    phone.addEventListener("change", update);
    return () => {
      window.removeEventListener("scroll", onScroll);
      header.removeEventListener("focusin", onFocus);
      phone.removeEventListener("change", update);
      if (frame) cancelAnimationFrame(frame);
      // Every other page keeps its header in place.
      hide(false);
    };
  }, []);
  return null;
}
