"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { Portal, PortalLink } from "@/lib/portal";
import { logout } from "@/app/actions/auth";
import { LogOut } from "@/components/icons";
import type { Side } from "@/lib/sides";
import { PORTAL_ICONS } from "@/components/portal-icons";
import { useMarkPortalShown } from "@/components/portal-shown";

/**
 * The link that's lit for a page: the longest one the address starts with, so /studio/looks/… is Looks, not Overview.
 * Updating the face profile (/studio/onboarding?retake=1, isBare) is Face profile's.
 */
export function currentHref(links: { href: string }[], pathname: string) {
  if (pathname === "/studio/onboarding" && links.some((l) => l.href === "/profile")) pathname = "/profile";
  return links
    .filter((l) => pathname === l.href || pathname.startsWith(`${l.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

// Pages that need the whole screen: a live session's video room, and an artist's first set-up. Updating their face
// profile later (?retake=1, from the Face profile page) stays in the portal, with its menu (the user, 2026-12-31: "why
// does the header go back to previous when i click … update your face profile").
const BARE = [/^\/sessions\/[^/]+\/room$/, /^\/studio\/onboarding$/];
export const isBare = (pathname: string, retake = false) => !(retake && pathname === "/studio/onboarding") && BARE.some((re) => re.test(pathname));
/** Whether this page takes the whole screen (isBare), from its address. */
export function useBare() {
  const pathname = usePathname();
  const retake = useSearchParams().get("retake") === "1";
  return isBare(pathname, retake);
}

/**
 * A portal's side menu on a computer, the app's own (the user, 2026-12-31: "when someone logs into the portal, it feels
 * like a new experience separate from the website … and the learner and artist menus are noticeable and distinct"): the
 * Blurbule mark (to the portal's start, not the website's), the portal's tag, whose portal it is, every place in it,
 * then the person's own settings, the way to the website and its help, and the way out. Its colours are the portal's
 * (globals.css, .portal[data-side]): blush for learners, the dark studio for artists. The page you're on is lit, by shape
 * as well as colour. Someone who learns and teaches switches to their other portal near the end.
 */
export function PortalSideNav({ portal, name, side }: { portal: Portal; name: string; side: Side }) {
  // The header lights its portal button while this menu is on the page (MemberNav).
  const bare = useBare();
  useMarkPortalShown(!bare);
  if (bare) return null;
  return (
    <>
      <div className="flex flex-col items-start gap-3.5 px-2.5 pt-1">
        <PortalBrand home={portal.home} />
        <PortalTag side={side} />
      </div>
      <PortalNavBody portal={portal} name={name} />
    </>
  );
}

/** The Blurbule mark and name, leading to the portal's start (the website is "View website", at the menu's end). */
export function PortalBrand({ home, compact = false }: { home: string; compact?: boolean }) {
  return (
    <Link href={home} className="pa-brand" aria-label={compact ? "Blurbule: your portal's start" : undefined}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icon.svg" alt="" width={34} height={34} />
      {!compact && <span>Blurbule</span>}
    </Link>
  );
}

/** Which portal this is, in its colours: "Learner" or "Artist studio". */
export function PortalTag({ side }: { side: Side }) {
  return <span className="pa-tag">{side === "artist" ? "Artist studio" : "Learner"}</span>;
}

/** The portal's places, the person's settings, the switch, the website and help, and Log out: the side menu's and the
 * phone sheet's own list, the same in both. */
export function PortalNavBody({ portal, name, labelledBy }: { portal: Portal; name: string; labelledBy?: string }) {
  const pathname = usePathname();
  const current = currentHref([...portal.main, ...portal.you], pathname);
  return (
    <nav aria-label={labelledBy ? undefined : portal.title} aria-labelledby={labelledBy} className="portal-nav">
      {/* No "Artist portal" / "Learner portal" label above the name (the user, 2026-12-12): the nav's name says it for screen readers. */}
      <div className="px-3 pt-1 pb-3">
        <p className="pa-name display text-[20px] leading-tight [overflow-wrap:anywhere]">{name}</p>
      </div>
      <PortalLinks links={portal.main} current={current} />
      <hr className="pa-rule mx-3 my-3" />
      <PortalLinks links={portal.you} current={current} tour="you" />
      <hr className="pa-rule mx-3 my-3" />
      {/* Someone who learns and teaches: the other portal, a row like the ones above it (the user, 2026-12-11). */}
      {portal.other && <SwitchLink link={portal.other} />}
      {/* The website and its help, now that the website's header isn't over the portal. */}
      <ul role="list" className="flex flex-col gap-1">
        <li>
          <Link href="/faq" className="portal-link">
            <QuestionCircle className="size-5" />
            <span className="min-w-0 flex-1">Help</span>
          </Link>
        </li>
        <li>
          <Link href="/" className="portal-link">
            <Globe className="size-5" />
            <span className="min-w-0 flex-1">View website</span>
          </Link>
        </li>
      </ul>
      <hr className="pa-rule mx-3 my-3" />
      <form action={logout}>
        <button type="submit" className="portal-link portal-logout w-full">
          <LogOut className="size-5" />
          Log out
        </button>
      </form>
    </nav>
  );
}

/** A globe: the website. */
function Globe({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.6 2.7 3.8 5.7 3.8 9s-1.2 6.3-3.8 9c-2.6-2.7-3.8-5.7-3.8-9S9.4 5.7 12 3z" />
    </svg>
  );
}

/** A question mark in a circle: Help. */
function QuestionCircle({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6" />
      <path d="M12 17.2h.01" />
    </svg>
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

/** `tour`: the list's name for the learner's first-time tour (SiteTour), which lights it up; each row has its own (PortalLink). */
export function PortalLinks({ links, current, tour }: { links: PortalLink[]; current: string | undefined; tour?: string }) {
  return (
    <ul role="list" data-tour={tour} className="flex flex-col gap-1">
      {links.map((l) => {
        const Icon = PORTAL_ICONS[l.icon];
        return (
          <li key={l.href}>
            <Link href={l.href} aria-current={l.href === current ? "page" : undefined} data-tour={l.tour} className="portal-link">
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
