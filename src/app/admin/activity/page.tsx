import { Suspense } from "react";
import { DateTime } from "luxon";
import { requireUser } from "@/lib/auth";
import { all, nowIso, one } from "@/lib/db";
import { adminZone, zoneLabel } from "@/lib/zones";
import { PER_PAGE, PageIntro, Pager, Pills, SearchBox, Segmented, Stats, pageOf, type PerPage } from "@/components/admin/Dash";
import { ACTIVITY_SELECT, ActivityTable, KINDS, type ActivityEntry, type ActivityKind } from "@/components/admin/ActivityTable";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Admin: Activity" };

// The kinds of change (the pills), their icons and where each entry links to: components/admin/ActivityTable.tsx.
type Kind = ActivityKind;

// "The site": what the site did to carry out a decision of our team's (getting back what a bank dispute cost, once it
// was ruled the artist's). It doesn't make decisions itself (the user, 2026-12-13): those wait for our team, with a
// reminder by email (lib/team-reminders.ts). Entries from before then may say "Automatically".
const WHO = { all: "Everyone", team: "Our team", auto: "The site" } as const;
type Who = keyof typeof WHO;
const WHO_SQL: Record<Who, string> = { all: "TRUE", team: "a.admin_id IS NOT NULL", auto: "a.admin_id IS NULL" };

async function AdminActivity({ searchParams }: { searchParams: PageProps<"/admin/activity">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/activity");
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const q = str("q").trim().slice(0, 100);
  const who: Who = Object.hasOwn(WHO, str("who")) ? (str("who") as Who) : "all";
  const kind: Kind | null = Object.hasOwn(KINDS, str("kind")) ? (str("kind") as Kind) : null;
  // 25 or 50 to a page (the user, 2026-12-13); the filters' links go back to the first page.
  let per: PerPage = str("per") === "50" ? 50 : 25;

  const href = (o: { who?: Who; kind?: Kind | null; q?: string; page?: number; per?: PerPage }) => {
    const u = new URLSearchParams();
    const w = o.who ?? who;
    if (w !== "all") u.set("who", w);
    const k = o.kind === undefined ? kind : o.kind;
    if (k) u.set("kind", k);
    const qq = o.q ?? q;
    if (qq) u.set("q", qq);
    if ((o.per ?? per) === 50) u.set("per", "50");
    const p = o.page ?? 1;
    if (p > 1) u.set("page", String(p));
    const t = u.toString();
    return `/admin/activity${t ? `?${t}` : ""}`;
  };

  // The search looks in what happened and who did it.
  const search = q ? "(instr(lower(a.summary), lower(?1)) > 0 OR instr(lower(COALESCE(u.name, '')), lower(?1)) > 0)" : "CAST(?1 AS text) IS NULL";
  const qArg = q || null;
  const from = "FROM admin_log a LEFT JOIN users u ON u.id = a.admin_id";
  const count = async (where: string) => (await one<{ n: number }>(`SELECT COUNT(*) AS n ${from} WHERE ${where} AND ${search}`, qArg))!.n;

  // How many each pill holds, with the other filters applied.
  const whoCounts = Object.fromEntries(
    await Promise.all((Object.keys(WHO) as Who[]).map(async (w) => [w, await count(`${WHO_SQL[w]}${kind ? ` AND ${KINDS[kind].sql}` : ""}`)] as const)),
  ) as Record<Who, number>;
  const kindCounts = Object.fromEntries(
    await Promise.all((Object.keys(KINDS) as Kind[]).map(async (k) => [k, await count(`${WHO_SQL[who]} AND ${KINDS[k].sql}`)] as const)),
  ) as Record<Kind, number>;
  const allKinds = whoCounts[who];
  const at = pageOf(str("per"), str("page"), allKinds);
  per = at.per;

  const where = `${WHO_SQL[who]}${kind ? ` AND ${KINDS[kind].sql}` : ""} AND ${search}`;
  const entries = await all<ActivityEntry>(`${ACTIVITY_SELECT} WHERE ${where} ORDER BY a.created_at DESC, a.seq DESC LIMIT ${at.per} OFFSET ${at.offset}`, qArg);

  // The figures, in our team's time zone, whatever the filters.
  const now = DateTime.now().setZone(tz);
  const iso = (d: DateTime) => d.toUTC().toISO()!;
  const stat = (await one<{ week: number; weekTeam: number; money: number }>(
    `SELECT COUNT(CASE WHEN created_at >= ?1 THEN 1 END) AS week,
            COUNT(CASE WHEN created_at >= ?1 AND admin_id IS NOT NULL THEN 1 END) AS "weekTeam",
            COUNT(CASE WHEN created_at >= ?2 AND (action IN ('refund','artist_card_charged','dispute_ruled','report_decided') OR starts_with(action, 'debt_')) THEN 1 END) AS money
       FROM admin_log`,
    iso(now.minus({ days: 7 })),
    iso(now.minus({ days: 30 })),
  ))!;
  const reminders = (await one<{ sent: number; unsent: number }>(
    `SELECT COUNT(CASE WHEN e.status = 'sent' AND COALESCE(e.provider, '') != 'log' THEN 1 END) AS sent,
            COUNT(CASE WHEN NOT (e.status = 'sent' AND COALESCE(e.provider, '') != 'log') OR e.id IS NULL THEN 1 END) AS unsent
       FROM reminders r LEFT JOIN email_log e ON e.reminder_id = r.id WHERE r.created_at >= ?`,
    iso(now.minus({ days: 7 })),
  ))!;
  const last = await one<{ created_at: string; who: string | null; admin_id: string | null }>(
    "SELECT a.created_at, u.name AS who, a.admin_id FROM admin_log a LEFT JOIN users u ON u.id = a.admin_id ORDER BY a.created_at DESC, a.seq DESC LIMIT 1",
  );
  const ago = (at: string) => {
    const mins = Math.max(0, Math.round((Date.parse(nowIso()) - Date.parse(at)) / 60_000));
    if (mins < 1) return "Just now";
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
    const days = Math.round(hours / 24);
    return `${days} day${days === 1 ? "" : "s"} ago`;
  };

  const filtered = who !== "all" || kind || q;

  return (
    <div className="container-page pt-10 pb-20">
      <PageIntro
        title="Activity"
        aside={
          <SearchBox
            action="/admin/activity"
            q={q}
            keep={{ ...(who !== "all" ? { who } : {}), ...(kind ? { kind } : {}), ...(per === 50 ? { per: "50" } : {}) }}
            placeholder="What happened, or who did it"
            clearHref={href({ q: "" })}
            label="Find a change"
          />
        }
      >
        Every change made on these pages, newest first, with who made it and a link to what it was about. The site doesn’t decide for you: when something
        is waiting on a decision, we email you every 24 hours until it’s made. Kept as the record for refunds and bank disputes.
      </PageIntro>

      <Stats
        label="Activity at a glance"
        items={[
          { label: "Last 7 days", value: String(stat.week), note: `${stat.weekTeam} by our team, ${stat.week - stat.weekTeam} by the site` },
          {
            label: "Money decisions, 30 days",
            value: String(stat.money),
            note: "Refunds, rulings, charges and debts",
            href: href({ kind: "money", who: "all", q: "" }),
          },
          {
            label: "Last change",
            value: last ? ago(last.created_at) : "None yet",
            note: last ? (last.admin_id ? `By ${last.who ?? "someone on our team"}` : "By the site") : "Changes show up here",
          },
          {
            // The reminders' own log (the user, 2026-12-13: "keep log of how many reminder emails were sent").
            label: "Reminder emails, 7 days",
            value: String(reminders.sent),
            note: reminders.unsent ? `${reminders.unsent} didn’t go. See every one` : "Sent. See every one, with its email",
            tone: reminders.unsent ? "warn" : undefined,
            href: "/admin/activity/reminders",
          },
        ]}
      />

      <div className="mt-8 flex flex-col gap-4">
        <Segmented
          label="Who made the change"
          items={(Object.keys(WHO) as Who[]).map((w) => ({ label: WHO[w], count: whoCounts[w], href: href({ who: w }), current: w === who }))}
        />
        <Pills
          label="Kind of change"
          items={[
            { label: "Everything", count: allKinds, href: href({ kind: null }), current: !kind },
            ...(Object.keys(KINDS) as Kind[])
              .filter((k) => kindCounts[k] > 0 || k === kind)
              .map((k) => ({ label: KINDS[k].label, count: kindCounts[k], href: href({ kind: k }), current: k === kind })),
          ]}
        />
      </div>

      {entries.length === 0 ? (
        <p className="mt-6 border-y border-line py-5 text-small text-ink-2">
          {q ? `No changes match “${q}”.` : filtered ? "No changes of this kind yet." : "Nothing yet. Every change made on these pages is listed here, with who made it."}
        </p>
      ) : (
        <div className="mt-6">
          <ActivityTable
            entries={entries}
            tz={tz}
            now={iso(now)}
            footer={`${allKinds > PER_PAGE[0] ? "Newest first." : `${allKinds === 1 ? "1 change" : `${allKinds} changes`}, newest first.`} Times in your time zone, ${zoneLabel(tz)}.`}
          />
        </div>
      )}

      <Pager page={at.page} per={per} total={allKinds} href={(o) => href(o)} noun="changes" label="Pages of changes" />
    </div>
  );
}

export default function AdminActivityPage({ searchParams }: PageProps<"/admin/activity">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminActivity searchParams={searchParams} />
    </Suspense>
  );
}
