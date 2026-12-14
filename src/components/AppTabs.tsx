"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { logout } from "@/app/actions/auth";
import { Cross, LogOut, MoreDots } from "@/components/icons";
import { currentHref, isBare } from "@/components/PortalNav";
import { useSide } from "@/components/useSide";
import type { Side } from "@/lib/sides";

export type Tab = { href: string; label: string; icon: ReactNode; count?: number; countLabel?: string };
/** One portal as a phone shows it: its tabs, the rest under More, and the way to the other side (see Portal.other). */
export type TabsView = { tabs: Tab[]; more: Tab[]; title: string; other?: Tab & { join: boolean; note?: string } };

/**
 * Below 1024px, a member's portal as tabs along the bottom of the screen, within thumb reach, as in an app: the first
 * few places, then More, which slides up the rest of the portal and the way out. The tab for the page you're on is
 * marked (More, when the page is one of its own). The bar steps out of the way while you type (the keyboard would
 * otherwise push it up over the field), and its height is given to the page (--tabs-h in globals.css) so nothing hides
 * under it. A video room and an artist's first set-up have the whole screen. Someone who learns and teaches has a view
 * for each portal: the one in use shows, and More starts with the switch to the other.
 */
export function AppTabs({ views, initial, both }: { views: Partial<Record<Side, TabsView>>; initial: Side; both: boolean }) {
  const side = useSide(initial, both);
  const { tabs, more, title, other } = views[side] ?? views[initial]!;
  const pathname = usePathname();
  const [typing, setTyping] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const field = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select, [contenteditable]");
    const onIn = (e: FocusEvent) => setTyping(field(e.target));
    const onOut = () => setTyping(false);
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
    };
  }, []);

  // A link in the sheet goes to another page: the sheet closes behind it.
  useEffect(() => {
    sheet.current?.close();
  }, [pathname]);

  if (isBare(pathname)) return null;

  const current = currentHref([...tabs, ...more], pathname);
  const inMore = more.some((t) => t.href === current);
  const moreCount = more.reduce((n, t) => n + (t.count ?? 0), 0);

  return (
    <nav aria-label="Main" className="app-tabs lg:hidden" data-typing={typing ? "" : undefined}>
      <ul
        role="list"
        className="mx-auto grid max-w-[560px]"
        style={{ gridTemplateColumns: `repeat(${tabs.length + (more.length ? 1 : 0)}, minmax(0, 1fr))` }}
      >
        {tabs.map((t) => (
          <li key={t.href}>
            <Link href={t.href} aria-current={t.href === current ? "page" : undefined} className="app-tab">
              <TabIcon icon={t.icon} count={t.count} countLabel={t.countLabel} />
              {t.label}
            </Link>
          </li>
        ))}
        {more.length > 0 && (
          <li>
            <button
              type="button"
              aria-haspopup="dialog"
              data-current={inMore ? "" : undefined}
              onClick={() => sheet.current?.showModal()}
              className="app-tab w-full"
            >
              <TabIcon icon={<MoreDots />} count={moreCount} countLabel="new" />
              More
            </button>
          </li>
        )}
      </ul>

      {more.length > 0 && (
        // A modal sheet: focus moves into it and stays there, Escape or a tap outside closes it.
        <dialog
          ref={sheet}
          aria-labelledby="more-sheet-h"
          className="more-sheet"
          onClick={(e) => {
            if (e.target === e.currentTarget) e.currentTarget.close();
          }}
        >
          <div className="more-sheet-body">
            <div className="flex items-center justify-between gap-3 pb-2 pl-3">
              <p id="more-sheet-h" className="display text-[20px] leading-tight text-cocoa">
                {title}
              </p>
              <button
                type="button"
                onClick={() => sheet.current?.close()}
                className="flex size-11 items-center justify-center rounded-full border border-line-strong bg-card text-ink"
              >
                <Cross className="size-5" />
                <span className="sr-only">Close</span>
              </button>
            </div>
            {other?.join && (
              <Link href={other.href} className="portal-join portal-join-lg mb-3 !mt-1">
                <span className="shrink-0 text-rose-700 [&>svg]:size-6">{other.icon}</span>
                <span className="min-w-0">
                  <span className="block font-semibold text-rose-800">{other.label}</span>
                  {other.note && <span className="mt-0.5 block text-label text-ink-2">{other.note}</span>}
                </span>
              </Link>
            )}
            <ul role="list" className="flex flex-col gap-1">
              {more.map((t) => (
                <li key={t.href}>
                  <Link href={t.href} aria-current={t.href === current ? "page" : undefined} className="portal-link portal-link-lg">
                    {t.icon}
                    <span className="min-w-0 flex-1">{t.label}</span>
                    {t.count ? (
                      <span className="portal-count">
                        {t.count}
                        <span className="sr-only"> {t.countLabel}</span>
                      </span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-1 border-t border-line pt-2">
              {/* Someone who learns and teaches: the other portal sits just above Log out, as in the side menu: a row like
                  the ones above it, with a thin line under it. */}
              {other && !other.join && (
                <>
                  <Link href={other.href} className="portal-link portal-link-lg">
                    {other.icon}
                    <span className="min-w-0 flex-1">{other.label}</span>
                  </Link>
                  <hr className="my-2 border-line" />
                </>
              )}
              <form action={logout}>
                <button type="submit" className="portal-link portal-link-lg portal-logout w-full">
                  <LogOut className="size-5" />
                  Log out
                </button>
              </form>
            </div>
          </div>
        </dialog>
      )}
    </nav>
  );
}

function TabIcon({ icon, count, countLabel }: { icon: ReactNode; count?: number; countLabel?: string }) {
  return (
    <span className="relative">
      {icon}
      {count ? (
        <span className="absolute -top-1.5 left-[calc(100%-6px)] min-w-[18px] rounded-full bg-rose-700 px-1 text-center text-[12px] leading-[18px] font-semibold text-white tabular-nums">
          {count}
          <span className="sr-only"> {countLabel}</span>
        </span>
      ) : null}
    </span>
  );
}
