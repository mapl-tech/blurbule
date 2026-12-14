"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isBare } from "@/components/PortalNav";
import { Bank, PayCard, Receipt } from "@/components/icons";

type Issue = { key: string; about: "account" | "tax" | "card"; title: string; body: string; href: string; cta: string; urgent: boolean };

/**
 * Payment details that need the artist (lib/payment-issues.ts): at the top of every Artist portal page, each with the way
 * to fix it, until it's fixed. Not on the Payouts page, which shows each beside its form, nor in a video room or the
 * first set-up, which have the whole screen.
 */
export function PaymentNote({ issues }: { issues: Issue[] }) {
  const pathname = usePathname();
  if (!issues.length || isBare(pathname) || pathname === "/studio/payouts") return null;
  return (
    <section aria-label="Your payment details" className="container-page pt-6 md:pt-8">
      <ul role="list" className="flex max-w-[860px] flex-col gap-3">
        {issues.map((i) => {
          const Icon = i.about === "account" ? Bank : i.about === "tax" ? Receipt : PayCard;
          return (
            <li key={i.key} className={`pay-note ${i.urgent ? "pay-note-urgent" : ""}`}>
              <Icon className={`mt-0.5 size-6 md:mt-0 ${i.urgent ? "text-amber" : "text-rose-700"}`} />
              <div className="min-w-0 flex-1 basis-[calc(100%-40px)] md:basis-0">
                <h2 className="text-body font-semibold text-ink">{i.title}</h2>
                <p className="mt-1 text-small text-ink-2">{i.body}</p>
              </div>
              <div className="shrink-0 pl-10 md:pl-0">
                <Link href={i.href} className="btn btn-secondary btn-sm whitespace-nowrap">
                  {i.cta}
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
