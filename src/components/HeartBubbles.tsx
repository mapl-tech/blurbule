"use client";

import { useEffect, type CSSProperties } from "react";
import { Heart } from "./icons";

/**
 * Where each heart starts along the bottom (x), how big it is (s), its colour (c), how long it takes to rise (t), how
 * late it sets off (d), how far it sways (w) and its lean (r). Fixed, so the server and browser renders agree.
 */
const BUBBLES = [
  { x: 8, s: 34, c: "var(--rose-700)", t: 2.3, d: 0.0, w: 18, r: -12 },
  { x: 19, s: 22, c: "var(--blush-300)", t: 2.0, d: 0.25, w: -14, r: 10 },
  { x: 28, s: 44, c: "var(--rose-500)", t: 2.6, d: 0.1, w: 22, r: -6 },
  { x: 37, s: 26, c: "var(--rose-400)", t: 2.1, d: 0.45, w: -20, r: 14 },
  { x: 46, s: 52, c: "var(--rose-700)", t: 2.8, d: 0.05, w: 16, r: 4 },
  { x: 55, s: 24, c: "var(--blush-300)", t: 2.0, d: 0.35, w: -16, r: -14 },
  { x: 63, s: 40, c: "var(--rose-500)", t: 2.5, d: 0.2, w: 20, r: 8 },
  { x: 72, s: 28, c: "var(--rose-400)", t: 2.2, d: 0.55, w: -18, r: -10 },
  { x: 81, s: 36, c: "var(--rose-700)", t: 2.4, d: 0.15, w: 14, r: 12 },
  { x: 90, s: 22, c: "var(--blush-300)", t: 2.0, d: 0.4, w: -12, r: -8 },
  { x: 14, s: 18, c: "var(--rose-500)", t: 1.9, d: 0.7, w: 12, r: 16 },
  { x: 50, s: 30, c: "var(--rose-400)", t: 2.3, d: 0.75, w: -22, r: -4 },
  { x: 77, s: 20, c: "var(--rose-500)", t: 1.9, d: 0.8, w: 16, r: 6 },
  { x: 33, s: 16, c: "var(--rose-700)", t: 1.8, d: 0.9, w: -10, r: -16 },
  { x: 67, s: 46, c: "var(--blush-300)", t: 2.7, d: 0.6, w: 18, r: 2 },
];

/** Long enough for the last heart to leave the screen. */
const DONE_MS = Math.max(...BUBBLES.map((b) => b.t + b.d)) * 1000 + 100;

/**
 * Saving an artist: hearts bubble up from the bottom of the screen, sway, and float off the top (the user,
 * 2026-12-12: "heart bubbles that just float off the screen"). Nothing to close and nothing in the way: the page stays
 * usable underneath. `name` is said to screen readers. Reduced motion: no hearts, just the words.
 */
export function HeartBubbles({ name, onDone }: { name: string; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, DONE_MS);
    return () => clearTimeout(t);
  }, [onDone]);

  return (
    <div className="heart-bubbles" data-heart-bubbles>
      <p role="status" className="sr-only">
        {name} saved
      </p>
      {BUBBLES.map((b, i) => (
        <span
          key={i}
          aria-hidden
          className="heart-bubble"
          style={{ "--x": `${b.x}%`, "--s": `${b.s}px`, "--c": b.c, "--t": `${b.t}s`, "--d": `${b.d}s`, "--w": `${b.w}px`, "--r": `${b.r}deg` } as CSSProperties}
        >
          <span>
            <Heart filled className="size-full" />
          </span>
        </span>
      ))}
    </div>
  );
}
