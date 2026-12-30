"use client";

import { usePathname } from "next/navigation";
import type { Portal } from "@/lib/portal";
import type { Side } from "@/lib/sides";
import { currentHref, PortalLinks, SwitchLink } from "@/components/PortalNav";
import { useSide } from "@/components/useSide";

export type PortalMenuView = Pick<Portal, "title" | "main" | "you" | "other">;

/**
 * The portal's own menu on a phone (the header's button with the portal's letter in a rounded square, beside the bell and the site's menu):
 * every place in the portal, in the order and with the icons of the computer's side menu, the page you're on marked,
 * then the switch to the other portal for someone who learns and teaches. It's the way around the portal on a phone,
 * with no tab bar along the bottom (the user, 2026-12-20: "when on the matches page, because the footer is hidden its
 * hard to navigate other learner portal tabs. lets try putting the learner portal in the header menu", "should be easy
 * and intuitive to use", "have a separate one for home menu elements and learner portal element, keep the notification
 * bell", then "remove the bottom tab everywhere").
 */
/**
 * The portal menu's button on a phone: the portal's letter, L for the learner portal and A for the artist portal, in
 * Blurbule's faded pink square with rounded corners, as the iPhone app's portal switch has it (ProfileView.swift: the
 * same pink, rose letter and corners). The user, 2026-12-20: "use a portal icon with L for learner portal and A for
 * artist portal"; 2026-12-25, in the app: "just use blurbule faded pink square with rounded edges with either A or L in
 * it"; 2026-12-30, here: "change that to be a square with rounded edges and L or A in it. undo the previous portal icon
 * design everywhere", which took away the iris it had been since 2026-12-20. It follows the portal in use for someone
 * who has both. Its name is the button's own (PortalTitle), so this is only seen.
 */
export function PortalFace({ initial, both }: { initial: Side; both: boolean }) {
  const side = useSide(initial, both);
  return (
    <span data-portal-mark className="display grid size-10 place-items-center rounded-[11px] bg-tint-pink text-[20px] leading-none text-fuchsia-ink">
      {side === "artist" ? "A" : "L"}
    </span>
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
      <PortalLinks links={view.you} current={current} tour="you" />
      {view.other && (
        <>
          <hr className="mx-3 my-2 border-line" />
          <SwitchLink link={view.other} />
        </>
      )}
    </div>
  );
}
