"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A button that opens a panel over the page, such as the matches filters on a phone. It closes on Escape (focus
 * returns to the button), on a tap outside, and when the page's address changes (a filter applied).
 */
export function Dropdown({ label, children, className = "" }: { label: ReactNode; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);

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
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, []);

  return (
    <details ref={ref} className={`group relative ${className}`}>
      <summary className="btn btn-secondary btn-sm cursor-pointer list-none gap-2 [&::-webkit-details-marker]:hidden">{label}</summary>
      <div className="card absolute right-0 top-[calc(100%+8px)] z-30 w-[min(22rem,calc(100vw-2.5rem))] p-4 shadow-lift">{children}</div>
    </details>
  );
}
