import Link from "next/link";
import { Suspense } from "react";
import { DateTime } from "luxon";
import { requireUser } from "@/lib/auth";
import { all, one } from "@/lib/db";
import { formatUsd } from "@/lib/money";
import { bookingLabel, freeTimesDeadline, inOvertime, nextSessionReminder, pastGrace, pickDeadline, requestDeadline, settleBookings, type Booking } from "@/lib/bookings";
import { attendanceOf, meantToHappen, minutesFromStart, type Attendance, type SideAttendance } from "@/lib/room-attendance";
import { adminZone, formatInZone } from "@/lib/zones";
import { checklistsSince, sessionChecks, type CheckState } from "@/lib/admin-checklists";
import { AFTER_FORM_MISSING_SQL } from "@/lib/checklists";
import { MonthCalendar, PageIntro, Pills, SearchBox, Stats, TABLE_ROW, TableCard, dayKey } from "@/components/admin/Dash";
import { Countdown } from "@/components/Countdown";
import { CheckList } from "@/components/admin/CheckChip";
import { PageSkeleton, formatWhen } from "@/components/ui";
import { Envelope } from "@/components/icons";
import { JOIN_EARLY_MINUTES, lengthShort, lengthWords } from "@/lib/booking-rules";

export const metadata = { title: "Admin: Bookings" };

type Row = Pick<
  Booking,
  | "id" | "starts_at" | "ends_at" | "minutes" | "status" | "move_asked_at" | "free_times_at" | "proposed_at" | "requested_at" | "user_joined_at" | "expert_joined_at" | "moved_at"
  | "created_at" | "reminded_3d_at" | "reminded_1d_at" | "expert_seen_at" | "user_seen_at" | "learner_away_at" | "ended_at" | "ended_by"
> & {
  artist: string; learner: string; total_cents: number | null; refunded_cents: number | null; payment_id: string | null; payment_status: string | null; paid_at: string | null;
  /** Reminder emails about it (lib/reminders.ts): the email service took them, or they didn't go. */
  reminders_sent: number; reminders_unsent: number;
};

const FILTERS = {
  upcoming: { label: "Upcoming", sql: "b.status IN ('requested','confirmed') AND b.ends_at > ?1" },
  waiting: { label: "Waiting for the artist", sql: "b.status = 'requested' AND b.ends_at > ?1" },
  moving: { label: "Being moved", sql: "b.status = 'confirmed' AND b.move_asked_at IS NOT NULL AND b.ends_at > ?1" },
  // Went ahead: both there, or recorded for a learner who wasn't; one just over and not settled yet counts until it is.
  past: { label: "Held", sql: "(b.status IN ('completed','no_show_user') OR (b.status = 'confirmed' AND b.ends_at <= ?1))" },
  // Held, and the artist hasn't sent their after-session form: their pay waits for it (lib/checklists.ts).
  forms: { label: "After-session form missing", sql: `${AFTER_FORM_MISSING_SQL("b")}` },
  // Every filter is given ?1 (now); one that doesn't name it simply leaves it out (lib/sql-dialect.ts).
  cancelled: { label: "Didn’t go ahead", sql: "b.status IN ('cancelled_by_user','cancelled_by_user_late','cancelled_by_expert','cancelled_by_expert_late','withdrawn','not_confirmed','no_show_expert','no_show_both')" },
  all: { label: "All", sql: "b.status NOT IN ('pending_payment','expired')" },
} as const;
type Filter = keyof typeof FILTERS;

const BASE = `SELECT b.id, b.starts_at, b.ends_at, b.minutes, b.status, b.move_asked_at, b.free_times_at, b.proposed_at, b.requested_at, b.user_joined_at,
                     b.expert_joined_at, b.moved_at, b.created_at, b.reminded_3d_at, b.reminded_1d_at, b.expert_seen_at, b.user_seen_at, b.learner_away_at, b.ended_at, b.ended_by, a.name AS artist, le.name AS learner,
                     p.total_cents, p.refunded_cents, p.id AS payment_id, p.status AS payment_status, p.paid_at,
                     (SELECT COUNT(*) FROM reminders r JOIN email_log e ON e.reminder_id = r.id
                       WHERE r.kind = 'session' AND r.ref_id = b.id AND e.status = 'sent' AND COALESCE(e.provider, '') != 'log') AS reminders_sent,
                     (SELECT COUNT(*) FROM reminders r JOIN email_log e ON e.reminder_id = r.id
                       WHERE r.kind = 'session' AND r.ref_id = b.id AND NOT (e.status = 'sent' AND COALESCE(e.provider, '') != 'log')) AS reminders_unsent
                FROM bookings b JOIN users a ON a.id = b.expert_id JOIN users le ON le.id = b.user_id LEFT JOIN payments p ON p.id = b.payment_id`;

/** Newest booked first: when the learner asked for it, or when it was made (as each row says "booked"). */
const NEWEST_FIRST = "COALESCE(b.requested_at, b.created_at) DESC, b.starts_at DESC";

const SEARCH = "(instr(lower(a.name), lower(?2)) > 0 OR instr(lower(a.email), lower(?2)) > 0 OR instr(lower(le.name), lower(?2)) > 0 OR instr(lower(le.email), lower(?2)) > 0 OR b.id = ?2)";

/** What happens next with a session, and by when: what our team would look at first. */
function nextStep(b: Row, now: string, after: CheckState): { text: string; until?: string; label?: string; tone: "plain" | "warn" | "done" } {
  if (b.status === "requested") return { text: `${b.artist} confirms or declines`, until: requestDeadline(b) ?? undefined, label: "Time left for the artist to answer", tone: "warn" };
  if (b.status === "confirmed" && b.move_asked_at && !b.free_times_at)
    return { text: `${b.learner} sends the times they’re free`, until: freeTimesDeadline(b) ?? undefined, label: "Time left to send free times", tone: "warn" };
  if (b.status === "confirmed" && b.free_times_at) return { text: `${b.artist} picks one of ${b.learner}’s times`, until: pickDeadline(b) ?? undefined, label: "Time left to pick a time", tone: "warn" };
  if (b.status === "confirmed" && b.starts_at > now) return { text: "The session", until: b.starts_at, label: "Until it starts", tone: "plain" };
  if (b.status === "confirmed" && b.ended_at) return { text: `Being settled: ${b.ended_by === "artist" ? b.artist : b.learner} ended it by leaving`, tone: "plain" };
  if (b.status === "confirmed")
    return { text: b.ends_at > now ? "Happening now" : inOvertime(b) ? "Running over: the artist is finishing the look" : "Being settled", tone: "plain" };
  if ((b.status === "completed" || b.status === "no_show_user") && after.state === "waiting") return { text: `${b.artist} sends their after-session form: their pay waits for it`, tone: "warn" };
  if (b.status === "completed") return { text: "Nothing: it went ahead", tone: "done" };
  if (b.status === "no_show_expert") return { text: "Check the artist was charged and hidden", tone: "done" };
  // The learner wasn't there (the user, 2026-12-13): the artist recorded it for them, paid in full.
  if (b.status === "no_show_user") return { text: `Nothing: recorded for the learner, who ${b.learner_away_at ? "couldn’t make it" : "didn’t join"}`, tone: "done" };
  if (b.status === "no_show_both")
    return {
      text: b.expert_joined_at
        ? `Nothing: the learner ${b.learner_away_at ? "couldn’t make it" : "didn’t join"} and nothing was recorded, so they were refunded less their platform fee, the card processing fee and the taxes on them`
        : `Nothing: neither joined${b.learner_away_at ? " (the learner had asked for a recording)" : ""}, so the learner was refunded less their platform fee, the card processing fee and the taxes on them`,
      tone: "done",
    };
  return { text: "Nothing: it didn’t go ahead", tone: "done" };
}

/**
 * The reminder emails a session has had, to both, 3 days and 1 day before (the user, 2026-12-13: "keep log of how many
 * reminder emails were sent"), and the next one while it's on. Its case file lists each email.
 */
function Reminders({ b, tz, now }: { b: Row; tz: string; now: string }) {
  const next = nextSessionReminder(b, Date.parse(now));
  if (!b.reminders_sent && !b.reminders_unsent && !next) return null;
  const at = (iso: string) => formatInZone(iso, tz, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-tag text-ink-2">
      <Envelope className="size-4 shrink-0" />
      <span>
        Reminder emails: {b.reminders_sent ? `${b.reminders_sent} sent` : "none sent yet"}
        {b.reminders_unsent ? <span className="font-semibold text-danger">{`, ${b.reminders_unsent} didn’t go`}</span> : null}
        {next ? `. Next: ${next.days} day${next.days === 1 ? "" : "s"} before, ${Date.parse(next.at) <= Date.parse(now) ? "going out now" : at(next.at)}, to both` : ""}
      </span>
    </p>
  );
}

/**
 * The list's columns, once it has room beside the calendar (the user, 2026-12-13: like the Reports table): where it
 * stands, who it's between, when it is, what happens next, the checklists, and what was paid.
 */
const GRID = "@5xl:grid @5xl:grid-cols-[10.5rem_minmax(0,1fr)_10.5rem_minmax(0,1.25fr)_minmax(0,1fr)_7.5rem] @5xl:items-start @5xl:gap-x-5";

/**
 * Where a session stands, as a short chip in the words of the pills above the list, with the rest on the line under it
 * ("Cancelled late" over "By the learner, part refunded"): amber while it waits on someone, rose once it's booked, green
 * once it went ahead, grey when it didn't.
 */
function statusChip(b: Row, now: string): { text: string; sub?: string; tone: string } {
  const waiting = "bg-amber-soft text-amber";
  const booked = "bg-blush-200 text-rose-800";
  const held = "bg-sage-soft text-sage";
  const off = "bg-paper-2 text-ink-2";
  switch (b.status) {
    case "requested":
      return { text: "Waiting for the artist", tone: waiting };
    case "confirmed":
      if (b.move_asked_at && b.ends_at > now) return { text: "Being moved", sub: b.free_times_at ? "The artist picks a new time" : "The learner sends free times", tone: waiting };
      // The learner can't make it and asked for a recording within 24 hours (the owner, 2026-12-16 and 2026-12-19).
      return b.learner_away_at ? { text: "Confirmed", sub: "Learner can’t make it: to be recorded for them", tone: booked } : { text: "Confirmed", tone: booked };
    case "completed":
      return { text: "Completed", tone: held };
    case "no_show_user":
      return { text: b.learner_away_at ? "Learner couldn’t make it" : "Learner didn’t join", sub: "Recorded for them", tone: held };
    case "no_show_expert":
      return { text: "Artist didn’t join", sub: "Learner refunded", tone: off };
    case "no_show_both":
      return b.expert_joined_at
        ? { text: "Not recorded", sub: `Learner ${b.learner_away_at ? "couldn’t make it" : "didn’t join"}, part refunded`, tone: off }
        : { text: "Neither joined", sub: "Learner part refunded", tone: off };
    case "withdrawn":
      return { text: "Withdrawn", sub: "By the learner, not charged", tone: off };
    case "not_confirmed":
      return { text: "Not confirmed", sub: "Not charged", tone: off };
    case "cancelled_by_user":
      return { text: "Cancelled", sub: "By the learner, part refunded", tone: off };
    case "cancelled_by_user_late":
      return { text: "Cancelled late", sub: "By the learner, part refunded", tone: off };
    case "cancelled_by_expert":
      return { text: "Cancelled", sub: b.move_asked_at ? "The artist couldn’t make it and picked no new time; learner refunded" : "By the artist, learner refunded", tone: off };
    case "cancelled_by_expert_late":
      return { text: "Cancelled late", sub: "By the artist within 24 hours, learner refunded", tone: off };
    default:
      return { text: bookingLabel(b), tone: off };
  }
}

/**
 * Under when a session was meant to start, when each of them came into the room (the user, 2026-12-19: "the admin
 * dashboard should collect info on what time learner and artist join the live session and when the session was meant to
 * start"): from when the room opens, for a session that was meant to go ahead. The case file has the rest: rejoins, when
 * each was last in the room, and any try to come in once it was closed to them (lib/room-attendance.ts).
 */
function Joined({ b, a, tz, now }: { b: Row; a: Attendance | undefined; tz: string; now: string }) {
  if (!a || !meantToHappen(b) || b.move_asked_at) return null;
  if (Date.parse(now) < Date.parse(b.starts_at) - JOIN_EARLY_MINUTES * 60_000) return null;
  const clock = (iso: string) => formatInZone(iso, tz, { hour: "numeric", minute: "2-digit" });
  const lines: { text: string; bad: boolean }[] = [];
  const side = (who: string, s: SideAttendance) => {
    if (s.first) {
      const m = minutesFromStart(b, s.first);
      lines.push({ text: `${who} joined ${clock(s.first)}, ${m < 0 ? `${-m} min early` : m > 0 ? `${m} min late` : "on time"}`, bad: false });
    } else {
      lines.push(pastGrace(b) ? { text: `${who} didn’t join`, bad: true } : { text: `${who} not in yet`, bad: false });
    }
    const tried = s.refused[0];
    if (tried) lines.push({ text: `${who} tried to join ${clock(tried.at)}, ${minutesFromStart(b, tried.at)} min late`, bad: true });
  };
  side("Artist", a.artist);
  side("Learner", a.learner);
  return (
    <ul role="list" className="mt-1.5 flex flex-col gap-0.5 text-tag">
      {lines.map((l) => (
        <li key={l.text} className={l.bad ? "font-semibold text-rose-700" : "text-ink-2"}>
          {l.text}
        </li>
      ))}
    </ul>
  );
}

/** The line under what was paid, when nothing was refunded: what happened to the money. */
function paidWord(status: string | null) {
  if (status === "authorized") return "Reserved, not charged yet";
  if (status === "released") return "Not charged";
  if (status === "pending" || status === "failed" || status === "expired") return "Not paid";
  return "Nothing refunded";
}

async function BookingRow({ b, a, tz, now, since }: { b: Row; a?: Attendance; tz: string; now: string; since: string }) {
  const c = await sessionChecks(b, b.payment_id && b.payment_status ? { id: b.payment_id, status: b.payment_status, paid_at: b.paid_at } : null, since);
  const n = nextStep(b, now, c.after);
  const s = statusChip(b, now);
  return (
    <li className={`${TABLE_ROW} ${GRID}`}>
      <div className="flex flex-col items-start gap-1">
        <span className="sr-only">Status: </span>
        <span className={`max-w-full rounded-full px-2.5 py-0.5 text-tag font-semibold ${s.tone}`}>{s.text}</span>
        {s.sub && <span className="text-tag text-ink-2">{s.sub}</span>}
      </div>

      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="sr-only">Session: </span>
        <Link
          href={`/admin/cases/${b.id}`}
          className="font-semibold text-ink underline decoration-rose-700/30 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-rose-700"
        >
          {b.artist} with {b.learner}
        </Link>
        <span className="text-tag text-ink-2">
          Booked {formatInZone(b.requested_at ?? b.created_at, tz, { month: "short", day: "numeric" })}
          {b.moved_at ? ", moved once" : ""}
        </span>
      </div>

      <div className="flex flex-col gap-0.5">
        <span className="sr-only">When: </span>
        <span className="text-ink">{formatInZone(b.starts_at, tz, { weekday: "short", month: "short", day: "numeric" })}</span>
        <span className="text-tag text-ink-2 tabular-nums">
          {formatInZone(b.starts_at, tz, { hour: "numeric", minute: "2-digit", timeZoneName: "short" })}, {lengthShort(b.minutes)}
        </span>
        <Joined b={b} a={a} tz={tz} now={now} />
      </div>

      <div className="flex min-w-0 flex-col items-start gap-1">
        <p className={n.tone === "warn" ? "font-semibold text-rose-700" : n.tone === "done" ? "text-ink-2" : "text-ink"}>
          <span className="font-normal text-ink-2 @5xl:sr-only">Next: </span>
          {n.text}
        </p>
        {n.until && n.until > now && <Countdown until={n.until} label={n.label!} />}
        <Reminders b={b} tz={tz} now={now} />
      </div>

      <div className={`${c.items.length ? "flex" : "hidden @5xl:flex"} min-w-0 flex-col`}>
        <span className="sr-only">Checklists: </span>
        {c.items.length ? (
          <CheckList items={c.items} tz={tz} />
        ) : (
          <span className="text-ink-2">
            <span aria-hidden>–</span>
            <span className="sr-only">None due yet</span>
          </span>
        )}
      </div>

      <div className="flex flex-col gap-0.5 @5xl:items-end @5xl:text-right">
        <span className="sr-only">Paid: </span>
        {b.total_cents ? (
          <>
            <span className="font-semibold tabular-nums text-ink">{formatUsd(b.total_cents)}</span>
            <span className={`text-tag ${b.refunded_cents ? "font-semibold text-rose-700" : "text-ink-2"}`}>
              {b.refunded_cents ? `${formatUsd(b.refunded_cents)} refunded` : paidWord(b.payment_status)}
            </span>
          </>
        ) : (
          <span className="text-ink-2">No payment</span>
        )}
      </div>
    </li>
  );
}

async function AdminBookings({ searchParams }: { searchParams: PageProps<"/admin/bookings">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/bookings");
  await settleBookings();
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const show: Filter = Object.hasOwn(FILTERS, str("show")) ? (str("show") as Filter) : "upcoming";
  const q = str("q").trim().slice(0, 100);
  const now = new Date().toISOString();
  const since = await checklistsSince();
  const today = dayKey(now, tz);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(str("day")) ? str("day") : null;
  const month = /^\d{4}-\d{2}$/.test(str("month")) ? str("month") : (day ?? today).slice(0, 7);

  const href = (o: { show?: Filter; q?: string; day?: string | null; month?: string }) => {
    const u = new URLSearchParams();
    const s = o.show ?? show;
    if (s !== "upcoming") u.set("show", s);
    const qq = o.q ?? q;
    if (qq) u.set("q", qq);
    const d = o.day === undefined ? day : o.day;
    if (d) u.set("day", d);
    const m = o.month ?? month;
    if (m !== today.slice(0, 7)) u.set("month", m);
    const t = u.toString();
    return `/admin/bookings${t ? `?${t}` : ""}`;
  };

  // How many each pill holds, with the search applied.
  const counts = Object.fromEntries(
    await Promise.all(
      (Object.keys(FILTERS) as Filter[]).map(async (f) => [
        f,
        (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM bookings b JOIN users a ON a.id = b.expert_id JOIN users le ON le.id = b.user_id WHERE ${FILTERS[f].sql}${q ? ` AND ${SEARCH}` : ""}`, now, ...(q ? [q] : [])))!.n,
      ] as const),
    ),
  ) as Record<Filter, number>;

  // The list: a chosen day shows everything on it; otherwise the pill. Newest booked first (the user, 2026-12-13), by the
  // date each row says it was booked.
  const rows = day
    ? (await all<Row>(`${BASE} WHERE ${FILTERS.all.sql}${q ? ` AND ${SEARCH}` : ""} ORDER BY ${NEWEST_FIRST}`, now, ...(q ? [q] : []))).filter((b) => dayKey(b.starts_at, tz) === day)
    : await all<Row>(
        `${BASE} WHERE ${FILTERS[show].sql}${q ? ` AND ${SEARCH}` : ""} ORDER BY ${NEWEST_FIRST} LIMIT 150`,
        now,
        ...(q ? [q] : []),
      );

  // When each of them came into the room, for the rows shown (lib/room-attendance.ts).
  const attendance = await attendanceOf(rows);

  // A dot on each day of the month in view with a session that's on or was held.
  const [y, m] = month.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1) - 86_400_000).toISOString();
  const to = new Date(Date.UTC(y, m, 1) + 86_400_000).toISOString();
  const dots = new Map<string, number>();
  for (const r of await all<{ starts_at: string }>(
    "SELECT starts_at FROM bookings WHERE status IN ('requested','confirmed','completed','no_show_user','no_show_expert') AND starts_at >= ? AND starts_at < ?",
    from,
    to,
  )) {
    const k = dayKey(r.starts_at, tz);
    if (k.startsWith(month)) dots.set(k, (dots.get(k) ?? 0) + 1);
  }

  const next = await one<Row>(`${BASE} WHERE b.status = 'confirmed' AND b.starts_at > ? ORDER BY b.starts_at LIMIT 1`, now);
  // This month from its first midnight in your time zone, as the Overview and Cash flow count months.
  const monthStart = DateTime.fromISO(now).setZone(tz).startOf("month").toUTC().toISO()!;
  const stat = (await one<{ booked_n: number; booked_c: number; waiting: number; held: number; held_c: number; missed: number; off: number }>(
    `SELECT COUNT(CASE WHEN b.status = 'confirmed' AND b.ends_at > ?1 THEN 1 END) AS booked_n,
            COALESCE(SUM(CASE WHEN b.status = 'confirmed' AND b.ends_at > ?1 THEN p.total_cents END), 0) AS booked_c,
            COUNT(CASE WHEN b.status = 'requested' AND b.ends_at > ?1 THEN 1 END) AS waiting,
            COUNT(CASE WHEN b.status IN ('completed','no_show_user') AND b.starts_at >= ?2 THEN 1 END) AS held,
            COALESCE(SUM(CASE WHEN b.status IN ('completed','no_show_user') AND b.starts_at >= ?2 THEN p.total_cents - p.refunded_cents END), 0) AS held_c,
            COUNT(CASE WHEN b.status IN ('no_show_expert','no_show_both') AND b.starts_at >= ?3 THEN 1 END) AS missed,
            COUNT(CASE WHEN b.status IN ('cancelled_by_user','cancelled_by_user_late','cancelled_by_expert','cancelled_by_expert_late','not_confirmed') AND COALESCE(b.cancelled_at, b.starts_at) >= ?3 THEN 1 END) AS off
       FROM bookings b LEFT JOIN payments p ON p.id = b.payment_id`,
    now,
    monthStart,
    new Date(Date.parse(now) - 30 * 86_400_000).toISOString(),
  ))!;

  // Hidden artists are on People › Artists (the user, 2026-12-13), each with their file to show them again.

  const dayTitle = day ? formatInZone(`${day}T12:00:00Z`, "UTC", { weekday: "long", month: "long", day: "numeric" }) : null;

  return (
    <div className="container-page pt-10 pb-20">
      <PageIntro title="Bookings" aside={<SearchBox action="/admin/bookings" q={q} keep={show !== "upcoming" ? { show } : {}} placeholder="A name, an email or a reference" clearHref={href({ q: "" })} label="Find a session" />}>
        Every live session: what’s coming up, what’s waiting on someone, what happened, and whether the artist and the learner filled in their
        checklists. Open one for its case file.
      </PageIntro>

      <Stats
        label="Sessions at a glance"
        items={[
          { label: "Booked and coming up", value: String(stat.booked_n), note: `${formatUsd(stat.booked_c)} paid`, href: href({ show: "upcoming", day: null }) },
          { label: "Waiting for the artist", value: String(stat.waiting), note: stat.waiting ? "Card reserved, not charged yet" : "None waiting", tone: stat.waiting ? "warn" : "plain", href: href({ show: "waiting", day: null }) },
          { label: "Held this month", value: String(stat.held), note: `${formatUsd(stat.held_c)} paid` },
          { label: "Last 30 days", value: String(stat.missed + stat.off), note: `${stat.off} cancelled or not confirmed, ${stat.missed} missed`, href: href({ show: "cancelled", day: null }) },
        ]}
      />

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          {next && !day && !q && (
            <Link href={`/admin/cases/${next.id}`} className="block rounded-[24px] bg-ink p-6 text-white transition-colors hover:bg-cocoa">
              <p className="text-label font-semibold text-white/70">Next session</p>
              <p className="display mt-2 text-[26px] leading-tight">
                {next.artist} with {next.learner}
              </p>
              <p className="mt-1 text-white/80">
                {formatWhen(next.starts_at, tz)}, {lengthWords(next.minutes)}{next.total_cents ? `, ${formatUsd(next.total_cents)}` : ""}
              </p>
              <span className="mt-4 inline-block [&_.chip]:bg-white/15 [&_.chip]:text-white">
                <Countdown until={next.starts_at} label="Until it starts" />
              </span>
            </Link>
          )}

          <div className="mt-6 flex flex-col gap-3">
            {day ? (
              <p className="flex flex-wrap items-center gap-3 text-small">
                <span className="font-semibold text-ink">{dayTitle}</span>
                <Link href={href({ day: null })} className="link font-semibold">
                  Show every day
                </Link>
              </p>
            ) : (
              <Pills
                label="Show"
                items={(Object.keys(FILTERS) as Filter[]).map((f) => ({ label: FILTERS[f].label, count: counts[f], href: href({ show: f, day: null }), current: f === show }))}
              />
            )}
          </div>

          {rows.length === 0 ? (
            <p className="mt-6 border-y border-line py-5 text-small text-ink-2">
              {q ? `No sessions match “${q}” here.` : day ? "No sessions that day." : "No sessions here."}
            </p>
          ) : (
            <div className="mt-4">
              <TableCard
                grid={GRID}
                label="Sessions"
                columns={[{ name: "Status" }, { name: "Session" }, { name: "When" }, { name: "Next step" }, { name: "Checklists" }, { name: "Paid", end: true }]}
                footer={
                  day
                    ? `${rows.length === 1 ? "1 session" : `${rows.length} sessions`} that day. Open one for its case file.`
                    : rows.length >= 150
                      ? "The 150 newest booked. Search to find an older one."
                      : `${rows.length === 1 ? "1 session" : `${rows.length} sessions`}, newest booked first. Open one for its case file.`
                }
              >
                {rows.map((b) => (
                  <BookingRow key={b.id} b={b} a={attendance.get(b.id)} tz={tz} now={now} since={since} />
                ))}
              </TableCard>
            </div>
          )}
        </div>

        <aside aria-label="Calendar" className="flex flex-col gap-3">
          <MonthCalendar month={month} today={today} selected={day} dots={dots} href={(d) => href({ day: d === day ? null : d, month: d.slice(0, 7) })} monthHref={(mm) => href({ month: mm, day: null })} />
          <p className="px-1 text-label text-ink-2">A dot marks a day with a session requested, booked or held. Pick a day to see all of it.</p>
        </aside>
      </div>

    </div>
  );
}

export default function AdminBookingsPage({ searchParams }: PageProps<"/admin/bookings">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminBookings searchParams={searchParams} />
    </Suspense>
  );
}
