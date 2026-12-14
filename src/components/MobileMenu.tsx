"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * The phone menu: a disclosure that closes on navigation, when one of its links is used, on Escape (focus returns to
 * the button) and on a tap outside.
 */
export function MobileMenu({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [pathname]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && d.open) {
        d.open = false;
        d.querySelector("summary")?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (d.open && !d.contains(e.target as Node)) d.open = false;
    };
    // A link to a section of the page already open, such as /#how-it-works from /, changes no pathname, so the effect
    // above would leave the menu lying over the section it just scrolled to.
    const onLink = (e: MouseEvent) => {
      if ((e.target as Element).closest("a[href]")) d.open = false;
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    d.addEventListener("click", onLink);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      d.removeEventListener("click", onLink);
    };
  }, []);

  return (
    <details ref={ref} className="group relative">
      <summary
        className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full border border-line-strong bg-card text-ink [&::-webkit-details-marker]:hidden"
        aria-label="Menu"
      >
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden className="group-open:hidden">
          <path d="M3 6h14M3 10h14M3 14h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden className="hidden group-open:block">
          <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </summary>
      {children}
    </details>
  );
}
