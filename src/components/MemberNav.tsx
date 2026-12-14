"use client";

import Link from "next/link";
import type { Side } from "@/lib/sides";
import { Bell } from "@/components/icons";
import { useSide } from "@/components/useSide";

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
 * the portal is the tab bar, so this steps aside.
 */
export function PortalButton(props: Props) {
  const { home, title } = usePortal(props);
  return (
    <Link href={home} className="btn btn-secondary btn-sm whitespace-nowrap max-lg:hidden">
      {title}
    </Link>
  );
}

/** The portal's entry in the phone's menu. */
export function PortalMenuLink(props: Props) {
  const { home, title } = usePortal(props);
  return (
    <Link href={home} className="flex min-h-12 items-center rounded-[16px] px-4 text-body font-semibold text-ink hover:bg-blush-100">
      {title}
    </Link>
  );
}
