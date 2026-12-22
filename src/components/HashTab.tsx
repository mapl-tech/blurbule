"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * For a page that was one long page of sections and now has tabs (?tab=…): a link made before, to "#card" say, in an
 * email someone already has, opens that section's tab. `tabs` maps each old anchor to its tab; the anchor stays, so the
 * page still scrolls to it when it's a part of the tab (#owed on the card tab). A section that moved to another page maps
 * to where it is now ("/studio/earnings#history").
 */
export function HashTab({ path, current, tabs }: { path: string; current: string; tabs: Record<string, string> }) {
  const router = useRouter();
  useEffect(() => {
    const hash = decodeURIComponent(window.location.hash.slice(1));
    const tab = Object.hasOwn(tabs, hash) ? tabs[hash] : null;
    if (tab?.startsWith("/")) router.replace(tab);
    else if (tab && tab !== current) router.replace(`${path}?tab=${tab}#${hash}`);
  }, [path, current, tabs, router]);
  return null;
}
