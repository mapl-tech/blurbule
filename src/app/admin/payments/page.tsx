import Link from "next/link";
import { adminZone } from "@/lib/zones";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { nowIso, one } from "@/lib/db";
import { formatUsd } from "@/lib/money";
import { duePayouts, OwedView, owedPeople, paymentCount, PaymentsView, payoutRows, payoutShown, PayoutsView, type PayoutShow } from "@/components/admin/Money";
import { PageIntro, SearchBox, Segmented, Stats } from "@/components/admin/Dash";
import { awaitingApple } from "@/lib/app-tutorials";
import { PageSkeleton } from "@/components/ui";
import { ChevronRight } from "@/components/icons";

export const metadata = { title: "Admin: Payouts" };

type View = "payouts" | "owed" | "payments";
const SHOWS: PayoutShow[] = ["all", "attention", "waiting", "arrived", "stopped"];

async function AdminPayments({ searchParams }: { searchParams: PageProps<"/admin/payments">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/payments");
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const q = str("q").trim().slice(0, 100);
  // One view at a time, not stacked (as on the Cases tab). A search is always of payments.
  const view: View = q ? "payments" : str("view") === "owed" ? "owed" : str("view") === "payments" ? "payments" : "payouts";
  const show: PayoutShow = (SHOWS as string[]).includes(str("show")) ? (str("show") as PayoutShow) : "all";

  const href = (o: { view?: View; show?: PayoutShow; q?: string }, hash = "views") => {
    const u = new URLSearchParams();
    const v = o.view ?? view;
    const qq = o.q ?? (v === "payments" ? q : "");
    if (v !== "payouts" && !qq) u.set("view", v);
    if (qq) u.set("q", qq);
    const s = o.show ?? (v === "payouts" ? show : "all");
    if (v === "payouts" && s !== "all") u.set("show", s);
    const t = u.toString();
    return `/admin/payments${t ? `?${t}` : ""}${hash ? `#${hash}` : ""}`;
  };

  const due = await duePayouts();
  const apple = await awaitingApple();
  const rows = await payoutRows(tz);
  const owed = await owedPeople();
  const attention = payoutShown(rows, "attention");
  const dueCents = due.reduce((s, w) => s + w.cents, 0);
  const sent = (await one<{ c: number; f: number; n: number }>(
    "SELECT COALESCE(SUM(amount_cents), 0) AS c, COALESCE(SUM(fee_cents), 0) AS f, COUNT(*) AS n FROM payouts WHERE status IN ('sending','sent','paid') AND sent_at >= ?",
    new Date(Date.parse(nowIso()) - 30 * 86_400_000).toISOString(),
  ))!;
  const payoutsTotal = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM payouts"))!.n;
  const people = owed.artists.length + owed.learners.length;

  // What to look at first: a payout that needs us, else the biggest one due.
  const firstBad = attention[0];
  const firstDue = due[0];

  return (
    <div className="container-page pt-10 pb-20">
      <PageIntro
        title="Payouts"
        aside={<SearchBox action="/admin/payments" q={q} placeholder="A name, an email or a tutorial" clearHref={href({ view: "payments", q: "" })} label="Find a payment" />}
      >
        Money going out to artists through Wise, what people owe Blurbule, and every payment, with a refund by hand when one’s needed. Bank disputes are
        on <Link href="/admin/cases" className="link font-semibold">Cases</Link>, and problem reports on <Link href="/admin/reports" className="link font-semibold">Reports</Link>.
      </PageIntro>

      <Stats
        label="Payouts at a glance"
        items={[
          {
            label: "Due, not sent yet",
            value: formatUsd(dueCents),
            note: due.length ? `To ${due.length} artist${due.length === 1 ? "" : "s"}` : "Nothing waiting",
            href: href({ view: "payouts", show: "all" }),
          },
          {
            label: "Sent, last 30 days",
            value: formatUsd(sent.c),
            note: `${sent.n} transfer${sent.n === 1 ? "" : "s"}, ${formatUsd(sent.f)} in Wise fees paid by artists`,
            href: href({ view: "payouts", show: "all" }),
          },
          {
            label: "Need you",
            value: String(attention.length),
            note: attention.length ? "Failed, or sent back by a bank" : "Nothing failed",
            tone: attention.length ? "warn" : "plain",
            href: attention.length ? href({ view: "payouts", show: "attention" }) : undefined,
          },
          {
            label: "Owed to Blurbule",
            value: formatUsd(owed.total),
            note: people ? `By ${owed.artists.length} artist${owed.artists.length === 1 ? "" : "s"} and ${owed.learners.length} learner${owed.learners.length === 1 ? "" : "s"}` : "Nobody owes anything",
            tone: owed.total ? "warn" : "plain",
            href: href({ view: "owed" }),
          },
        ]}
      />

      {view === "payouts" && (firstBad || firstDue) && (
        <Link
          href={`/admin/people/${firstBad ? firstBad.expert_id : firstDue.expert_id}`}
          className="mt-8 flex items-center gap-4 rounded-[24px] bg-ink p-6 text-white transition-colors hover:bg-cocoa"
        >
          <div className="min-w-0 flex-1">
            {firstBad ? (
              <>
                <p className="text-label font-semibold text-white/70">Needs you</p>
                <p className="display mt-2 text-[24px] leading-tight sm:text-[26px]">
                  {formatUsd(firstBad.amount_cents)} to {firstBad.name}
                </p>
                <p className="mt-1 text-white/80">
                  {firstBad.status_note ?? firstBad.status_text}{firstBad.error ? ` ${firstBad.error}` : ""}
                </p>
              </>
            ) : (
              <>
                <p className="text-label font-semibold text-white/70">Next out</p>
                <p className="display mt-2 text-[24px] leading-tight sm:text-[26px]">
                  {formatUsd(firstDue.cents)} to {firstDue.name}
                </p>
                <p className="mt-1 text-white/80">{firstDue.why}</p>
              </>
            )}
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 text-label font-semibold">
            <span className="hidden sm:inline">Their file</span>
            <ChevronRight className="size-5" />
          </span>
        </Link>
      )}

      <div id="views" className="mt-10 scroll-mt-24">
        <Segmented
          label="Payouts, money owed or payments"
          keepScroll
          items={[
            { label: "Payouts", count: payoutsTotal, href: href({ view: "payouts" }), current: view === "payouts" },
            { label: "Owed to Blurbule", count: people, href: href({ view: "owed" }), current: view === "owed" },
            { label: "Payments", count: await paymentCount(view === "payments" ? q : ""), href: href({ view: "payments" }), current: view === "payments" },
          ]}
        />
        {view === "payouts" ? (
          <PayoutsView due={due} rows={rows} show={show} href={(s) => href({ view: "payouts", show: s })} tz={tz} apple={apple} />
        ) : view === "owed" ? (
          <OwedView owed={owed} tz={tz} />
        ) : (
          <PaymentsView query={q} tz={tz} />
        )}
      </div>
    </div>
  );
}

export default function AdminPaymentsPage({ searchParams }: PageProps<"/admin/payments">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminPayments searchParams={searchParams} />
    </Suspense>
  );
}
