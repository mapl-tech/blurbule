import Link from "next/link";
import { Suspense } from "react";
import { DateTime } from "luxon";
import { requireUser } from "@/lib/auth";
import { all, one } from "@/lib/db";
import { adminZone, formatInZone } from "@/lib/zones";
import { reminderWords } from "@/lib/reminders";
import { PageIntro, Pager, Pills, SearchBox, Segmented, Stats, dayKey, pageOf, type PerPage } from "@/components/admin/Dash";
import { Envelope } from "@/components/icons";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Admin: Reminder emails" };

// ---------------------------------------------------------------------------------------------
// Every reminder emailed, and how many (the user, 2026-12-13: "keep log of how many reminder emails were sent"; and
// earlier: "keep log of each time a reminder email is sent for anything ... this would be used as evidence against any
// refund claims and bank disputes"). Kept by lib/reminders.ts, each with its email's copy (email_log.reminder_id).
// ---------------------------------------------------------------------------------------------

type Row = {
  id: string;
  kind: string;
  step: string;
  ref_id: string;
  user_id: string;
  created_at: string;
  name: string | null;
  subject: string | null;
  status: string | null;
  provider: string | null;
  /** For a session's reminder: whether it went to the learner (1) or the artist (0). */
  to_learner: number | null;
  /** Whether ref_id is a payment (a tutorial's checklist, a learner's debt), for the link to its case file. */
  is_payment: number;
  /** For our team's reminder about a sale: the problem report on it, for the link to the Reports tab. */
  report_id: string | null;
};

/** The kinds, in the order the pills show them (lib/reminders.ts, ReminderKind). */
const KINDS = {
  session: { label: "Sessions coming up", sql: "r.kind = 'session'" },
  tutorial_check: { label: "Tutorial checklists", sql: "r.kind = 'tutorial_check'" },
  after_checklist: { label: "After-session forms", sql: "r.kind = 'after_checklist'" },
  money: { label: "Money owed", sql: "r.kind IN ('artist_debt','learner_debt')" },
  payout_details: { label: "Payout details", sql: "r.kind = 'payout_details'" },
  card: { label: "Cards running out", sql: "r.kind = 'card'" },
  look_spots: { label: "Look spots", sql: "r.kind = 'look_spots'" },
  team: { label: "For our team", sql: "r.kind = 'team'" },
} as const;
type Kind = keyof typeof KINDS;

/** An email the service took. One kept in the server log only (no email service set up) didn't reach anyone. */
const SENT_SQL = "(e.status = 'sent' AND COALESCE(e.provider, '') != 'log')";
const SHOW = {
  all: { label: "All", sql: "1 = 1" },
  sent: { label: "Sent", sql: SENT_SQL },
  unsent: { label: "Didn’t go", sql: `NOT ${SENT_SQL} OR e.id IS NULL` },
} as const;
type Show = keyof typeof SHOW;

function state(r: Row): { label: string; tone: string } {
  if (r.status === "sent" && r.provider !== "log") return { label: "Sent", tone: "bg-sage-soft text-sage" };
  if (r.status === "failed") return { label: "Turned down by the email service", tone: "bg-danger-soft text-danger" };
  if (r.status === "not_sent") return { label: "Not sent: no email service", tone: "bg-amber-soft text-amber" };
  // Kept in the server log instead: no service yet, a sample or test address, or held back on a test copy (EMAIL_ONLY_TO).
  if (r.status === "sent") return { label: "Not sent: server log only", tone: "bg-amber-soft text-amber" };
  return { label: "No copy kept", tone: "bg-paper-2 text-ink-2" };
}

/** Who it went to, as our team would say it. */
function role(r: Row) {
  if (r.kind === "team") return "";
  if (r.kind === "session") return r.to_learner === null ? "" : r.to_learner ? "learner" : "artist";
  return r.kind === "tutorial_check" || r.kind === "learner_debt" ? "learner" : "artist";
}

/** Where to see what it was about: the sale or session's case file, the person's file, or where our team decides it. */
function seeIt(r: Row): { href: string; label: string } | null {
  if (r.kind === "team") {
    const what = r.step.split(":")[0];
    if (what.startsWith("report") && r.report_id) return { href: `/admin/reports?open=problem-${r.report_id}#problem-${r.report_id}`, label: "Reports" };
    if (what === "content") return { href: `/admin/reports?open=content-${r.ref_id}#content-${r.ref_id}`, label: "Reports" };
    if (what === "payout") return { href: "/admin/payments?show=attention#payouts", label: "Payouts" };
    if (r.is_payment) return { href: `/admin/cases/${r.ref_id}`, label: "Case file" };
    return what.startsWith("dispute") ? { href: "/admin/cases?tab=disputes", label: "Bank disputes" } : null;
  }
  if (r.kind === "session" || r.kind === "after_checklist" || r.kind === "tutorial_check" || (r.kind === "learner_debt" && r.is_payment)) {
    return { href: `/admin/cases/${r.ref_id}`, label: "Case file" };
  }
  return { href: `/admin/people/${r.user_id}`, label: "Their file" };
}

async function AdminReminders({ searchParams }: { searchParams: PageProps<"/admin/activity/reminders">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/activity/reminders");
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const q = str("q").trim().slice(0, 100);
  const kind: Kind | null = Object.hasOwn(KINDS, str("kind")) ? (str("kind") as Kind) : null;
  const show: Show = Object.hasOwn(SHOW, str("show")) ? (str("show") as Show) : "all";
  // 25 or 50 to a page (the user, 2026-12-13); the filters' links go back to the first page.
  let per: PerPage = str("per") === "50" ? 50 : 25;

  const href = (o: { kind?: Kind | null; show?: Show; q?: string; page?: number; per?: PerPage }) => {
    const u = new URLSearchParams();
    const k = o.kind === undefined ? kind : o.kind;
    if (k) u.set("kind", k);
    const s = o.show ?? show;
    if (s !== "all") u.set("show", s);
    const qq = o.q ?? q;
    if (qq) u.set("q", qq);
    if ((o.per ?? per) === 50) u.set("per", "50");
    const p = o.page ?? 1;
    if (p > 1) u.set("page", String(p));
    const t = u.toString();
    return `/admin/activity/reminders${t ? `?${t}` : ""}`;
  };

  // The search looks at who it went to and what the email said.
  const search = q ? "(instr(lower(COALESCE(u.name, '')), lower(?1)) > 0 OR instr(lower(COALESCE(u.email, '')), lower(?1)) > 0 OR instr(lower(COALESCE(e.subject, '')), lower(?1)) > 0)" : "CAST(?1 AS text) IS NULL";
  const qArg = q || null;
  const from = "FROM reminders r LEFT JOIN email_log e ON e.reminder_id = r.id LEFT JOIN users u ON u.id = r.user_id";
  const count = async (where: string) => (await one<{ n: number }>(`SELECT COUNT(*) AS n ${from} WHERE (${where}) AND ${search}`, qArg))!.n;
  const showCounts = Object.fromEntries(
    await Promise.all((Object.keys(SHOW) as Show[]).map(async (s) => [s, await count(`(${SHOW[s].sql})${kind ? ` AND ${KINDS[kind].sql}` : ""}`)] as const)),
  ) as Record<Show, number>;
  const kindCounts = Object.fromEntries(
    await Promise.all((Object.keys(KINDS) as Kind[]).map(async (k) => [k, await count(`(${SHOW[show].sql}) AND ${KINDS[k].sql}`)] as const)),
  ) as Record<Kind, number>;

  const at = pageOf(str("per"), str("page"), showCounts[show]);
  per = at.per;
  const entries = await all<Row>(
    `SELECT r.id, r.kind, r.step, r.ref_id, r.user_id, r.created_at, u.name, e.subject, e.status, e.provider,
            (SELECT b.user_id = r.user_id FROM bookings b WHERE b.id = r.ref_id) AS to_learner,
            EXISTS (SELECT 1 FROM payments p WHERE p.id = r.ref_id) AS is_payment,
            CASE WHEN r.kind = 'team' THEN (SELECT pr.id FROM problem_reports pr WHERE pr.payment_id = r.ref_id ORDER BY pr.created_at DESC LIMIT 1) END AS report_id
       ${from}
      WHERE (${SHOW[show].sql})${kind ? ` AND ${KINDS[kind].sql}` : ""} AND ${search}
      ORDER BY r.created_at DESC, r.seq DESC LIMIT ${at.per} OFFSET ${at.offset}`,
    qArg,
  );

  // The figures, in our team's time zone, whatever the filters.
  const now = DateTime.now().setZone(tz);
  const iso = (d: DateTime) => d.toUTC().toISO()!;
  const stat = (await one<{ today: number; week: number; weekLearners: number; weekTeam: number; total: number; sessions: number; unsent: number; first: string | null }>(
    `SELECT COUNT(CASE WHEN ${SENT_SQL} AND r.created_at >= ?1 THEN 1 END) AS today,
            COUNT(CASE WHEN ${SENT_SQL} AND r.created_at >= ?2 THEN 1 END) AS week,
            COUNT(CASE WHEN ${SENT_SQL} AND r.created_at >= ?2 AND (r.kind IN ('tutorial_check','learner_debt')
                         OR (r.kind = 'session' AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = r.ref_id AND b.user_id = r.user_id))) THEN 1 END) AS "weekLearners",
            COUNT(CASE WHEN ${SENT_SQL} AND r.created_at >= ?2 AND r.kind = 'team' THEN 1 END) AS "weekTeam",
            COUNT(CASE WHEN ${SENT_SQL} THEN 1 END) AS total,
            COUNT(CASE WHEN ${SENT_SQL} AND r.kind = 'session' THEN 1 END) AS sessions,
            COUNT(CASE WHEN NOT ${SENT_SQL} OR e.id IS NULL THEN 1 END) AS unsent,
            MIN(r.created_at) AS first
       FROM reminders r LEFT JOIN email_log e ON e.reminder_id = r.id`,
    iso(now.startOf("day")),
    iso(now.minus({ days: 7 })),
  ))!;

  // Under a heading for each day: today, yesterday, then the date.
  const today = dayKey(now.toJSDate(), tz);
  const yesterday = dayKey(now.minus({ days: 1 }).toJSDate(), tz);
  const days: { key: string; title: string; items: Row[] }[] = [];
  for (const r of entries) {
    const k = dayKey(r.created_at, tz);
    let d = days.at(-1);
    if (!d || d.key !== k) {
      d = {
        key: k,
        title: k === today ? "Today" : k === yesterday ? "Yesterday" : formatInZone(`${k}T12:00:00Z`, "UTC", { weekday: "long", month: "long", day: "numeric", year: k.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" }),
        items: [],
      };
      days.push(d);
    }
    d.items.push(r);
  }
  const filtered = kind || show !== "all" || q;

  return (
    <div className="container-page pt-10 pb-20">
      <PageIntro
        title="Reminder emails"
        aside={
          <SearchBox
            action="/admin/activity/reminders"
            q={q}
            keep={{ ...(kind ? { kind } : {}), ...(show !== "all" ? { show } : {}), ...(per === 50 ? { per: "50" } : {}) }}
            placeholder="A name, an email or what it said"
            clearHref={href({ q: "" })}
            label="Find a reminder"
          />
        }
      >
        Every reminder we email, newest first: 3 days and 1 day before each session, to both; about checklists, money owed, payout details and cards; and
        to our team, every 24 hours, about anything waiting on a decision. Each is kept with the email it was, as the record for refund claims and bank
        disputes.
      </PageIntro>

      <Stats
        label="Reminder emails at a glance"
        items={[
          { label: "Sent today", value: String(stat.today), note: "Since midnight, your time" },
          {
            label: "Sent, last 7 days",
            value: String(stat.week),
            note: `${stat.weekLearners} to learners, ${stat.week - stat.weekLearners - stat.weekTeam} to artists${stat.weekTeam ? `, ${stat.weekTeam} to our team` : ""}`,
          },
          {
            label: "Sent in all",
            value: String(stat.total),
            note: stat.first ? `${stat.sessions} before sessions. Kept since ${formatInZone(stat.first, tz, { month: "short", day: "numeric", year: "numeric" })}` : "None yet",
            href: href({ show: "sent", kind: null, q: "" }),
          },
          {
            label: "Didn’t go",
            value: String(stat.unsent),
            note: stat.unsent ? "Turned down, or never reached the email service" : "Every one reached the email service",
            tone: stat.unsent ? "warn" : undefined,
            href: stat.unsent ? href({ show: "unsent", kind: null, q: "" }) : undefined,
          },
        ]}
      />

      <div className="mt-8 flex flex-col gap-4">
        <Segmented
          label="Whether it went"
          items={(Object.keys(SHOW) as Show[]).map((s) => ({ label: SHOW[s].label, count: showCounts[s], href: href({ show: s }), current: s === show }))}
        />
        <Pills
          label="What it was about"
          items={[
            { label: "Everything", count: showCounts[show], href: href({ kind: null }), current: !kind },
            ...(Object.keys(KINDS) as Kind[])
              .filter((k) => kindCounts[k] > 0 || k === kind)
              .map((k) => ({ label: KINDS[k].label, count: kindCounts[k], href: href({ kind: k }), current: k === kind })),
          ]}
        />
      </div>

      {entries.length === 0 ? (
        <p className="mt-6 border-y border-line py-5 text-small text-ink-2">
          {q
            ? `No reminder emails match “${q}”.`
            : filtered
              ? "None of these yet."
              : "No reminder emails yet. Each one shows up here when it goes: 3 days and 1 day before a session; about checklists, money owed, payout details and cards; and to our team about anything waiting on a decision."}
        </p>
      ) : (
        days.map((d) => (
          <section key={d.key} aria-labelledby={`day-${d.key}`} className="mt-8">
            <h3 id={`day-${d.key}`} className="text-small font-semibold text-ink-2">
              {d.title}
            </h3>
            <ul role="list" className="mt-2 border-t border-line">
              {d.items.map((r) => {
                const st = state(r);
                const link = seeIt(r);
                const who = role(r);
                return (
                  <li key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 border-b border-line py-4">
                    <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-paper-2 text-ink-2">
                      <Envelope className="size-[18px]" />
                    </span>
                    <div className="min-w-0 flex-1 basis-[14rem]">
                      <p id={`reminder-${r.id}`} className="text-ink [overflow-wrap:anywhere]">
                        {r.subject ? `“${r.subject}”` : reminderWords(r.kind, r.step)}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-label text-ink-2">
                        <time dateTime={r.created_at} className="tabular-nums">
                          {formatInZone(r.created_at, tz, { hour: "numeric", minute: "2-digit" })}
                        </time>
                        <span className={`rounded-full px-2.5 py-0.5 font-semibold ${r.kind === "team" ? "bg-cocoa text-white" : "bg-blush-200 text-rose-800"}`}>
                          To {r.kind === "team" ? "our team" : (r.name ?? "a deleted account")}
                          {who ? `, ${who}` : ""}
                        </span>
                        <span className={`rounded-full px-2.5 py-0.5 font-semibold ${st.tone}`}>{st.label}</span>
                        <span>{reminderWords(r.kind, r.step)}</span>
                      </p>
                    </div>
                    {link && (
                      <Link href={link.href} aria-describedby={`reminder-${r.id}`} className="btn btn-secondary btn-sm ml-14 shrink-0 sm:ml-0">
                        {link.label}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      <Pager page={at.page} per={per} total={showCounts[show]} href={(o) => href(o)} noun="reminder emails" label="Pages of reminder emails" />
    </div>
  );
}

export default function AdminRemindersPage({ searchParams }: PageProps<"/admin/activity/reminders">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminReminders searchParams={searchParams} />
    </Suspense>
  );
}
