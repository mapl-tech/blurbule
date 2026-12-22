import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireUser } from "@/lib/auth";
import { all, one } from "@/lib/db";
import { formatUsd } from "@/lib/money";
import { REPORT_HOURS } from "@/lib/booking-rules";
import { checklistsSince, learnerCheckState, saleTutorialCheckState, tutorialCheckState, verifiedBadgeState, type BadgeState } from "@/lib/admin-checklists";
import { lookStatusWords } from "@/lib/admin-people";
import { lookKindLabel } from "@/lib/look-kinds";
import { videoLength } from "@/lib/video";
import { adminZone, formatInZone } from "@/lib/zones";
import { PageIntro, Pills, SearchBox, Segmented, Stats } from "@/components/admin/Dash";
import { BadgeChip } from "@/components/admin/BadgeChip";
import { BadgeForm } from "@/components/admin/PersonActions";
import { CheckChip } from "@/components/admin/CheckChip";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Admin: Tutorials" };

/*
 * Every tutorial artists have put up, and every sale of one (the user, 2026-12-13): whether the artist ticked their
 * checklist before the video went up, who bought it, and whether the learner ticked theirs after watching; and whether
 * each was awarded the Verified badge (the user, 2026-12-13). Live sessions and their checklists are on the Bookings tab.
 * Only reads, apart from removing a Verified badge or putting it back.
 */

/** Remove an awarded badge, or put back one our team removed (the user, 2026-12-13). Nothing for one not awarded. */
function BadgeControl({ b, lookId }: { b: BadgeState; lookId: string }) {
  if (b.state === "not") return null;
  return (
    <div className="mt-2">
      <BadgeForm lookId={lookId} removed={b.state === "removed"} />
    </div>
  );
}

type View = "tutorials" | "sales" | "checks";

type LookRow = {
  id: string; title: string; status: string; kind: string; published_at: string | null; video_file: string | null; video_seconds: number | null;
  left_at: string | null; removed_at: string | null; held_at: string | null; hidden_at: string | null; review_status: string;
  deleted_at: string | null; unpaid_at: string | null;
  artist_id: string; artist: string; artist_deleted: number; video_at: string | null;
  sales: number; paid_cents: number; sent: number; sent_missed: number; reported: number; due: number; late: number;
};

type SaleRow = {
  id: string; ref_id: string; kind: string; status: string; paid_at: string | null; created_at: string; total_cents: number; refunded_cents: number | null;
  title: string | null; video_file: string | null; published_at: string | null; video_at: string | null;
  buyer_id: string; buyer: string; buyer_deleted: number; artist_id: string; artist: string; artist_deleted: number;
};

// Every query takes the same values: ?1 when the learners' 72 hours began for a sale still in time, ?2 when checklists
// began, ?3 the search (empty for none), ?4 one tutorial's sales (empty for all). A value a query doesn't name is left
// out (lib/sql-dialect.ts).
const TUTORIAL = "l.published_at IS NOT NULL AND (l.sell_tutorial = 1 OR EXISTS (SELECT 1 FROM payments p WHERE p.kind = 'video' AND p.ref_id = l.id))";
const TICKED = "EXISTS (SELECT 1 FROM checklists c WHERE c.kind = 'tutorial' AND c.look_id = l.id AND c.video_file = l.video_file)";
const LOOK_SEARCH = "(?3 = '' OR instr(lower(l.title), lower(?3)) > 0 OR instr(lower(u.name), lower(?3)) > 0 OR instr(lower(u.email), lower(?3)) > 0 OR l.id = ?3)";

const LOOK_FILTERS = {
  all: { label: "Everything", sql: "TRUE" },
  unticked: { label: "Not completed by the artist", sql: `l.video_file IS NOT NULL AND NOT ${TICKED}` },
  on: { label: "On sale", sql: "l.status = 'published'" },
  off: { label: "Off sale or taken down", sql: "l.status != 'published'" },
} as const;
type LookFilter = keyof typeof LOOK_FILTERS;

// A sale: paid for and not refunded in full, as People › Artists counts it (lib/admin-people.ts). A sale refunded in
// full is on the Cases tab, under Refunds.
const SOLD = "p.kind = 'video' AND p.status = 'paid'";
const SENT = "EXISTS (SELECT 1 FROM learner_checks c WHERE c.payment_id = p.id)";
const REPORTED = "EXISTS (SELECT 1 FROM problem_reports r WHERE r.payment_id = p.id)";
const SALE_SEARCH = `(?3 = '' OR instr(lower(COALESCE(l.title, '')), lower(?3)) > 0 OR instr(lower(bu.name), lower(?3)) > 0 OR instr(lower(bu.email), lower(?3)) > 0
  OR instr(lower(se.name), lower(?3)) > 0 OR instr(lower(se.email), lower(?3)) > 0 OR p.id = ?3) AND (?4 = '' OR p.ref_id = ?4)`;

// One pill each for where the learner's checklist stands, so each sale is under one of them (or none: bought before
// checklists began).
const SALE_FILTERS = {
  all: { label: "Everything", sql: "TRUE" },
  sent: { label: "Completed", sql: SENT },
  due: { label: "Still has time", sql: `NOT ${SENT} AND NOT ${REPORTED} AND p.status = 'paid' AND p.paid_at > ?1` },
  reported: { label: "Reported a problem", sql: `NOT ${SENT} AND ${REPORTED}` },
  late: { label: "Not completed in time", sql: `NOT ${SENT} AND NOT ${REPORTED} AND p.status = 'paid' AND p.paid_at <= ?1 AND p.paid_at >= ?2` },
} as const;
type SaleFilter = keyof typeof SALE_FILTERS;

// Tutorial checks artists paid for (lib/look-checks.ts; the user, 2026-12-17). Being paid for, or declined, they're not
// checks yet. Waiting for us comes first, oldest first: the order to do them in.
type CheckRow = {
  id: string; look_id: string; status: string; checks: number; asked_at: string | null; checked_at: string | null; note: string | null;
  title: string; look_gone: number; artist_id: string; artist: string; artist_deleted: number; total_cents: number | null; checker: string | null;
};
const CHECK_SEARCH = "(?3 = '' OR instr(lower(l.title), lower(?3)) > 0 OR instr(lower(u.name), lower(?3)) > 0 OR instr(lower(u.email), lower(?3)) > 0 OR k.id = ?3)";
const CHECK_FILTERS = {
  waiting: { label: "Waiting for you", sql: "k.status = 'waiting' AND l.deleted_at IS NULL AND l.left_at IS NULL" },
  changes: { label: "Changes asked", sql: "k.status = 'changes'" },
  passed: { label: "Passed", sql: "k.status = 'passed'" },
  all: { label: "Everything", sql: "TRUE" },
} as const;
type CheckFilter = keyof typeof CHECK_FILTERS;
const CHECK_WORDS: Record<string, { label: string; tone: string }> = {
  waiting: { label: "Waiting for you", tone: "bg-amber-soft text-amber" },
  changes: { label: "Changes asked", tone: "bg-paper-2 text-ink-2" },
  passed: { label: "Passed", tone: "bg-sage-soft text-sage" },
  closed: { label: "Closed: look deleted", tone: "bg-paper-2 text-ink-2" },
};

const day = (iso: string | null, tz: string) => (iso ? formatInZone(iso, tz, { month: "short", day: "numeric", year: "numeric" }) : "–");

function PersonLink({ id, name, deleted, side }: { id: string; name: string; deleted: number; side: "learner" | "artist" }) {
  return (
    <Link href={`/admin/people/${id}?side=${side}`} className="link font-medium text-ink">
      {deleted ? "Deleted account" : name}
    </Link>
  );
}

function TutorialLink({ id, title }: { id: string; title: string | null }) {
  return title === null ? (
    <span className="text-ink-2">A tutorial since deleted</span>
  ) : (
    <Link href={`/looks/${id}`} className="link font-semibold text-ink">
      {title || "Untitled"}
    </Link>
  );
}

/** The learners' checklists for one tutorial, in figures. */
function LearnerFigures({ r }: { r: LookRow }) {
  if (!r.sales) return <span className="text-ink-2">No sales yet</span>;
  return (
    <span className="flex flex-col gap-0.5">
      <span className="font-semibold text-ink tabular-nums">
        {r.sent} of {r.sales} completed
      </span>
      {r.sent_missed > 0 && <span className="text-tag text-ink-2">{r.sent_missed} with something not ticked</span>}
      {r.reported > 0 && <span className="text-tag text-ink-2">{r.reported} reported a problem instead</span>}
      {r.due > 0 && (
        <span className="text-tag text-ink-2">
          {r.due} still {r.due === 1 ? "has" : "have"} time
        </span>
      )}
      {r.late > 0 && <span className="text-tag text-ink-2">{r.late} not completed in time</span>}
    </span>
  );
}

function paidWords(s: SaleRow) {
  return s.refunded_cents ? `${formatUsd(s.refunded_cents)} refunded` : null;
}

const th = "border-b border-line px-4 py-3 text-left text-label font-semibold whitespace-nowrap text-ink-2";
const td = "border-b border-line px-4 py-3.5 align-top";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-2">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

async function TutorialsView({ rows, tz, since }: { rows: LookRow[]; tz: string; since: string }) {
  const states = new Map(await Promise.all(rows.map(async (r) => [r.id, await tutorialCheckState(r, since)] as const)));
  const badges = new Map(await Promise.all(rows.map(async (r) => [r.id, await verifiedBadgeState(r)] as const)));
  const status = (r: LookRow) => lookStatusWords(r, tz).replace(/^Published .*/, "On sale");
  const video = (r: LookRow) =>
    r.video_file ? (
      <span className="flex flex-col gap-0.5">
        <span className="text-ink tabular-nums">{r.video_seconds ? videoLength(r.video_seconds) : "Length not known"}</span>
        <span className="text-tag text-ink-2">Uploaded {day(r.video_at, tz)}</span>
      </span>
    ) : (
      <span className="text-ink-2">No video</span>
    );
  const sales = (r: LookRow) =>
    r.sales ? (
      <span className="flex flex-col items-start gap-0.5">
        <span className="font-semibold text-ink tabular-nums">
          {r.sales} for {formatUsd(r.paid_cents)}
        </span>
        <Link href={`/admin/tutorials?view=sales&look=${r.id}`} className="link text-tag">
          See who bought it
        </Link>
      </span>
    ) : (
      <span className="text-ink-2">None yet</span>
    );
  return (
    <>
      {/* Phones and tablets: a card each. */}
      <ul role="list" className="card mt-4 divide-y divide-line lg:hidden">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-3 p-4 text-small">
            <div className="min-w-0">
              <TutorialLink id={r.id} title={r.title} />
              <span className="mt-1 block text-tag text-ink-2">
                By <PersonLink id={r.artist_id} name={r.artist} deleted={r.artist_deleted} side="artist" />, uploaded {day(r.published_at, tz)}
              </span>
            </div>
            <dl className="grid grid-cols-[minmax(7rem,9rem)_1fr] gap-x-4 gap-y-2.5">
              <Field label="Status">{status(r)}</Field>
              <Field label="Video">{video(r)}</Field>
              <Field label="Artist’s checklist">
                <CheckChip s={states.get(r.id)!} kind="tick" tz={tz} />
              </Field>
              <Field label="Sales">{sales(r)}</Field>
              <Field label="Learners’ checklists">
                <LearnerFigures r={r} />
              </Field>
              <Field label="Verified badge">
                <BadgeChip b={badges.get(r.id)!} tz={tz} />
                <BadgeControl b={badges.get(r.id)!} lookId={r.id} />
              </Field>
            </dl>
          </li>
        ))}
      </ul>

      {/* Wider screens: the table. */}
      <div role="region" aria-label="Table of uploaded tutorials, scrolls sideways" tabIndex={0} className="relative card mt-4 hidden overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rose-700)] lg:block">
        <table className="w-full min-w-[68rem] border-separate border-spacing-0 text-small">
          <thead>
            <tr>
              <th scope="col" className={`${th} pl-5`}>Tutorial</th>
              <th scope="col" className={th}>Artist</th>
              <th scope="col" className={th}>Uploaded</th>
              <th scope="col" className={th}>Video</th>
              <th scope="col" className={th}>Artist’s checklist</th>
              <th scope="col" className={th}>Sales</th>
              <th scope="col" className={th}>Learners’ checklists</th>
              <th scope="col" className={`${th} pr-5`}>Verified badge</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <th scope="row" className={`${td} w-[16rem] pl-5 text-left font-normal`}>
                  <TutorialLink id={r.id} title={r.title} />
                  <span className="mt-1 block text-tag text-ink-2">
                    {status(r)}
                    {r.kind !== "full" ? `, ${lookKindLabel(r.kind).toLowerCase()}` : ""}
                  </span>
                </th>
                <td className={td}>
                  <PersonLink id={r.artist_id} name={r.artist} deleted={r.artist_deleted} side="artist" />
                </td>
                <td className={`${td} whitespace-nowrap`}>{day(r.published_at, tz)}</td>
                <td className={`${td} whitespace-nowrap`}>{video(r)}</td>
                <td className={`${td} w-[15rem]`}>
                  <CheckChip s={states.get(r.id)!} kind="tick" tz={tz} />
                </td>
                <td className={`${td} whitespace-nowrap`}>{sales(r)}</td>
                <td className={`${td} whitespace-nowrap`}>
                  <LearnerFigures r={r} />
                </td>
                <td className={`${td} w-[13rem] pr-5`}>
                  <BadgeChip b={badges.get(r.id)!} tz={tz} />
                  <BadgeControl b={badges.get(r.id)!} lookId={r.id} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

async function SalesView({ rows, tz, since }: { rows: SaleRow[]; tz: string; since: string }) {
  const states = new Map(
    await Promise.all(
      rows.map(async (s) => [
        s.id,
        {
          artist: s.title === null ? null : await saleTutorialCheckState({ id: s.ref_id, video_file: s.video_file, published_at: s.published_at, video_at: s.video_at }, s, since),
          learner: await learnerCheckState(s, since),
        },
      ] as const),
    ),
  );
  const artistChip = (s: SaleRow) => {
    const a = states.get(s.id)!.artist;
    return a ? <CheckChip s={a} kind="tick" tz={tz} /> : <span className="text-ink-2">–</span>;
  };
  const paid = (s: SaleRow) => (
    <span className="flex flex-col gap-0.5">
      <span className="font-semibold text-ink tabular-nums">{formatUsd(s.total_cents)}</span>
      {paidWords(s) && <span className="text-tag text-ink-2">{paidWords(s)}</span>}
    </span>
  );
  return (
    <>
      <ul role="list" className="card mt-4 divide-y divide-line lg:hidden">
        {rows.map((s) => (
          <li key={s.id} className="flex flex-col gap-3 p-4 text-small">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <TutorialLink id={s.ref_id} title={s.title} />
                <span className="mt-1 block text-tag text-ink-2">Bought {day(s.paid_at ?? s.created_at, tz)}</span>
              </div>
              <span className="shrink-0">{paid(s)}</span>
            </div>
            <dl className="grid grid-cols-[minmax(7rem,9rem)_1fr] gap-x-4 gap-y-2.5">
              <Field label="Artist">
                <PersonLink id={s.artist_id} name={s.artist} deleted={s.artist_deleted} side="artist" />
              </Field>
              <Field label="Artist’s checklist">{artistChip(s)}</Field>
              <Field label="Learner">
                <PersonLink id={s.buyer_id} name={s.buyer} deleted={s.buyer_deleted} side="learner" />
              </Field>
              <Field label="Learner’s checklist">
                <CheckChip s={states.get(s.id)!.learner} kind="learner" tz={tz} />
              </Field>
            </dl>
            <Link href={`/admin/cases/${s.id}`} className="link self-start font-semibold">
              Case file
            </Link>
          </li>
        ))}
      </ul>

      <div role="region" aria-label="Table of tutorial sales, scrolls sideways" tabIndex={0} className="relative card mt-4 hidden overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rose-700)] lg:block">
        <table className="w-full min-w-[64rem] border-separate border-spacing-0 text-small">
          <thead>
            <tr>
              <th scope="col" className={`${th} pl-5`}>Bought</th>
              <th scope="col" className={th}>Tutorial</th>
              <th scope="col" className={th}>Artist</th>
              <th scope="col" className={th}>Artist’s checklist</th>
              <th scope="col" className={th}>Learner</th>
              <th scope="col" className={th}>Paid</th>
              <th scope="col" className={th}>Learner’s checklist</th>
              <th scope="col" className={`${th} pr-5`}>
                <span className="sr-only">Case file</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td className={`${td} pl-5 whitespace-nowrap`}>{day(s.paid_at ?? s.created_at, tz)}</td>
                <th scope="row" className={`${td} w-[14rem] text-left font-normal`}>
                  <TutorialLink id={s.ref_id} title={s.title} />
                </th>
                <td className={td}>
                  <PersonLink id={s.artist_id} name={s.artist} deleted={s.artist_deleted} side="artist" />
                </td>
                <td className={`${td} w-[14rem]`}>{artistChip(s)}</td>
                <td className={td}>
                  <PersonLink id={s.buyer_id} name={s.buyer} deleted={s.buyer_deleted} side="learner" />
                </td>
                <td className={`${td} whitespace-nowrap`}>{paid(s)}</td>
                <td className={`${td} w-[15rem]`}>
                  <CheckChip s={states.get(s.id)!.learner} kind="learner" tz={tz} />
                </td>
                <td className={`${td} pr-5 text-right whitespace-nowrap`}>
                  <Link href={`/admin/cases/${s.id}`} className="link">
                    Case file
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Tutorial checks artists paid for: where each stands, and its page, where it's watched and decided. */
function ChecksView({ rows, tz }: { rows: CheckRow[]; tz: string }) {
  const state = (k: CheckRow) => {
    const w = k.status === "waiting" && k.look_gone ? CHECK_WORDS.closed : (CHECK_WORDS[k.status] ?? CHECK_WORDS.closed);
    return (
      <span className="flex flex-col items-start gap-0.5">
        <span className={`rounded-[10px] px-2.5 py-0.5 text-tag font-semibold ${w.tone}`}>{w.label}</span>
        {k.checked_at && k.status !== "waiting" && (
          <span className="text-tag text-ink-2">
            {day(k.checked_at, tz)}
            {k.checker ? `, by ${k.checker}` : ""}
          </span>
        )}
      </span>
    );
  };
  const asked = (k: CheckRow) => (
    <span className="flex flex-col gap-0.5">
      <span className="text-ink">{day(k.asked_at, tz)}</span>
      {k.checks > 0 && <span className="text-tag text-ink-2">{k.status === "waiting" ? "Asked again after changes" : k.checks === 1 ? "Checked once" : `Checked ${k.checks} times`}</span>}
    </span>
  );
  const open = (k: CheckRow) => (
    <Link href={`/admin/tutorials/checks/${k.id}`} className={k.status === "waiting" && !k.look_gone ? "btn btn-primary btn-sm" : "link font-semibold"}>
      {k.status === "waiting" && !k.look_gone ? "Check it" : "Open"}
    </Link>
  );
  return (
    <>
      <ul role="list" className="card mt-4 divide-y divide-line lg:hidden">
        {rows.map((k) => (
          <li key={k.id} className="flex flex-col gap-3 p-4 text-small">
            <div className="min-w-0">
              <TutorialLink id={k.look_id} title={k.title} />
              <span className="mt-1 block text-tag text-ink-2">
                By <PersonLink id={k.artist_id} name={k.artist} deleted={k.artist_deleted} side="artist" />
              </span>
            </div>
            <dl className="grid grid-cols-[minmax(7rem,9rem)_1fr] gap-x-4 gap-y-2.5">
              <Field label="Asked">{asked(k)}</Field>
              <Field label="Paid">{k.total_cents !== null ? formatUsd(k.total_cents) : "–"}</Field>
              <Field label="Where it stands">{state(k)}</Field>
            </dl>
            <span className="self-start">{open(k)}</span>
          </li>
        ))}
      </ul>

      <div role="region" aria-label="Table of tutorial checks, scrolls sideways" tabIndex={0} className="relative card mt-4 hidden overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rose-700)] lg:block">
        <table className="w-full min-w-[56rem] border-separate border-spacing-0 text-small">
          <thead>
            <tr>
              <th scope="col" className={`${th} pl-5`}>Tutorial</th>
              <th scope="col" className={th}>Artist</th>
              <th scope="col" className={th}>Asked</th>
              <th scope="col" className={th}>Paid</th>
              <th scope="col" className={th}>Where it stands</th>
              <th scope="col" className={`${th} pr-5`}>
                <span className="sr-only">Open the check</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((k) => (
              <tr key={k.id}>
                <th scope="row" className={`${td} w-[16rem] pl-5 text-left font-normal`}>
                  <TutorialLink id={k.look_id} title={k.title} />
                </th>
                <td className={td}>
                  <PersonLink id={k.artist_id} name={k.artist} deleted={k.artist_deleted} side="artist" />
                </td>
                <td className={`${td} whitespace-nowrap`}>{asked(k)}</td>
                <td className={`${td} whitespace-nowrap tabular-nums`}>{k.total_cents !== null ? formatUsd(k.total_cents) : "–"}</td>
                <td className={td}>{state(k)}</td>
                <td className={`${td} pr-5 text-right whitespace-nowrap`}>{open(k)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** When a sale's REPORT_HOURS to report a problem started, for one still inside them now. */
const reportWindowStart = () => new Date(Date.now() - REPORT_HOURS * 3_600_000).toISOString();

async function AdminTutorials({ searchParams }: { searchParams: PageProps<"/admin/tutorials">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/tutorials");
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const view: View = str("view") === "sales" ? "sales" : str("view") === "checks" ? "checks" : "tutorials";
  const filters = view === "sales" ? SALE_FILTERS : view === "checks" ? CHECK_FILTERS : LOOK_FILTERS;
  const first = view === "checks" ? "waiting" : "all";
  const show: string = Object.hasOwn(filters, str("show")) ? str("show") : first;
  const q = str("q").trim().slice(0, 100);
  const lookId = view === "sales" ? str("look").slice(0, 64) : "";
  const cut = reportWindowStart();
  const since = await checklistsSince();
  const params = [cut, since, q, lookId] as const;

  const href = (o: { view?: View; show?: string; q?: string; look?: string }) => {
    const u = new URLSearchParams();
    const v = o.view ?? view;
    if (v !== "tutorials") u.set("view", v);
    const s = o.show ?? (o.view && o.view !== view ? (v === "checks" ? "waiting" : "all") : show);
    if (s !== (v === "checks" ? "waiting" : "all")) u.set("show", s);
    const qq = o.q ?? q;
    if (qq) u.set("q", qq);
    const lk = o.look ?? (v === "sales" ? lookId : "");
    if (lk) u.set("look", lk);
    const t = u.toString();
    return `/admin/tutorials${t ? `?${t}` : ""}`;
  };

  const lookStat = (await one<{ put_up: number; on_sale: number; with_video: number; ticked: number; legacy: number }>(
    `SELECT COUNT(*) AS put_up, COUNT(CASE WHEN l.status = 'published' THEN 1 END) AS on_sale,
            COUNT(CASE WHEN l.video_file IS NOT NULL THEN 1 END) AS with_video,
            COUNT(CASE WHEN l.video_file IS NOT NULL AND ${TICKED} THEN 1 END) AS ticked,
            COUNT(CASE WHEN l.video_file IS NOT NULL AND NOT ${TICKED} AND l.published_at < ?2 THEN 1 END) AS legacy
       FROM looks l WHERE ${TUTORIAL} AND CAST(?3 AS text) IS NOT NULL`,
    ...params.slice(0, 3),
  ))!;
  const saleStat = (await one<{ sold: number; kept: number; sent: number; due: number; reported: number; late: number }>(
    `SELECT COUNT(*) AS sold, COALESCE(SUM(p.total_cents - COALESCE(p.refunded_cents, 0)), 0) AS kept,
            COUNT(CASE WHEN ${SALE_FILTERS.sent.sql} THEN 1 END) AS sent, COUNT(CASE WHEN ${SALE_FILTERS.due.sql} THEN 1 END) AS due,
            COUNT(CASE WHEN ${SALE_FILTERS.reported.sql} THEN 1 END) AS reported, COUNT(CASE WHEN ${SALE_FILTERS.late.sql} THEN 1 END) AS late
       FROM payments p WHERE ${SOLD} AND CAST(?3 AS text) IS NOT NULL`,
    ...params.slice(0, 3),
  ))!;

  const lookFrom = `FROM looks l JOIN users u ON u.id = l.expert_id WHERE ${TUTORIAL} AND ${LOOK_SEARCH}`;
  const checkFrom = `FROM look_checks k JOIN looks l ON l.id = k.look_id JOIN users u ON u.id = k.expert_id
                    WHERE k.status IN ('waiting','changes','passed','closed') AND ${CHECK_SEARCH}`;
  const checksWaiting = (await one<{ n: number }>(`SELECT COUNT(*) AS n ${checkFrom.replace(CHECK_SEARCH, "TRUE")} AND ${CHECK_FILTERS.waiting.sql}`))!.n;
  const saleFrom = `FROM payments p JOIN users bu ON bu.id = p.user_id JOIN users se ON se.id = p.expert_id LEFT JOIN looks l ON l.id = p.ref_id
                   WHERE ${SOLD} AND ${SALE_SEARCH}`;
  const counts: Record<string, number> = Object.fromEntries(
    await Promise.all(
      Object.entries(filters).map(async ([k, f]) => [
        k,
        view === "sales"
          ? (await one<{ n: number }>(`SELECT COUNT(*) AS n ${saleFrom} AND ${f.sql}`, ...params))!.n
          : view === "checks"
            ? (await one<{ n: number }>(`SELECT COUNT(*) AS n ${checkFrom} AND ${f.sql}`, ...params.slice(0, 3)))!.n
            : (await one<{ n: number }>(`SELECT COUNT(*) AS n ${lookFrom} AND ${f.sql}`, ...params.slice(0, 3)))!.n,
      ]),
    ),
  );

  const lookRows =
    view === "tutorials"
      ? await all<LookRow>(
          `SELECT l.id, l.title, l.status, l.kind, l.published_at, l.video_file, l.video_seconds, l.left_at, l.removed_at, l.held_at, l.hidden_at, l.review_status,
                  l.deleted_at, l.unpaid_at,
                  u.id AS artist_id, u.name AS artist, u.password_hash = 'deleted' AS artist_deleted,
                  (SELECT f.created_at FROM files f WHERE f.id = l.video_file) AS video_at,
                  (SELECT COUNT(*) FROM payments p WHERE ${SOLD} AND p.ref_id = l.id) AS sales,
                  (SELECT COALESCE(SUM(p.total_cents - COALESCE(p.refunded_cents, 0)), 0) FROM payments p WHERE ${SOLD} AND p.ref_id = l.id) AS paid_cents,
                  (SELECT COUNT(*) FROM payments p WHERE ${SOLD} AND p.ref_id = l.id AND ${SENT}) AS sent,
                  (SELECT COUNT(*) FROM payments p JOIN learner_checks c ON c.payment_id = p.id
                    WHERE ${SOLD} AND p.ref_id = l.id AND EXISTS (SELECT 1 FROM jsonb_array_elements(c.items::jsonb) j WHERE (j.value ->> 'ticked') IN ('false', '0'))) AS sent_missed,
                  (SELECT COUNT(*) FROM payments p WHERE ${SOLD} AND p.ref_id = l.id AND ${SALE_FILTERS.reported.sql}) AS reported,
                  (SELECT COUNT(*) FROM payments p WHERE ${SOLD} AND p.ref_id = l.id AND ${SALE_FILTERS.due.sql}) AS due,
                  (SELECT COUNT(*) FROM payments p WHERE ${SOLD} AND p.ref_id = l.id AND ${SALE_FILTERS.late.sql}) AS late
             ${lookFrom} AND ${LOOK_FILTERS[show as LookFilter].sql}
            ORDER BY l.published_at DESC LIMIT 300`,
          ...params.slice(0, 3),
        )
      : [];
  const saleRows =
    view === "sales"
      ? await all<SaleRow>(
          `SELECT p.id, p.ref_id, p.kind, p.status, p.paid_at, p.created_at, p.total_cents, p.refunded_cents,
                  l.title, l.video_file, l.published_at, (SELECT f.created_at FROM files f WHERE f.id = l.video_file) AS video_at,
                  bu.id AS buyer_id, bu.name AS buyer, bu.password_hash = 'deleted' AS buyer_deleted,
                  se.id AS artist_id, se.name AS artist, se.password_hash = 'deleted' AS artist_deleted
             ${saleFrom} AND ${SALE_FILTERS[show as SaleFilter].sql}
            ORDER BY COALESCE(p.paid_at, p.created_at) DESC LIMIT 300`,
          ...params,
        )
      : [];
  const checkRows =
    view === "checks"
      ? await all<CheckRow>(
          `SELECT k.id, k.look_id, k.status, k.checks, k.asked_at, k.checked_at, k.note, l.title,
                  (l.deleted_at IS NOT NULL OR l.left_at IS NOT NULL) AS look_gone,
                  u.id AS artist_id, u.name AS artist, u.password_hash = 'deleted' AS artist_deleted,
                  (SELECT p.total_cents FROM payments p WHERE p.id = k.payment_id) AS total_cents,
                  (SELECT c.name FROM users c WHERE c.id = k.checked_by) AS checker
             ${checkFrom} AND ${CHECK_FILTERS[show as CheckFilter].sql}
            ORDER BY CASE WHEN k.status = 'waiting' THEN 0 ELSE 1 END,
                     CASE WHEN k.status = 'waiting' THEN k.asked_at END ASC, COALESCE(k.checked_at, k.asked_at) DESC LIMIT 300`,
          ...params.slice(0, 3),
        )
      : [];
  const lookTitle = lookId ? ((await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", lookId))?.title ?? "a deleted tutorial") : null;
  const rows = view === "sales" ? saleRows.length : view === "checks" ? checkRows.length : lookRows.length;

  return (
    <div className="container-page pt-10 pb-20">
      <PageIntro
        title="Tutorials"
        aside={
          <SearchBox
            action="/admin/tutorials"
            q={q}
            keep={{ ...(view !== "tutorials" ? { view } : {}), ...(show !== first ? { show } : {}), ...(lookId ? { look: lookId } : {}) }}
            placeholder={view === "sales" ? "A tutorial, a name or an email" : "A tutorial, an artist or an email"}
            clearHref={href({ q: "" })}
            label={view === "sales" ? "Find a sale" : view === "checks" ? "Find a check" : "Find a tutorial"}
          />
        }
      >
        Every tutorial artists have uploaded, and every sale of one: whether the artist completed their checklist before the video was uploaded, and whether
        the learner completed theirs after watching. A tutorial is awarded the Verified badge once a learner who paid for it completes their checklist
        with every item ticked and no complaint, or once our team passes a check its artist paid for. Once an artist has paid for a check, only that
        check can give it. It stays if someone complains later, but you can remove it. Sales refunded in full are on the{" "}
        <Link href="/admin/cases?tab=refunds#cases" className="link">
          Cases
        </Link>{" "}
        tab, and live sessions and their checklists on the{" "}
        <Link href="/admin/bookings?show=past" className="link">
          Bookings
        </Link>{" "}
        tab.
      </PageIntro>

      <Stats
        label="Tutorials at a glance"
        items={[
          { label: "Tutorials uploaded", value: String(lookStat.put_up), note: `${lookStat.on_sale} on sale now`, href: href({ view: "tutorials", show: "all", q: "" }) },
          {
            label: "Completed by the artist",
            value: `${lookStat.ticked} of ${lookStat.with_video}`,
            note:
              lookStat.with_video === lookStat.ticked
                ? lookStat.with_video ? "Every one completed" : "No videos yet"
                : lookStat.legacy === lookStat.with_video - lookStat.ticked
                  ? "The rest were uploaded before checklists began"
                  : `${lookStat.with_video - lookStat.ticked} not completed`,
            href: lookStat.with_video > lookStat.ticked ? href({ view: "tutorials", show: "unticked", q: "" }) : undefined,
          },
          { label: "Sold", value: String(saleStat.sold), note: `${formatUsd(saleStat.kept)} paid, after refunds`, href: href({ view: "sales", show: "all", q: "", look: "" }) },
          {
            label: "Learners’ checklists completed",
            value: String(saleStat.sent),
            note: `${saleStat.due} still ${saleStat.due === 1 ? "has" : "have"} time, ${saleStat.reported} reported a problem instead, ${saleStat.late} not completed in time`,
            href: href({ view: "sales", show: "sent", q: "", look: "" }),
          },
        ]}
      />

      <div className="mt-8 flex flex-col gap-4">
        <Segmented
          label="View"
          items={[
            { label: "Tutorials uploaded", href: href({ view: "tutorials", look: "" }), current: view === "tutorials" },
            { label: "Sales", href: href({ view: "sales" }), current: view === "sales" },
            { label: checksWaiting ? `Checks (${checksWaiting} waiting)` : "Checks", href: href({ view: "checks", look: "" }), current: view === "checks" },
          ]}
        />
        {lookTitle && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small">
            <span className="font-semibold text-ink">Sales of “{lookTitle}”</span>
            <Link href={href({ look: "" })} className="link font-semibold">
              Show every sale
            </Link>
          </p>
        )}
        <Pills label="Show" items={Object.entries(filters).map(([k, f]) => ({ label: f.label, count: counts[k], href: href({ show: k }), current: k === show }))} />
      </div>

      {rows === 0 ? (
        <p className="mt-6 border-y border-line py-5 text-small text-ink-2">
          {q
            ? `Nothing matches “${q}” here.`
            : view === "sales"
              ? "No sales here."
              : view === "checks"
                ? show === "waiting"
                  ? "No checks waiting. When an artist pays for one, it shows up here, and we email you."
                  : "No checks here."
                : "No tutorials here."}
        </p>
      ) : view === "sales" ? (
        <SalesView rows={saleRows} tz={tz} since={since} />
      ) : view === "checks" ? (
        <ChecksView rows={checkRows} tz={tz} />
      ) : (
        <TutorialsView rows={lookRows} tz={tz} since={since} />
      )}
      {rows === 300 && <p className="mt-3 text-tag text-ink-2">Showing the latest 300. Search to find older ones.</p>}
    </div>
  );
}

export default function AdminTutorialsPage({ searchParams }: PageProps<"/admin/tutorials">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminTutorials searchParams={searchParams} />
    </Suspense>
  );
}
