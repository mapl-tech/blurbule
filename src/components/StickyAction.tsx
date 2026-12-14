"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * On phones, keeps a page's main action within thumb reach: a bar pinned to the bottom of the screen (on top of a
 * member's tab bar) while the inline button it repeats (the element with id `watch`) is off screen. It steps aside,
 * sliding down behind the tab bar, whenever that button or the footer is in view, so it never doubles the button or
 * covers the footer's links. With `after`, it waits until the button has been scrolled past, for a button that sits
 * further down the page on purpose.
 */
export function StickyAction({ watch, after, children }: { watch: string; after?: boolean; children: ReactNode }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const target = document.getElementById(watch);
    if (!target) return;
    const footer = document.querySelector("footer");
    const inView = new Map<Element, boolean>();
    let passed = false;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        inView.set(e.target, e.isIntersecting);
        if (e.target === target) passed = !e.isIntersecting && e.boundingClientRect.top < 0;
      }
      setShow(!inView.get(target) && (!after || passed) && !(footer && inView.get(footer)));
    });
    io.observe(target);
    if (footer) io.observe(footer);
    return () => io.disconnect();
  }, [watch, after]);

  return (
    <div
      className={`fixed inset-x-0 bottom-[var(--tabs-h)] z-30 border-t border-line bg-paper/95 pt-2.5 pr-[max(1rem,env(safe-area-inset-right))] pb-[max(10px,var(--safe-b))] pl-[max(1rem,env(safe-area-inset-left))] backdrop-blur-md transition-[translate,visibility] duration-200 ease-out md:hidden ${
        show ? "translate-y-0" : "invisible translate-y-full"
      }`}
      aria-hidden={!show}
      inert={!show}
    >
      <div className="mx-auto flex max-w-[560px] items-center justify-between gap-4">{children}</div>
    </div>
  );
}
