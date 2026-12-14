"use client";

import { useRef, type ReactNode } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP, ScrollTrigger);

/**
 * The home page's scroll motion. With the hero's entrance (CSS, in globals.css, so it never waits for this script),
 * that makes three places that move, each saying something, rather than a fade on every section:
 * - the ten skin tones develop in order, fair to very deep, as the strip comes into view, each shade's stripe drawn after it;
 * - the phone in the matches demo drifts against the laptop as the page scrolls (Drift, below, since the demo streams in
 *   after the page and needs its own hook).
 *
 * Elements opt in with data attributes, so the page stays a server component. Nothing here hides content before it
 * runs, and nothing runs when the visitor has asked for reduced motion: matchMedia skips every tween.
 */
export function HomeMotion() {
  useGSAP(() => {
    const mm = gsap.matchMedia();

    mm.add("(prefers-reduced-motion: no-preference)", () => {
      const strip = document.querySelector<HTMLElement>('[data-motion="tones"]');
      if (strip) {
        // Each photo rises into its tile over the shade's own colour: transform only, so it stays on the compositor.
        const faces = strip.querySelectorAll('[data-motion="tone-face"] img');
        const stripes = strip.querySelectorAll('[data-motion="tone-stripe"]');
        gsap
          .timeline({ scrollTrigger: { trigger: strip, start: "top 82%", once: true } })
          .from(faces, { yPercent: 101, duration: 1, ease: "expo.out", stagger: 0.07 })
          .from(stripes, { scaleX: 0, transformOrigin: "left center", duration: 0.7, ease: "power2.out", stagger: 0.07 }, 0.25);
      }
    });
  });

  return null;
}

/**
 * Moves its content a little against the scroll while it passes through the viewport: from `from` px below its place to
 * `to` px above it. For an object that should read as standing in front of another. From 768px only, and never with
 * reduced motion.
 */
export function Drift({ from = 56, to = -28, className, children }: { from?: number; to?: number; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference) and (min-width: 768px)", () => {
        gsap.fromTo(
          box.current,
          { y: from },
          { y: to, ease: "none", scrollTrigger: { trigger: box.current, start: "top bottom", end: "bottom top", scrub: 0.6 } },
        );
      });
    },
    { scope: box, dependencies: [from, to] },
  );
  return (
    <div ref={box} className={className}>
      {children}
    </div>
  );
}
