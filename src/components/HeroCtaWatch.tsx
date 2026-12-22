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
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          // The button can be replaced after this starts watching: /for-artists streams in the one for whoever is
          // reading, in place of the guest's. The old one leaving the page isn't a scroll: watch the new one instead,
          // which reports where it is straight away (2026-12-21: the header's button stayed filled beside the hero's).
          if (!entry.target.isConnected) {
            io.unobserve(entry.target);
            const next = document.getElementById(target);
            if (next) io.observe(next);
            continue;
          }
          root.classList.toggle("hero-cta-gone", !entry.isIntersecting);
        }
      },
      { rootMargin: `-${top}px 0px 0px 0px` },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      root.classList.remove("hero-cta-gone");
    };
  }, [target]);
  return null;
}
