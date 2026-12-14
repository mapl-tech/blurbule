import Link from "next/link";
import type { ReactNode } from "react";
import { currentSide, getCurrentUser } from "@/lib/auth";
import { getPortal, type PortalLink } from "@/lib/portal";
import type { Side } from "@/lib/sides";
import { logout } from "@/app/actions/auth";
import { BrandLogo } from "@/components/Logo";
import { MobileMenu } from "@/components/MobileMenu";
import { NavMenu } from "@/components/NavMenu";
import { SITE_GROUPS, type SiteGroup } from "@/lib/site-nav";
import { AppTabs, type Tab, type TabsView } from "@/components/AppTabs";
import { BellLink, PortalButton, PortalMenuLink, type PortalSummary } from "@/components/MemberNav";
import { PORTAL_ICONS } from "@/components/portal-icons";
import { LogOut } from "@/components/icons";

function Logo() {
  return (
    <Link href="/" aria-label="Blurbule home" className="-ml-1 flex min-h-11 shrink-0 items-center rounded-[10px] px-1 text-ink">
      <BrandLogo eager className="h-[54px] w-auto md:h-[62px]" />
    </Link>
  );
}

function Bar({ children }: { children?: ReactNode }) {
  return (
    <header data-site-header className="sticky top-0 z-40 border-b border-line/80 bg-paper/95 backdrop-blur-md supports-[backdrop-filter]:bg-paper/90">
      <div className="container-page flex h-16 items-center justify-between gap-2 min-[414px]:gap-3 md:h-[72px]">
        <Logo />
        {children}
      </div>
    </header>
  );
}

export function HeaderFallback() {
  return <Bar />;
}

type NavLink = { href: string; label: string };

export async function SiteHeader() {
  const user = await getCurrentUser();

  // A visitor: the site's three menus, Log in, and the one main button. A member: the Resources menu, their
  // notifications and a link to their portal; below 1024px the portal is the tab bar along the bottom (AppTabs).
  // Someone who learns and teaches has two portals: both are sent, and the header follows the one they're in.
  const views: Partial<Record<Side, TabsView>> = {};
  const portals: Partial<Record<Side, PortalSummary>> = {};
  let initial: Side = "learner";
  let both = false;
  const visitorLinks: NavLink[] = [{ href: "/login", label: "Log in" }];
  const cta: NavLink = { href: "/start", label: "Find my matches" };

  if (user) {
    both = user.learns && user.teaches;
    initial = await currentSide(user);
    const toTab = (l: PortalLink): Tab => {
      const Icon = PORTAL_ICONS[l.icon];
      return { href: l.href, label: l.label, icon: <Icon className="size-5" />, count: l.count, countLabel: l.countLabel };
    };
    for (const side of both ? (["learner", "artist"] as const) : [initial]) {
      const portal = await getPortal(user.id, side, both, user.role === "admin");
      const all = [...portal.main, ...portal.you];
      views[side] = {
        tabs: portal.tabs.flatMap((href) => all.filter((l) => l.href === href)).map(toTab),
        more: all.filter((l) => !portal.tabs.includes(l.href)).map(toTab),
        title: portal.title,
        other: portal.other && { ...toTab(portal.other), join: portal.other.join, note: portal.other.note },
      };
      portals[side] = { home: portal.home, title: portal.title, unread: portal.main.find((l) => l.href === "/notifications")?.count ?? 0 };
    }
  }
  const member = { portals, initial, both };

  return (
    <>
    <Bar>
      <div className="flex items-center gap-2">
        {/* A visitor's three menus (the footer's three columns) need 1024px; below that they go in the menu button. */}
        <nav aria-label="Main" className="hidden items-center gap-1 lg:flex xl:gap-2">
          {(user ? SITE_GROUPS.slice(-1) : SITE_GROUPS).map((g, i, groups) => (
            <NavMenu key={g.id} label={g.title} align={i === groups.length - 1 ? "right" : "left"}>
              <GroupLinks group={g} />
            </NavMenu>
          ))}
          {!user &&
            visitorLinks.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="flex min-h-11 items-center gap-2 rounded-full px-3.5 text-small font-medium text-ink-2 transition-colors hover:bg-blush-100 hover:text-ink"
              >
                {l.label}
              </Link>
            ))}
        </nav>

        {user && <BellLink {...member} />}

        {user ? (
          <>
            <PortalButton {...member} />
            {/* Last in the row: a member logs out from here on any page. Phones have it last in the menu instead. */}
            <form action={logout} className="hidden lg:block">
              <button
                type="submit"
                className="flex min-h-11 items-center gap-2 rounded-full px-3.5 text-small font-medium text-ink-2 transition-colors hover:bg-blush-100 hover:text-ink"
              >
                <LogOut className="size-[18px]" />
                Log out
              </button>
            </form>
          </>
        ) : (
          // One button from 360px up, after the desktop links and before the phone's menu (14px type below 414px, so
          // the logo, button and menu share one row). header-cta: while a hero shows the same button (HeroCtaWatch) it
          // is held back on phones and outlined on wider screens; under 360px it steps aside for the menu, which
          // starts with the same link.
          <Link
            href={cta.href}
            className="header-cta btn btn-primary btn-sm whitespace-nowrap max-[414px]:px-3 max-[414px]:text-[14px] lg:ml-2"
          >
            {cta.label}
          </Link>
        )}

        <div className="flex items-center gap-2 lg:hidden">
          <MobileMenu>
            <nav
              aria-label={user ? "Resources" : "Main"}
              className="card absolute right-0 top-[52px] flex max-h-[calc(100svh-5rem)] w-[min(20rem,calc(100vw-2.5rem))] flex-col gap-1 overflow-y-auto overscroll-contain p-2 shadow-lift"
            >
              {(user ? SITE_GROUPS.slice(-1) : SITE_GROUPS).map((g) => (
                <MenuGroup key={g.id} group={g} />
              ))}
              {!user && <hr className="mx-3 my-1 border-line" />}
              {!user &&
                visitorLinks.map((l) => (
                  <Link
                    key={l.href}
                    href={l.href}
                    className="flex min-h-12 items-center rounded-[16px] px-4 text-body text-ink hover:bg-blush-100"
                  >
                    {l.label}
                  </Link>
                ))}
              {user && (
                <>
                  <hr className="mx-3 my-1 border-line" />
                  <PortalMenuLink {...member} />
                  <form action={logout}>
                    <button className="flex min-h-12 w-full items-center rounded-[16px] px-4 text-body font-medium text-rose-700 hover:bg-blush-100">
                      Log out
                    </button>
                  </form>
                </>
              )}
            </nav>
          </MobileMenu>
        </div>
      </div>
    </Bar>
    {/* Outside the header: its backdrop blur would make it the box a fixed bar is placed in. */}
    {user && <AppTabs views={views} initial={initial} both={both} />}
    </>
  );
}

/** A header menu's links, each with its one-line note. */
function GroupLinks({ group }: { group: SiteGroup }) {
  return (
    <ul role="list" aria-label={group.title} className="flex flex-col gap-0.5">
      {group.links.map((l) => (
        <li key={l.href}>
          <Link href={l.href} className="flex min-h-14 flex-col justify-center rounded-[16px] px-4 py-2.5 hover:bg-blush-100">
            <span className="text-body font-semibold text-ink">{l.label}</span>
            <span className="text-small text-ink-2">{l.note}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** One of the menu button's groups: the footer column's heading and its links. */
function MenuGroup({ group }: { group: SiteGroup }) {
  const id = `menu-${group.id}`;
  return (
    <div className="pb-1">
      <p id={id} className="px-4 pt-2 pb-1 text-label font-semibold text-ink-2">
        {group.title}
      </p>
      <ul role="list" aria-labelledby={id} className="flex flex-col gap-2">
        {group.links.map((l) => (
          <li key={l.href}>
            <Link href={l.href} className="flex min-h-12 items-center rounded-[16px] px-4 text-body text-ink hover:bg-blush-100">
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
