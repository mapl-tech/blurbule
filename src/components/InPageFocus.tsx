"use client";

import { useEffect } from "react";

/**
 * Next scrolls to a section of the same page (/#pricing from /) but leaves focus on the link, so the next Tab starts
 * back in the header and a screen reader stays where it was. This moves focus to the section, the way a plain browser
 * link does, without scrolling a second time. Pointer users see no ring: [tabindex="-1"]:focus has no outline.
 */
export function InPageFocus() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || !a.hash || a.target) return;
      // Captured before the router runs, so location is still the page the link was used on.
      if (a.origin !== location.origin || a.pathname !== location.pathname || a.search !== location.search) return;
      const section = document.getElementById(decodeURIComponent(a.hash.slice(1)));
      if (!section) return;
      requestAnimationFrame(() => {
        // Handled by the time it's drawn (a portal's "Skip to content" goes past its menu: app/layout.tsx SKIP_SCRIPT).
        if (e.defaultPrevented) return;
        if (!section.hasAttribute("tabindex")) section.setAttribute("tabindex", "-1");
        section.focus({ preventScroll: true });
      });
    };
    window.addEventListener("click", onClick, { capture: true });
    return () => window.removeEventListener("click", onClick, { capture: true });
  }, []);
  return null;
}
