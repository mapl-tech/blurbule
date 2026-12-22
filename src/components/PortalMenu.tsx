"use client";

import { usePathname } from "next/navigation";
import { useId } from "react";
import type { Portal } from "@/lib/portal";
import type { Side } from "@/lib/sides";
import { currentHref, PortalLinks, SwitchLink } from "@/components/PortalNav";
import { useSide } from "@/components/useSide";

export type PortalMenuView = Pick<Portal, "title" | "main" | "you" | "other">;

/**
 * The portal's own menu on a phone (the header's button with the portal's letter in an iris, beside the bell and the site's menu):
 * every place in the portal, in the order and with the icons of the computer's side menu, the page you're on marked,
 * then the switch to the other portal for someone who learns and teaches. It's the way around the portal on a phone,
 * with no tab bar along the bottom (the user, 2026-12-20: "when on the matches page, because the footer is hidden its
 * hard to navigate other learner portal tabs. lets try putting the learner portal in the header menu", "should be easy
 * and intuitive to use", "have a separate one for home menu elements and learner portal element, keep the notification
 * bell", then "remove the bottom tab everywhere").
 */
/**
 * The iris, drawn in a 32 by 32 box: a disc of six blades around the hexagon they leave open. Each blade's edge is the
 * line of one side of the hexagon, carried on from its corner to the rim, so the blades turn the same way round.
 */
const IRIS = (() => {
  // The opening's corners 12.8 from the middle: the ring of blades about 4 thick on average, half what it was (the user,
  // 2026-12-20: "reduce thickness of red outer part by 50%").
  const c = 16, rim = 16, open = 12.8, n = 6;
  const at = (v: number) => +v.toFixed(2);
  const corner = (k: number) => {
    const a = ((-90 + (360 / n) * (k % n)) * Math.PI) / 180;
    return [c + open * Math.cos(a), c + open * Math.sin(a)];
  };
  let hole = "", seams = "";
  for (let k = 0; k < n; k++) {
    const [ax, ay] = corner(k), [bx, by] = corner(k + 1);
    const len = Math.hypot(bx - ax, by - ay), dx = (bx - ax) / len, dy = (by - ay) / len;
    // How far past the corner the side's line meets the rim.
    const along = (bx - c) * dx + (by - c) * dy;
    const t = -along + Math.sqrt(along * along - open * open + rim * rim);
    hole += `${k ? "L" : "M"}${at(ax)} ${at(ay)}`;
    seams += `M${at(bx)} ${at(by)}L${at(bx + t * dx)} ${at(by + t * dy)}`;
  }
  return { hole: `${hole}Z`, seams };
})();

/**
 * The portal menu's button on a phone: an iris the button's whole size, with no ring round it, its blades in the colours
 * of the site's main buttons and the portal's letter in its opening, L for the learner portal and A for the artist portal
 * (the user, 2026-12-20: "use a portal icon with L for learner portal and A for artist portal", then, of an iris, "can
 * you use a portal design like this", and "try removing the outer circle from the portal icon and make the portal icon
 * bigger to take up the space"), following the portal in use for someone who has both. The seams between the blades
 * are cut out of the disc, so the header shows through them. Its name is the button's own (PortalTitle), so this is
 * only seen.
 */
export function PortalFace({ initial, both }: { initial: Side; both: boolean }) {
  const side = useSide(initial, both);
  const id = useId();
  return (
    <svg viewBox="0 0 32 32" className="size-11" data-iris>
      <defs>
        {/* The colours of --grad-cta, the main buttons'. */}
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#cf3a22" />
          <stop offset="1" stopColor="#c4155f" />
        </linearGradient>
        <mask id={`${id}m`}>
          <circle cx="16" cy="16" r="16" fill="#fff" />
          <path d={IRIS.seams} stroke="#000" strokeWidth="1.1" />
        </mask>
      </defs>
      <circle cx="16" cy="16" r="16" fill={`url(#${id}g)`} mask={`url(#${id}m)`} />
      <path d={IRIS.hole} className="fill-blush-200" />
      {/* The letter as big as the opening comfortably holds (the user, 2026-12-20: "make the A and L bigger in the portal
          icon"). Its baseline sits 0.35em below the middle, so the capital's own middle is the opening's. */}
      <text x="16" y="21.6" textAnchor="middle" className="display fill-rose-800 text-[16px]">
        {side === "artist" ? "A" : "L"}
      </text>
    </svg>
  );
}

/** The portal menu button's name: the portal in use ("Learner portal" or "Artist portal"). */
export function PortalTitle({ views, initial, both }: { views: Partial<Record<Side, PortalMenuView>>; initial: Side; both: boolean }) {
  const side = useSide(initial, both);
  return (views[side] ?? views[initial]!).title;
}

export function PortalMenu({ views, initial, both }: { views: Partial<Record<Side, PortalMenuView>>; initial: Side; both: boolean }) {
  const side = useSide(initial, both);
  const view = views[side] ?? views[initial]!;
  const pathname = usePathname();
  const current = currentHref([...view.main, ...view.you], pathname);
  return (
    <div role="group" aria-labelledby="menu-portal" className="pb-1">
      <p id="menu-portal" className="px-4 pt-2 pb-1 text-label font-semibold text-ink-2">
        {view.title}
      </p>
      <PortalLinks links={view.main} current={current} />
      <hr className="mx-3 my-2 border-line" />
      <PortalLinks links={view.you} current={current} />
      {view.other && (
        <>
          <hr className="mx-3 my-2 border-line" />
          <SwitchLink link={view.other} />
        </>
      )}
    </div>
  );
}
