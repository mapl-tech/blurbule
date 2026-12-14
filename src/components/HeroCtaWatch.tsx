"use client";

import { useEffect } from "react";

/**
 * Watches the hero's own main button. While it is on screen, the header's copy of the same button steps back (see
 * .header-cta in globals.css): hidden on phones, outlined on wider screens, so the first screen has one main action.
 * Once the hero's button scrolls under the header, the header's copy comes back in full.
 */
export function HeroCtaWatch({ target }: { target: string }) {
  useEffect(() => {
    const el = document.getElementById(target);
    if (!el) return;
    const root = document.documentElement;
    // A button that has slid under the sticky header (64px on phones, 72px wider) counts as gone.
    const top = Math.round(document.querySelector("header")?.getBoundingClientRect().height ?? 64);
    const io = new IntersectionObserver(([entry]) => root.classList.toggle("hero-cta-gone", !entry.isIntersecting), {
      rootMargin: `-${top}px 0px 0px 0px`,
    });
    io.observe(el);
    return () => {
      io.disconnect();
      root.classList.remove("hero-cta-gone");
    };
  }, [target]);
  return null;
}
