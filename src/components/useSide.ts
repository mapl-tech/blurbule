"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { rememberSide, sideOfPath, type Side } from "@/lib/sides";

/**
 * The portal in use, for what sits outside it (the header, the phone's tabs), which stays put as pages change: the
 * portal the page belongs to, else the one used last. For someone on one side it's always theirs. The server is told
 * too, so the next shared page (sessions, notifications, account) opens in the same portal.
 */
export function useSide(initial: Side, both: boolean): Side {
  const here = sideOfPath(usePathname());
  const [last, setLast] = useState(initial);
  if (both && here && here !== last) setLast(here);
  useEffect(() => {
    if (both && here) rememberSide(here);
  }, [both, here]);
  return both ? (here ?? last) : initial;
}
