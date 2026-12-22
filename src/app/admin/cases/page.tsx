import Link from "next/link";
import { adminZone } from "@/lib/zones";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { all, one } from "@/lib/db";
import { formatUsd } from "@/lib/money";
import { ORDER_SEARCH_SQL } from "@/lib/order-number";
import { adminCounts } from "@/lib/admin-counts";
import { disputesOfPaymentsToUs, refundCases } from "@/lib/admin-refunds";
import { casesHref, DisputesTable, RefundsTable, type CasesTab, type DisputesShow, type RefundsShow } from "@/components/admin/RefundsTable";
import { DateTile, PageIntro, SearchBox, Segmented, Stats } from "@/components/admin/Dash";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Admin: Cases" };

type Found = { id: string; kind: "video" | "live"; ref_id: string; total_cents: number; refunded_cents: number; status: string; paid_at: string; learner: string; artist: string; title: string | null };

async function AdminCases({ searchParams }: { searchParams: PageProps<"/admin/cases">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/cases");
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 100);
  // Bank disputes and refunds are tabs, one table at a time (the user, 2026-12-13: "the tables should not be stacked").
  const tab: CasesTab = sp.tab === "refunds" ? "refunds" : "disputes";
  // Each table's own filter (d, r); older links said ?show=owed for both.
  const legacyOwed = sp.show === "owed";
  const dShow: DisputesShow = sp.d === "waiting" || sp.d === "owed" ? sp.d : legacyOwed ? "owed" : "all";
  const rShow: RefundsShow = sp.r === "owed" || legacyOwed ? "owed" : "all";
  const c = await adminCounts();
  const waiting = c.disputes + c.fixes - c.reportFixes;
  // What hangs on the open ones: each disputed amount not yet ruled on.
  const atStake = (await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM disputes WHERE ruling IS NULL AND status != 'warning_closed'"))!.c;
  const refunds = (await one<{ n: number; c: number; artist: number }>("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS c, COALESCE(SUM(artist_cents), 0) AS artist FROM refunds"))!;
  const disputes = (await one<{ won: number; lost: number; open: number }>(
    "SELECT COUNT(CASE WHEN outcome = 'won' THEN 1 END) AS won, COUNT(CASE WHEN outcome = 'lost' THEN 1 END) AS lost, COUNT(CASE WHEN outcome IS NULL AND status != 'warning_closed' THEN 1 END) AS open FROM disputes",
  ))!;

  const found = q
    ? await all<Found>(
        `SELECT p.id, p.kind, p.ref_id, p.total_cents, p.refunded_cents, p.status, p.paid_at, lu.name AS learner, au.name AS artist, l.title
           FROM payments p JOIN users lu ON lu.id = p.user_id JOIN users au ON au.id = p.expert_id
           LEFT JOIN looks l ON p.kind = 'video' AND l.id = p.ref_id
          WHERE p.kind IN ('video','live') AND (p.paid_at IS NOT NULL OR p.authorized_at IS NOT NULL)
            AND (instr(lower(lu.name), lower(?1)) > 0 OR instr(lower(lu.email), lower(?1)) > 0 OR instr(lower(au.name), lower(?1)) > 0 OR instr(lower(au.email), lower(?1)) > 0
                 OR instr(lower(COALESCE(l.title, '')), lower(?1)) > 0 OR p.ref_id = ?1 OR ${ORDER_SEARCH_SQL("p")})
          ORDER BY COALESCE(p.paid_at, p.authorized_at) DESC LIMIT 30`,
        q,
      )
    : [];

  // Every refund and bank dispute (the user, 2026-12-13), and what's still owed to us across them all. Bank disputes and
  // refunds we made without a bank are kept apart (the user, 2026-12-13); a refunded sale that was disputed too is a
  // dispute. Disputes waiting for our team come first, then the latest.
  const everything = await refundCases("all");
  // Payments made to Blurbule itself that a bank disputed (an artist's look spots, our check or what they owed; a
  // learner's what they owed): no sale in them, so listed under the table, and counted with the bank disputes.
  const toUs = await disputesOfPaymentsToUs();
  const toUsOwed = toUs.filter((o) => o.owedCents > 0);
  const owedTotal = everything.cases.reduce((s, x) => s + x.owed.cents, 0) + toUsOwed.reduce((s, o) => s + o.owedCents, 0);
  const owedCount = everything.counts.owed + toUsOwed.length;
  const isOwed = (c: (typeof everything.cases)[number]) => c.owed.cents > 0;
  const disputeCases = everything.cases
    .filter((c) => c.dispute)
    .sort((a, b) => Number(b.dispute!.needsYou.length > 0) - Number(a.dispute!.needsYou.length > 0));
  const refundOnly = everything.cases.filter((c) => !c.dispute);
  const dCounts = {
    all: disputeCases.length + toUs.length,
    waiting: disputeCases.filter((c) => c.dispute!.needsYou.length > 0).length + toUs.filter((o) => o.needsYou).length,
    owed: disputeCases.filter(isOwed).length + toUsOwed.length,
  };
  const rCounts = { all: refundOnly.length, owed: refundOnly.filter(isOwed).length };
  const dShown = dShow === "waiting" ? disputeCases.filter((c) => c.dispute!.needsYou.length > 0) : dShow === "owed" ? disputeCases.filter(isOwed) : disputeCases;
  const rShown = rShow === "owed" ? refundOnly.filter(isOwed) : refundOnly;
  const toUsShown = dShow === "waiting" ? toUs.filter((o) => o.needsYou) : dShow === "owed" ? toUsOwed : toUs;
  const params = { q, tab, d: dShow, r: rShow };
  // "Owed to us" opens the tab with something owed on it, disputes first.
  const owedTab: CasesTab = dCounts.owed || !rCounts.owed ? "disputes" : "refunds";

  return (
    <div className="container-page pt-10 pb-20">
      <PageIntro
        title="Cases"
        aside={<SearchBox action="/admin/cases" q={q} placeholder="A name, an email, a tutorial or a reference" clearHref="/admin/cases" label="Open any sale or session" />}
      >
        Bank disputes and the refunds we made without a bank, each on its own tab, and any sale or session by search. Each one has a case file with everything about it, so you can decide from the facts.
        Problems learners report are on the <Link href="/admin/reports" className="link font-semibold">Reports tab</Link>.
      </PageIntro>

      <Stats
        label="Cases at a glance"
        items={[
          { label: "Waiting for you", value: String(waiting), note: waiting ? `${formatUsd(atStake)} in disputes not ruled on yet` : "Nothing to decide", tone: waiting ? "warn" : "plain", href: waiting ? casesHref(params, { tab: "disputes", d: "waiting" }, "cases") : undefined },
          {
            label: "Refunded",
            value: formatUsd(refunds.c),
            note: `${refunds.n} refund${refunds.n === 1 ? "" : "s"}, ${formatUsd(refunds.artist)} paid by artists`,
            href: casesHref(params, { tab: "refunds" }, "cases"),
          },
          {
            label: "Bank disputes",
            value: String(disputes.open + disputes.won + disputes.lost),
            note: `${disputes.open} open, ${disputes.won} won, ${disputes.lost} lost`,
            href: casesHref(params, { tab: "disputes" }, "cases"),
          },
          {
            label: "Owed to us",
            value: formatUsd(owedTotal),
            note: owedTotal ? `On ${owedCount} case${owedCount === 1 ? "" : "s"}` : "Nothing owed",
            tone: owedTotal ? "warn" : "plain",
            href: owedTotal ? casesHref(params, { tab: owedTab, d: "owed", r: "owed" }, "cases") : undefined,
          },
        ]}
      />

      {q && (
        <section aria-labelledby="found-h" className="mt-10">
          <h3 id="found-h" className="display display-4 text-ink">
            {found.length ? `Matching “${q}”` : `Nothing matches “${q}”`}
          </h3>
          {found.length > 0 && (
            <ul role="list" className="mt-4 border-t border-line">
              {found.map((f) => (
                <li key={f.id}>
                  <Link href={`/admin/cases/${f.kind === "live" ? f.ref_id : f.id}`} className="group flex items-center gap-4 border-b border-line py-3">
                    <DateTile iso={f.paid_at} timezone={tz} tone="muted" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-ink group-hover:underline">{f.kind === "video" ? `“${f.title ?? "A tutorial"}”` : `Live session with ${f.artist}`}</span>
                      <span className="block text-small text-ink-2">
                        {f.learner}
                        {f.kind === "video" ? `, by ${f.artist}` : ""}
                      </span>
                    </span>
                    <span className="text-right text-small">
                      <span className="block font-semibold tabular-nums text-ink">{formatUsd(f.total_cents)}</span>
                      <span className="block text-ink-2">{f.refunded_cents ? `${formatUsd(f.refunded_cents)} refunded` : f.status === "paid" ? "Paid" : f.status}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <div id="cases" className="mt-12 scroll-mt-24">
        <Segmented
          label="Bank disputes or refunds"
          keepScroll
          items={[
            { label: "Bank disputes", count: dCounts.all, href: casesHref(params, { tab: "disputes" }), current: tab === "disputes" },
            { label: "Refunds", count: rCounts.all, href: casesHref(params, { tab: "refunds" }), current: tab === "refunds" },
          ]}
        />
        {tab === "disputes" ? (
          <DisputesTable cases={dShown} toUs={toUsShown} counts={dCounts} show={dShow} params={params} tz={tz} />
        ) : (
          <RefundsTable cases={rShown} counts={rCounts} show={rShow} params={params} tz={tz} />
        )}
      </div>
    </div>
  );
}

export default function AdminCasesPage({ searchParams }: PageProps<"/admin/cases">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminCases searchParams={searchParams} />
    </Suspense>
  );
}
