"use client";

import Link from "next/link";
import { createContext, useContext, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useBare } from "@/components/PortalNav";
import { Bank, PayCard, Receipt } from "@/components/icons";

type Issue = { key: string; about: "account" | "tax" | "card"; title: string; body: string; href: string; cta: string; urgent: boolean };

const Issues = createContext<Issue[]>([]);

/** What needs the artist (lib/payment-issues.ts), found once by PortalFrame for the page inside it. */
export function PaymentIssues({ issues, children }: { issues: Issue[]; children: ReactNode }) {
  return <Issues.Provider value={issues}>{children}</Issues.Provider>;
}

const COUNT = ["", "One", "Two", "Three", "Four", "Five"];

const icon = (i: Issue) => {
  const Icon = i.about === "account" ? Bank : i.about === "tax" ? Receipt : PayCard;
  return <Icon className={`mt-0.5 size-6 shrink-0 md:mt-0 ${i.urgent ? "text-amber" : "text-rose-700"}`} />;
};

/**
 * The Artist portal pages that show it: the overview and the Looks page, where a missing card or tax information stops
 * publishing (the user, 2026-12-17: "Card, tax, and payout reminders feel spammy across nearly every tab. Keep them on
 * the 2 or 3 most useful tabs"). The Payouts page shows each beside its form instead. The Looks page leaves out the
 * account we pay them into (payment-issues.ACCOUNT_ISSUES; the user, 2026-12-20).
 */
const SHOWN_ON = new Set(["/studio", "/studio/looks"]);

/**
 * Payment details that need the artist, each with the way to fix it, until it's fixed: just under the page's own title
 * (Sentinel, shown to the user 2026-12-15: the title first, then the warning), on the pages in SHOWN_ON only, so it
 * renders nothing anywhere else. Several at once share one box. `skip`: the kinds a page already asks for in its own
 * words, like the overview's set-up list (lib/payment-issues.ts keys).
 */
export function PaymentNote({ className = "", skip = [] }: { className?: string; skip?: readonly string[] }) {
  const pathname = usePathname();
  const bare = useBare();
  const issues = useContext(Issues).filter((i) => !skip.includes(i.key));
  if (!issues.length || bare || !SHOWN_ON.has(pathname)) return null;
  const tone = issues.some((i) => i.urgent) ? "pay-note-urgent" : "";
  if (issues.length === 1) {
    const i = issues[0];
    return (
      <section aria-labelledby="pay-note-h" className={`pay-note ${tone} ${className}`}>
        <div className="pay-note-row">
          {icon(i)}
          <div className="min-w-0 flex-1 basis-[calc(100%-40px)] md:basis-0">
            <h2 id="pay-note-h" className="text-body font-semibold text-ink">
              {i.title}
            </h2>
            <p className="mt-1 text-small text-ink-2">{i.body}</p>
          </div>
          <Link href={i.href} className="btn btn-primary btn-sm pay-note-btn">
            {i.cta}
          </Link>
        </div>
      </section>
    );
  }
  return (
    <section aria-labelledby="pay-note-h" className={`pay-note ${tone} ${className}`}>
      <h2 id="pay-note-h" className="text-body font-semibold text-ink">
        {COUNT[issues.length] ?? issues.length} things to sort out on your Payouts page
      </h2>
      <ul role="list" className="pay-note-list">
        {issues.map((i) => (
          <li key={i.key} className="pay-note-row">
            {icon(i)}
            <div className="min-w-0 flex-1 basis-[calc(100%-40px)] md:basis-0">
              <h3 className="text-body font-semibold text-ink">{i.title}</h3>
              <p className="mt-1 text-small text-ink-2">{i.body}</p>
            </div>
            <Link href={i.href} className="btn btn-primary btn-sm pay-note-btn">
              {i.cta}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
