"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Portal, PortalLink } from "@/lib/portal";
import { logout } from "@/app/actions/auth";
import { LogOut } from "@/components/icons";
import { PORTAL_ICONS } from "@/components/portal-icons";

/** The link that's lit for a page: the longest one the address starts with, so /studio/looks/… is Looks, not Overview. */
export function currentHref(links: { href: string }[], pathname: string) {
  return links
    .filter((l) => pathname === l.href || pathname.startsWith(`${l.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

// Pages that need the whole screen: a live session's video room, and an artist's first set-up.
const BARE = [/^\/sessions\/[^/]+\/room$/, /^\/studio\/onboarding$/];
export const isBare = (pathname: string) => BARE.some((re) => re.test(pathname));

/**
 * A portal's side menu on a computer: whose portal it is, every place in it, then the person's own settings and the
 * way out. The page you're on is lit, by shape as well as colour. Someone who learns and teaches switches to their other
 * portal under the heading; someone on one side finds the way to add the other at the end of their own settings.
 */
export function PortalSideNav({ portal, name }: { portal: Portal; name: string }) {
  const pathname = usePathname();
  if (isBare(pathname)) return null;
  const current = currentHref([...portal.main, ...portal.you], pathname);
  return (
    <nav aria-label={portal.title} className="portal-nav">
      {/* No "Artist portal" / "Learner portal" label above the name (the user, 2026-12-12): the nav's name says it for screen readers. */}
      <div className="px-3 pt-1 pb-4">
        <p className="display text-[22px] leading-tight text-cocoa [overflow-wrap:anywhere]">{name}</p>
        {portal.other?.join && <JoinLink link={portal.other} />}
      </div>
      <PortalLinks links={portal.main} current={current} />
      <hr className="mx-3 my-3 border-line" />
      <PortalLinks links={portal.you} current={current} />
      <hr className="mx-3 my-3 border-line" />
      {/* Someone who learns and teaches: the other portal sits just above Log out (the user's placement, 2026-12-11), a
          row like the ones above it with a thin line under it (the user, 2026-12-11). */}
      {portal.other && !portal.other.join && (
        <>
          <SwitchLink link={portal.other} />
          <hr className="mx-3 my-3 border-line" />
        </>
      )}
      <form action={logout}>
        <button type="submit" className="portal-link portal-logout w-full">
          <LogOut className="size-5" />
          Log out
        </button>
      </form>
    </nav>
  );
}

/** For someone on one side: adding the other to the same account, with what it's for. Filled, so it's seen. */
export function JoinLink({ link, large }: { link: PortalLink & { note?: string }; large?: boolean }) {
  const Icon = PORTAL_ICONS[link.icon];
  return (
    <Link href={link.href} className={`portal-join ${large ? "portal-join-lg" : ""}`}>
      <Icon className="size-6 shrink-0 text-rose-700" />
      <span className="min-w-0">
        <span className="block font-semibold text-rose-800">{link.label}</span>
        {link.note && <span className="mt-0.5 block text-label text-ink-2">{link.note}</span>}
      </span>
    </Link>
  );
}

/** To the other portal, for someone who learns and teaches: spaced like every other row of the menu. */
export function SwitchLink({ link }: { link: PortalLink }) {
  const Icon = PORTAL_ICONS[link.icon];
  return (
    <Link href={link.href} className="portal-link">
      <Icon className="size-5" />
      <span className="min-w-0 flex-1">{link.label}</span>
    </Link>
  );
}

function PortalLinks({ links, current }: { links: PortalLink[]; current: string | undefined }) {
  return (
    <ul role="list" className="flex flex-col gap-1">
      {links.map((l) => {
        const Icon = PORTAL_ICONS[l.icon];
        return (
          <li key={l.href}>
            <Link href={l.href} aria-current={l.href === current ? "page" : undefined} className="portal-link">
              <Icon className="size-5" />
              <span className="min-w-0 flex-1">{l.label}</span>
              {l.count ? (
                <span className="portal-count">
                  {l.count}
                  <span className="sr-only"> {l.countLabel}</span>
                </span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
