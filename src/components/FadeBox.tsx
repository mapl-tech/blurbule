"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A learner overview card's body. Whatever doesn't fit fades out towards the bottom (the user, 2026-12-31: "any extra
 * stuff blurred out towards the bottom"); the card's own link leads to the rest. The fade is only drawn when something is
 * cut off, and it lifts while a link inside has the keyboard's focus, so a focused link is never hidden.
 */
export function FadeBox({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const box = ref.current;
    const inner = box?.firstElementChild;
    if (!box || !inner) return;
    const measure = () => setOver(inner.getBoundingClientRect().height > box.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    watch.observe(inner);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={ref} className="s-fade" data-over={over || undefined}>
      <div>{children}</div>
    </div>
  );
}

/** The fewest pixels a card's body is cut to, so a short neighbour still leaves room for one whole item. */
const FLOOR = 96;

/**
 * The overview's grid of cards. Two side by side (1280px and wider) are as tall as the shorter of the two (the user,
 * 2026-12-31: "the side by side boxes should be as tall as the shortest box without excessive empty space"): each pair's
 * bodies take the shorter one's own height, never under FLOOR, and the taller one's extra fades out. One column: each
 * card keeps its own height, up to the cap in globals.css (.s-fade).
 */
export function EvenRows({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    const wide = window.matchMedia("(min-width: 1280px)");
    const boxes = () => Array.from(grid.querySelectorAll<HTMLElement>(":scope > * .s-fade"));
    const fit = () => {
      const all = boxes();
      for (const box of all) box.style.height = "";
      if (!wide.matches) return;
      for (let i = 0; i < all.length; i += 2) {
        const pair = all.slice(i, i + 2);
        const own = pair.map((box) => (box.firstElementChild as HTMLElement | null)?.getBoundingClientRect().height ?? 0);
        const height = Math.max(FLOOR, Math.ceil(Math.min(...own)));
        for (const box of pair) box.style.height = `${height}px`;
      }
    };
    fit();
    const watch = new ResizeObserver(() => requestAnimationFrame(fit));
    for (const box of boxes()) if (box.firstElementChild) watch.observe(box.firstElementChild);
    wide.addEventListener("change", fit);
    return () => {
      watch.disconnect();
      wide.removeEventListener("change", fit);
    };
  }, []);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
