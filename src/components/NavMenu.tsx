"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "@/components/icons";

/**
 * One of the header's menus: a button that shows or hides a panel of links (the disclosure pattern, so the links stay
 * ordinary links in the tab order). It closes on Escape (focus returns to the button), on a click outside, when focus
 * leaves it, when one of its links is used, and on navigation.
 */
export function NavMenu({ label, align = "left", children }: { label: string; align?: "left" | "right"; children: ReactNode }) {
  // Open on the page it was opened on, so navigating closes it without an effect.
  const pathname = usePathname();
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (v: boolean) => setOpenOn(v ? pathname : null);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpenOn(null);
      button.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpenOn(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div
      ref={box}
      className="relative"
      // Open: the page behind the header blurs (globals.css, [data-menu-veil]).
      data-nav-menu
      data-open={open || undefined}
      onBlur={(e) => {
        if (open && !box.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
      // A link to a section of the page already open (/#how-it-works from /) changes no pathname.
      onClick={(e) => (e.target as Element).closest("a[href]") && setOpen(false)}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 items-center gap-1 rounded-full px-3.5 text-small font-medium text-ink-2 transition-colors hover:bg-blush-100 hover:text-ink aria-expanded:bg-blush-100 aria-expanded:text-ink"
      >
        {label}
        <ChevronDown className={`size-4 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      <div
        id={id}
        hidden={!open}
        className={`card absolute top-[calc(100%+10px)] z-50 w-[22rem] p-2 shadow-lift ${align === "right" ? "right-0" : "left-0"}`}
      >
        {children}
      </div>
    </div>
  );
}
