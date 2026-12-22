"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import { useEffect, useRef } from "react";
import { BrandLogo } from "@/components/Logo";
import { LogOut } from "@/components/icons";
import { logout } from "@/app/actions/auth";

/** The admin pages, in the order the tabs show them: the segment under /admin each one is (none for Overview). */
const TABS = [
  { segment: null, href: "/admin", label: "Overview" },
  { segment: "activity", href: "/admin/activity", label: "Activity" },
  { segment: "bookings", href: "/admin/bookings", label: "Bookings" },
  { segment: "tutorials", href: "/admin/tutorials", label: "Tutorials" },
  { segment: "cash-flow", href: "/admin/cash-flow", label: "Cash flow" },
  { segment: "payments", href: "/admin/payments", label: "Payouts" },
  { segment: "reports", href: "/admin/reports", label: "Reports" },
  { segment: "cases", href: "/admin/cases", label: "Cases" },
  { segment: "people", href: "/admin/people", label: "People" },
  { segment: "messages", href: "/admin/messages", label: "Messages" },
  { segment: "blog", href: "/admin/blog", label: "Blog" },
  { segment: "newsletter", href: "/admin/newsletter", label: "Newsletter" },
  { segment: "affiliates", href: "/admin/affiliates", label: "Affiliates" },
  { segment: "storage", href: "/admin/storage", label: "Storage" },
] as const;

/** How many things wait for our team on each tab (lib/admin-counts.ts), shown on the tab. */
export type AdminTabCounts = Partial<Record<NonNullable<(typeof TABS)[number]["segment"]>, number>>;

/** The tabs, with the one for the page you're on lit, and what's waiting on each. */
export function AdminTabs({ counts }: { counts: AdminTabCounts }) {
  const segment = useSelectedLayoutSegment();
  return <TabList current={segment} counts={counts} />;
}

/** The same links while the page is still being worked out: nothing lit, no counts. */
export function AdminTabsFallback() {
  return <TabList />;
}

/**
 * The bar across the top: the logo and "Admin", the tabs as pills, and the way back to the website. The tabs share the
 * logo's row on a wide screen and have their own row below it otherwise (globals.css, .admin-bar). When the tabs are
 * wider than the screen they scroll sideways, with the lit tab brought into view (by moving the row only, never the
 * page, so a link to a section still lands on it).
 */
function TabList({ current, counts = {} }: { current?: string | null; counts?: AdminTabCounts }) {
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const row = list.current;
    const lit = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!row || !lit || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft = lit.offsetLeft - (row.clientWidth - lit.offsetWidth) / 2;
  }, [current]);

  // Which ends have more tabs past them (the scrollbar is hidden): globals.css fades those edges, so a phone shows the
  // row goes on rather than cutting a tab off mid-word (design review, 2026-12-19).
  useEffect(() => {
    const row = list.current;
    if (!row) return;
    const mark = () => {
      row.dataset.moreStart = String(row.scrollLeft > 2);
      row.dataset.moreEnd = String(row.scrollLeft + row.clientWidth < row.scrollWidth - 2);
    };
    mark();
    row.addEventListener("scroll", mark, { passive: true });
    window.addEventListener("resize", mark);
    return () => {
      row.removeEventListener("scroll", mark);
      window.removeEventListener("resize", mark);
    };
  }, [current]);

  return (
    <div className="admin-bar">
      <Link href="/admin" className="flex shrink-0 items-center gap-3 rounded-full pr-1">
        <BrandLogo eager label="Blurbule" className="h-9 w-auto" />
        <span aria-hidden className="h-6 w-px bg-line-strong" />
        <span className="text-small font-semibold text-ink">Admin</span>
      </Link>
      <nav aria-label="Admin" className="admin-nav">
        {/* The padding keeps each pill's focus ring clear of the edges the scrolling row would cut it at. */}
        <ul role="list" ref={list} className="admin-tabs">
          {TABS.map((t) => {
            const lit = current !== undefined && t.segment === current;
            const n = t.segment ? (counts[t.segment] ?? 0) : 0;
            return (
              <li key={t.href} className="shrink-0">
                <Link href={t.href} aria-current={lit ? "page" : undefined} className="admin-tab">
                  {t.label}
                  {n > 0 && (
                    <span className="min-w-[20px] rounded-full bg-rose-700 px-1.5 text-center text-[12px] leading-[20px] font-semibold text-white tabular-nums [[aria-current=page]_&]:bg-white [[aria-current=page]_&]:text-rose-800">
                      {n}
                      <span className="sr-only"> waiting</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {/* Log out where "Back to website" was (the user, 2026-12-15); it ends on the home page. */}
      <form action={logout} className="admin-back shrink-0">
        <button type="submit" className="flex min-h-11 items-center gap-2 rounded-full px-3 text-small font-medium text-ink-2 transition-colors hover:bg-blush-100 hover:text-ink">
          <LogOut className="size-[18px]" />
          Log out
        </button>
      </form>
    </div>
  );
}
