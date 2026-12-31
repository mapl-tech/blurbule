"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * A phone menu in the header: a disclosure that closes on navigation, when one of its links is used, on Escape (focus
 * returns to the button), on a tap outside and when keyboard focus moves out of it. The site's menu shows three lines and is named "Menu"; a member's portal
 * menu shows `face` (PortalFace: the portal's letter in a rounded square) and is named `name`. One is open at a time. Its list is placed against the right
 * end of the header's row (the element around the buttons is the positioned one), so it's never cut off at the left.
 */
export function MobileMenu({ children, face, name, buttonClass }: { children: ReactNode; face?: ReactNode; name?: ReactNode; /** The button's look, in place of the header's (the portal's own bar). */ buttonClass?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [pathname]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    // Held open by the first-time tour (SiteTour) while it lights up a place in it: none of these close it then.
    const held = () => d.hasAttribute("data-tour-hold");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && d.open && !held()) {
        d.open = false;
        d.querySelector("summary")?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (d.open && !held() && !d.contains(e.target as Node)) d.open = false;
    };
    // A link to a section of the page already open, such as /#how-it-works from /, changes no pathname, so the effect
    // above would leave the menu lying over the section it just scrolled to.
    const onLink = (e: MouseEvent) => {
      if (!held() && (e.target as Element).closest("a[href]")) d.open = false;
    };
    // Tab past its last link (or Shift+Tab back past its button) closes it, so the control that gets focus is never hidden
    // under the open list (WCAG 2.4.11). Focus moving to nowhere, as on a tap on the list's own blank space, leaves it open.
    const onFocusOut = (e: FocusEvent) => {
      const to = e.relatedTarget as Node | null;
      if (d.open && !held() && to && !d.contains(to)) d.open = false;
    };
    // Opening one closes the other (a tap on its button already does, as a tap outside; this covers the keyboard).
    const onToggle = () => {
      if (!d.open) return;
      for (const other of document.querySelectorAll<HTMLDetailsElement>("details[data-header-menu][open]")) {
        if (other !== d) other.open = false;
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    d.addEventListener("click", onLink);
    d.addEventListener("toggle", onToggle);
    d.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      d.removeEventListener("click", onLink);
      d.removeEventListener("toggle", onToggle);
      d.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  return (
    <details ref={ref} data-header-menu className="group">
      <summary
        // With a face (the portal's letter in its square) the face is the whole button, its corners rounded as the
        // square's so the focus ring follows it: the ring and the white disc are for the cross only.
        className={buttonClass ?? `flex size-11 cursor-pointer list-none items-center justify-center rounded-full border text-ink [&::-webkit-details-marker]:hidden ${face ? "rounded-[13px] border-transparent group-open:rounded-full group-open:border-line-strong group-open:bg-card" : "border-line-strong bg-card"}`}
        aria-label={name ? undefined : "Menu"}
      >
        {name && <span className="sr-only">{name}</span>}
        {face ? (
          <span aria-hidden className="flex group-open:hidden">
            {face}
          </span>
        ) : (
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden className="group-open:hidden">
            <path d="M3 6h14M3 10h14M3 14h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        )}
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden className="hidden group-open:block">
          <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </summary>
      {children}
    </details>
  );
}
