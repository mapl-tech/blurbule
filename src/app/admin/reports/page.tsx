import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { formatUsd } from "@/lib/money";
import { REPORT_HOURS } from "@/lib/booking-rules";
import { adminZone, formatInZone } from "@/lib/zones";
import { movedReports, reportCounts, reportItems } from "@/lib/admin-reports";
import { removedLooks } from "@/lib/moderation";
import { putBack } from "@/app/actions/admin";
import { PageIntro, Pills, Stats } from "@/components/admin/Dash";
import { ReportsTable } from "@/components/admin/ReportsTable";
import { TryReports } from "@/components/admin/TryReports";
import { tryReportCounts, tryReportItems } from "@/lib/tries";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Admin: Reports" };

const NOTICES: Record<string, { tone: string; text: string }> = {
  removed: { tone: "success", text: "Taken down. The artist has been told why, and learners who bought it keep it." },
  hidden: { tone: "success", text: "Hidden. The artist has been told why. Show them again from their file: People, Artists, Hidden." },
  note: { tone: "warn", text: "Nothing was changed: write what to tell the artist first." },
};

const SHOWS = [
  { key: "open", label: "Waiting" },
  { key: "decided", label: "Decided" },
  { key: "all", label: "All" },
] as const;

async function AdminReports({ searchParams }: { searchParams: PageProps<"/admin/reports">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/reports");
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const show = SHOWS.find((s) => s.key === sp.show)?.key ?? "open";
  const c = await reportCounts();
  const items = await reportItems(show, tz);
  const tryItems = await tryReportItems(show);
  const tc = await tryReportCounts();
  const notice = typeof sp.report === "string" ? NOTICES[sp.report] : undefined;
  const removed = await removedLooks();
  const counts = { open: c.open + tc.open, decided: c.decided + tc.decided, all: c.open + c.decided + tc.open + tc.decided };
  // Reports that led to a refund or a bank dispute are on the Cases tab now (the user, 2026-12-13).
  const moved = await movedReports();

  return (
    <div className="container-page pt-10 pb-20">
      <PageIntro title="Reports">
        Every report on a video tutorial, a live session or an artist, the newest first. Open one for what was wrong, the artist and the learner, what
        they paid and where it went, and what you can do. Refunds are only for people who paid. A report that leads to a refund or a bank dispute moves
        to the <Link href="/admin/cases" className="link font-semibold">Cases tab</Link>.
      </PageIntro>

      <Stats
        label="Reports at a glance"
        items={[
          {
            label: "Waiting for you",
            value: String(c.open + tc.open),
            note: c.open + tc.open
              ? `${c.openProblems} from learners who paid, ${formatUsd(c.atStake)} at stake${tc.open ? `; ${tc.open} about Tries` : ""}`
              : "Nothing to decide",
            tone: c.open + tc.open ? "warn" : "plain",
          },
          {
            label: "Refunded, last 30 days",
            value: formatUsd(c.month.cents),
            note: `${c.month.refunded} problem report${c.month.refunded === 1 ? "" : "s"} refunded`,
            href: "/admin/cases?tab=refunds#cases",
          },
          { label: "Artist paid, last 30 days", value: String(c.month.paid), note: "Problem reports with nothing refunded" },
          { label: "Other reports, last 30 days", value: String(c.month.dealt + c.month.dismissed), note: `${c.month.dealt} dealt with, ${c.month.dismissed} dismissed` },
        ]}
      />

      <div className="mt-8">
        <Pills label="Show reports" items={SHOWS.map((s) => ({ label: s.label, count: counts[s.key], href: s.key === "open" ? "/admin/reports" : `/admin/reports?show=${s.key}`, current: s.key === show }))} />
        {(moved.disputes > 0 || moved.refunds > 0) && (
          <p className="mt-3 text-small text-ink-2">
            On the Cases tab now:{" "}
            {moved.disputes > 0 && (
              <Link href="/admin/cases#cases" className="link font-semibold">
                {moved.disputes} that became a bank dispute{moved.disputes === 1 ? "" : "s"}
              </Link>
            )}
            {moved.disputes > 0 && moved.refunds > 0 && " and "}
            {moved.refunds > 0 && (
              <Link href="/admin/cases?tab=refunds#cases" className="link font-semibold">
                {moved.refunds} refunded
              </Link>
            )}
            .
          </p>
        )}
      </div>

      {notice && (
        <p className={`notice notice-${notice.tone} mt-5`} role="status">
          {notice.text}
        </p>
      )}

      <section aria-labelledby="reports-h" className="mt-6">
        <h2 id="reports-h" className="sr-only">
          {SHOWS.find((s) => s.key === show)!.label} reports
        </h2>
        {items.length === 0 ? (
          <p className="border-y border-line py-5 text-small text-ink-2">
            {show === "open" ? `No reports waiting. Learners can report a problem for ${REPORT_HOURS} hours after buying a tutorial or after a live session, until they send its checklist, and anyone signed in can report a look or an artist.` : "No reports here yet."}
          </p>
        ) : (
          <ReportsTable items={items} tz={tz} openKey={typeof sp.open === "string" ? sp.open : undefined} />
        )}
      </section>

      {/* Tries and their comments members reported (lib/tries.ts): our team hides one or leaves it up. */}
      <section aria-labelledby="try-reports-h" className="mt-14">
        <h2 id="try-reports-h" className="display display-4 text-ink">
          Tries and comments
        </h2>
        <p className="mt-2 max-w-[44rem] text-small text-ink-2">
          {show === "open"
            ? `Reported by members, the newest first. Hide one that breaks the community rules, or leave it up: nothing is hidden until you decide. ${tc.open ? "" : "None waiting."}`
            : "Reported by members, the newest first. Put back one that was hidden by mistake."}
        </p>
        {tryItems.length > 0 ? <TryReports items={tryItems} tz={tz} /> : show !== "open" && <p className="mt-4 border-y border-line py-5 text-small text-ink-2">None here yet.</p>}
      </section>

      {removed.length > 0 && (
        <section aria-labelledby="removed-h" className="mt-14">
          <h2 id="removed-h" className="display display-4 text-ink">
            Taken down
          </h2>
          <p className="mt-2 max-w-[44rem] text-small text-ink-2">Tutorials our team took off the shop, the latest first. Buyers keep them. Put one back if it was a mistake.</p>
          <ul role="list" className="mt-4 border-t border-line">
            {removed.map((l) => (
              <li key={l.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-line py-4">
                <div className="min-w-0 max-w-[44rem]">
                  <Link href={`/looks/${l.id}`} className="font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
                    “{l.title}”
                  </Link>
                  <span className="text-small text-ink-2">
                    {" "}
                    by {l.artist}, {formatInZone(l.removed_at, tz, { month: "short", day: "numeric", year: "numeric" })}
                    {l.buyers > 0 && `, kept by ${l.buyers} buyer${l.buyers === 1 ? "" : "s"}`}
                  </span>
                  {l.removed_note && <p className="mt-1 text-small text-ink-2">{l.removed_note}</p>}
                </div>
                <form action={putBack.bind(null, l.id)}>
                  <button className="btn btn-secondary btn-sm">Put it back</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export default function AdminReportsPage(props: PageProps<"/admin/reports">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminReports searchParams={props.searchParams} />
    </Suspense>
  );
}
