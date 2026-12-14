import { formatUsd } from "@/lib/money";
import { formatInZone } from "@/lib/zones";
import type { ReportItem } from "@/lib/admin-reports";
import { Countdown } from "@/components/Countdown";
import { ChevronDown } from "@/components/icons";
import { BadgeChip } from "./BadgeChip";
import { ReportDetails, stageChip } from "./ReportList";

// The Reports tab's table (the user, 2026-12-13: "more like the table in the cases page. but someone can open each one
// for more info"): one row per report with where it stands, what it's about, what was wrong, who sent it and what they
// paid, and whether a tutorial was awarded the Verified badge (the user, 2026-12-13). Each row opens, in place, to everything about it and what our team can do (ReportList.tsx). A row is a
// disclosure (details/summary), so it opens with a click, a tap or the keyboard, without scripts.

/** "Dec 8, 9:15 AM", or with the year when it's another year. */
function short(iso: string, tz: string) {
  const year = (d: string) => formatInZone(d, tz, { year: "numeric" });
  const thisYear = year(iso) === year(new Date().toISOString());
  return formatInZone(iso, tz, { month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit" });
}

const KIND: Record<ReportItem["about"]["kind"], string> = { tutorial: "Tutorial", live: "Live session", artist: "Artist" };

/** The columns, on wider screens: status, what it's about, its Verified badge, what was wrong, who sent it, what they paid, the opener. */
const GRID = "lg:grid lg:grid-cols-[11rem_minmax(0,1.1fr)_9.5rem_minmax(0,1.25fr)_10rem_7.5rem_1.5rem] lg:items-start lg:gap-x-5";

function Row({ r, tz, open }: { r: ReportItem; tz: string; open: boolean }) {
  const chip = stageChip(r, tz);
  const key = `${r.type}-${r.id}`;
  const paid = r.paid;
  return (
    <li id={key} className="scroll-mt-24">
      <details className="group" open={open || undefined}>
        <summary
          className={`relative flex cursor-pointer list-none flex-col gap-2.5 px-4 py-4 pr-12 text-small transition-colors hover:bg-blush-50 group-open:bg-blush-50 sm:px-5 lg:pr-5 [&::-webkit-details-marker]:hidden ${GRID}`}
        >
          {/* Where it stands, and by when when the artist is fixing it. */}
          <span className="flex flex-col items-start gap-1.5">
            <span className="sr-only">Status: </span>
            <span className={`rounded-full px-2.5 py-0.5 text-tag font-semibold ${chip.tone}`}>{r.stage === "fixing" && r.open ? "The artist is fixing it" : chip.text}</span>
            {r.stage === "fixing" && r.open && r.fix && <Countdown until={r.fix.dueAt} label="Time left for the artist to fix it" className="text-tag" />}
            <span className="text-tag text-ink-2">{r.type === "problem" ? "Problem report" : "Report"}</span>
          </span>

          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="sr-only">About: </span>
            <span className="text-tag text-ink-2">{KIND[r.about.kind]}</span>
            <span className="font-semibold text-ink [overflow-wrap:anywhere] lg:line-clamp-2">{r.about.title}</span>
            {r.about.kind !== "artist" && <span className="text-tag text-ink-2">By {r.artist.name}</span>}
            {r.othersOpen > 0 && (
              <span className="text-tag font-semibold text-rose-700">
                {r.othersOpen} other report{r.othersOpen === 1 ? "" : "s"} waiting about it
              </span>
            )}
          </span>

          {/* A tutorial's Verified badge; nothing for a live session or an artist (an empty cell on wider screens). */}
          <span className={`${r.about.badge ? "flex" : "hidden lg:flex"} min-w-0 flex-col items-start gap-1`}>
            <span className="text-tag text-ink-2 lg:sr-only">Verified badge</span>
            {r.about.badge ? (
              <BadgeChip b={r.about.badge} tz={tz} />
            ) : (
              <span className="text-ink-2">
                <span aria-hidden>–</span>
                <span className="sr-only">Not a tutorial</span>
              </span>
            )}
          </span>

          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="sr-only">What was wrong: </span>
            <span className="font-semibold text-ink">{r.reason}</span>
            <span className="line-clamp-2 text-ink-2 [overflow-wrap:anywhere]">{r.details || "No details added."}</span>
          </span>

          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="sr-only">Reported by: </span>
            <span className="text-ink [overflow-wrap:anywhere]">{r.reporter ? r.reporter.name : "A deleted account"}</span>
            <span className="text-tag text-ink-2">
              <time dateTime={r.createdAt}>{short(r.createdAt, tz)}</time>
            </span>
          </span>

          <span className="flex flex-col gap-0.5 lg:items-end lg:text-right">
            <span className="sr-only">Paid: </span>
            {paid ? (
              <>
                <span className="font-semibold tabular-nums text-ink">{formatUsd(paid.limits.total)}</span>
                <span className={`text-tag ${paid.refunded ? "font-semibold text-rose-700" : "text-ink-2"}`}>{paid.refunded ? `${formatUsd(paid.refunded)} refunded` : "Nothing refunded"}</span>
              </>
            ) : (
              <span className="text-ink-2">Didn’t buy it</span>
            )}
          </span>

          <span aria-hidden className="absolute top-4 right-4 grid size-6 place-items-center text-ink-2 lg:static lg:mt-0.5">
            <ChevronDown className="size-5 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </span>
        </summary>
        <div className="border-t border-line bg-paper px-4 py-6 sm:px-5">
          <ReportDetails r={r} tz={tz} />
        </div>
      </details>
    </li>
  );
}

/** `openKey`: the report to show opened ("problem-<id>"), from a reminder's link (lib/team-reminders.ts). */
export function ReportsTable({ items, tz, openKey }: { items: ReportItem[]; tz: string; openKey?: string }) {
  return (
    <div className="card overflow-hidden">
      {/* The column names, on wider screens; each row also names its parts for screen readers. */}
      <div aria-hidden className={`hidden border-b border-line px-5 pt-4 pb-3 text-label font-semibold text-ink-2 ${GRID}`}>
        <span>Status</span>
        <span>What it’s about</span>
        <span>Verified badge</span>
        <span>What was wrong</span>
        <span>Reported by</span>
        <span className="text-right">Paid</span>
        <span />
      </div>
      <ul role="list" className="divide-y divide-line">
        {items.map((r) => (
          <Row key={`${r.type}-${r.id}`} r={r} tz={tz} open={openKey === `${r.type}-${r.id}`} />
        ))}
      </ul>
      <p className="border-t border-line px-5 py-3 text-label text-ink-2">
        {items.length === 1 ? "1 report" : `${items.length} reports`}. Open one to see everything about it and decide.
      </p>
    </div>
  );
}
