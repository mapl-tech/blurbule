"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Side } from "@/lib/sides";
import { Bell } from "@/components/icons";
import { useSide } from "@/components/useSide";
import { usePortalShown } from "@/components/portal-shown";

/** What the header shows of a member's portal: where it starts, its name, and how many notifications are new in it. */
export type PortalSummary = { home: string; title: string; unread: number };
type Props = { portals: Partial<Record<Side, PortalSummary>>; initial: Side; both: boolean };

/** The portal in use: someone who learns and teaches has two, and the header follows the one they're in. */
function usePortal({ portals, initial, both }: Props) {
  return portals[useSide(initial, both)] ?? portals[initial]!;
}

export function BellLink(props: Props) {
  const { unread } = usePortal(props);
  return (
    <Link
      href="/notifications"
      className="relative flex size-11 items-center justify-center rounded-full border border-line-strong bg-card text-ink hover:border-rose-700"
    >
      <Bell className="size-[22px]" />
      <span className="sr-only">Notifications</span>
      {unread > 0 && (
        <span className="absolute -top-1.5 -right-1.5 min-w-[18px] rounded-full bg-rose-700 px-1 text-center text-[12px] leading-[18px] font-semibold text-white tabular-nums">
          {unread}
          <span className="sr-only"> new</span>
        </span>
      )}
    </Link>
  );
}

/**
 * The way back to the portal from any page. Outlined, so on the home page the hero's own button still leads. On phones
 * the portal is the menu behind the person's initial (PortalMenu), so this steps aside. On a page of the portal it stays
 * outlined (the user, 2026-12-19: "desktop keeps the BEFORE look"), and tells screen readers it's the portal you're in:
 * the current page on its home, the current place on the others.
 */
export function PortalButton(props: Props) {
  const { home, title } = usePortal(props);
  const inPortal = usePortalShown();
  const pathname = usePathname();
  return (
    <Link
      href={home}
      aria-current={inPortal ? (pathname === home ? "page" : "true") : undefined}
      className="header-portal btn btn-secondary btn-sm whitespace-nowrap max-lg:hidden"
    >
      {title}
    </Link>
  );
}
