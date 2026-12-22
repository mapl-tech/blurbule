"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { rememberSide, sideOfPath, type Side } from "@/lib/sides";

// The portal a shared page says it belongs to (PageSide): a booking opens in the portal of the person's part in it.
let declared: Side | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const tell = () => listeners.forEach((l) => l());

/**
 * Put on a page both portals share when the page itself knows which one it belongs to (a booking: learner for the
 * person who booked it, artist for the artist), so the header and its portal menu show that portal too.
 */
export function PageSide({ side }: { side: Side }) {
  useEffect(() => {
    declared = side;
    tell();
    return () => {
      if (declared === side) {
        declared = null;
        tell();
      }
    };
  }, [side]);
  return null;
}

/**
 * The portal in use, for what sits outside it (the header and its portal menu), which stays put as pages change: the
 * portal the page belongs to (by its address, or as the page says with PageSide), else the one used last. For someone
 * on one side it's always theirs. The server is told too, so the next shared page (sessions, notifications, account)
 * opens in the same portal.
 */
export function useSide(initial: Side, both: boolean): Side {
  const fromPage = useSyncExternalStore(subscribe, () => declared, () => null);
  const here = sideOfPath(usePathname()) ?? fromPage;
  const [last, setLast] = useState(initial);
  if (both && here && here !== last) setLast(here);
  useEffect(() => {
    if (both && here) rememberSide(here);
  }, [both, here]);
  return both ? (here ?? last) : initial;
}
