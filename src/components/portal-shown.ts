import { useEffect, useSyncExternalStore } from "react";

// Whether a portal's side menu (PortalSideNav) is on the page: the header's portal button then tells screen readers it's
// the portal you're in (MemberNav). globals.css lights it for the eye from the first paint, and hides the header's Log
// out, which the menu ends with (the user, 2026-12-19: "show me what this would look like").
let shown = 0;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const tell = () => listeners.forEach((l) => l());

/** Called by the side menu: it's on the page while `on` and mounted (a page left behind, hidden, lets go of it). */
export function useMarkPortalShown(on: boolean) {
  useEffect(() => {
    if (!on) return;
    shown += 1;
    tell();
    return () => {
      shown -= 1;
      tell();
    };
  }, [on]);
}

/** Whether a portal's side menu is on the page. */
export const usePortalShown = () => useSyncExternalStore(subscribe, () => shown > 0, () => false);
