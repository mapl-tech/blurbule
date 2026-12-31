"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Portal } from "@/lib/portal";
import type { Side } from "@/lib/sides";
import { Bell } from "@/components/icons";
import { MobileMenu } from "@/components/MobileMenu";
import { currentHref, isBare, PortalBrand, PortalNavBody, PortalTag } from "@/components/PortalNav";

// The portal's own bars, in place of the website's header (the user, 2026-12-31: "when someone logs into the portal, it
// feels like a new experience separate from the website"): on a phone a bar in the portal's colours with the Blurbule
// mark, the portal's tag, the bell and the menu, which opens over the screen in the same colours; on a computer a slim
// bar over the page with where you are, the website, the bell and your initial. The website's header steps aside while
// they're on the page (globals.css). Not on pages that need the whole screen (a video room, an artist's first set-up).

function unreadOf(portal: Portal) {
  return [...portal.main, ...portal.you].find((l) => l.href === "/notifications")?.count ?? 0;
}

function BellButton({ unread, className }: { unread: number; className: string }) {
  return (
    <Link href="/notifications" className={className}>
      <Bell className="size-[22px]" />
      <span className="sr-only">Notifications</span>
      {unread > 0 && (
        <span className="pa-bell-count">
          {unread}
          <span className="sr-only"> new</span>
        </span>
      )}
    </Link>
  );
}

/** The phone's bar, below 1024px: the mark and the portal's tag, the bell, and the portal's menu over the screen. */
export function PortalPhoneBar({ portal, name, side }: { portal: Portal; name: string; side: Side }) {
  const pathname = usePathname();
  if (isBare(pathname)) return null;
  return (
    <div className="pa-bar">
      <div className="flex min-w-0 items-center gap-2.5">
        <PortalBrand home={portal.home} compact />
        <PortalTag side={side} />
      </div>
      <div className="flex items-center gap-2">
        <BellButton unread={unreadOf(portal)} className="pa-round relative" />
        <MobileMenu
          name="Menu"
          buttonClass="pa-round cursor-pointer list-none [&::-webkit-details-marker]:hidden"
        >
          <div className="pa-sheet">
            <PortalNavBody portal={portal} name={name} />
          </div>
        </MobileMenu>
      </div>
    </div>
  );
}

/** The computer's slim bar over the page, from 1024px: where you are, the website, the bell, and your initial (Account). */
export function PortalTopBar({ portal, name }: { portal: Portal; name: string }) {
  const pathname = usePathname();
  if (isBare(pathname)) return null;
  const all = [...portal.main, ...portal.you];
  const here = all.find((l) => l.href === currentHref(all, pathname))?.label;
  return (
    <div className="pa-top">
      <p className="pa-where">{here ?? ""}</p>
      <div className="flex items-center gap-2.5">
        <Link href="/" className="pa-web">
          View website
        </Link>
        <BellButton unread={unreadOf(portal)} className="pa-round pa-round-light relative" />
        <Link href="/account" className="pa-avatar" aria-label={`Account: ${name}`}>
          <span aria-hidden>{[...name.trim()][0]?.toUpperCase() ?? "?"}</span>
        </Link>
      </div>
    </div>
  );
}
