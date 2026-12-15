"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useActionForm } from "./useActionForm";
import { saveHours, type FormState } from "@/app/actions/studio";
import { MIN_NOTICE_HOURS, lengthWords } from "@/lib/booking-rules";
import {
  HOUR_STEP,
  addDays,
  calendarMonths,
  clockLabel,
  clockValue,
  longDate,
  mergeBlocks,
  monthName,
  monthStart,
  sessionsIn,
  shortDate,
  weekdayIndex,
} from "@/lib/hours";

type Hours = { id: string; date: string; start_min: number; end_min: number };
type Booked = { date: string; start_min: number; end_min: number; name: string };
/** One time on a date while it's being set. `key` keeps the row steady while its times change. */
type Row = { key: number; start: number; end: number };

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const STARTS = Array.from({ length: 1440 / HOUR_STEP }, (_, i) => i * HOUR_STEP);
const ENDS = STARTS.map((m) => m + HOUR_STEP);

let lastKey = 0;
const newRow = (start: number, end: number): Row => ({ key: ++lastKey, start, end });

/** The times a date starts with when it's chosen: its saved hours, or 9 to 5 when it has none yet. */
const startingRows = (saved: Hours[] | undefined): Row[] =>
  saved?.length ? saved.map((b) => newRow(b.start_min, b.end_min)) : [newRow(9 * 60, 17 * 60)];

/** Whether the times on screen for a date are the ones saved for it. */
const sameAsSaved = (rows: Row[], saved: Hours[] | undefined) =>
  [...rows].sort((a, b) => a.start - b.start).map((r) => `${r.start}-${r.end}`).join() ===
  (saved ?? []).map((h) => `${h.start_min}-${h.end_min}`).join();

/**
 * The artist's calendar for live sessions: a month at a time, date by date (nothing repeats). Tap the dates you're free
 * and each one gets its own times to set (the user, 2026-12-11: "they should be able to select different time slots
 * for different days"), with "Copy to all" for dates that share hours. Free dates are tinted, booked sessions marked.
 * Tapping a weekday name chooses every open one in the month. Arrow keys move between dates. Only the dates learners
 * can book are open (hoursWindow), and a line under the calendar always says which.
 */
export function AvailabilityCalendar({
  today,
  firstDate,
  firstFrom,
  lastDate,
  hours,
  booked,
  sessionMinutes,
  timezone,
  zoneSet,
}: {
  /** Today where the artist is, YYYY-MM-DD. */
  today: string;
  /** The dates they can set hours on (hoursWindow), and the clock time on the first that learners can book from. */
  firstDate: string;
  firstFrom: number;
  lastDate: string;
  hours: Hours[];
  booked: Booked[];
  sessionMinutes: number;
  /** The time zone their hours are kept in, and whether they've confirmed it: they can't save hours until they have. */
  timezone: string;
  zoneSet: boolean;
}) {
  const [month, setMonth] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  // The times being set on each chosen date, until they're saved.
  const [draft, setDraft] = useState<Record<string, Row[]>>({});
  // What the last save did, shown once the dates are let go.
  const [notice, setNotice] = useState<string | null>(null);
  const [focusDate, setFocusDate] = useState(firstDate);
  // The one chosen date whose times are open to change; the others show as a line each (the user, 2026-12-11: the
  // right side shouldn't be "too long" or "endlessly scrollable").
  const [openDate, setOpenDate] = useState<string | null>(null);
  const moved = useRef(false);
  const grid = useRef<HTMLDivElement>(null);

  const byDate = useMemo(() => group(hours), [hours]);
  const bookedByDate = useMemo(() => group(booked), [booked]);

  // The months from the one the first open date is in.
  const first = monthStart(firstDate, month);
  const next = monthStart(firstDate, month + 1);
  const days: string[] = [];
  for (let d = first; d < next; d = addDays(d, 1)) days.push(d);
  const open = (d: string) => d >= firstDate && d <= lastDate;

  // Arrow keys move focus between dates (one tab stop for the whole month), turning the page at its edges.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLButtonElement>(`[data-date="${focusDate}"]`)?.focus();
  }, [focusDate, month]);

  const focusable = days.includes(focusDate) && open(focusDate) ? focusDate : (days.find(open) ?? days[0]);

  function onKeyDown(e: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    const from = (e.target as HTMLElement).dataset.date ?? focusable;
    const to = addDays(from, step);
    if (!open(to)) return;
    moved.current = true;
    if (to < first) setMonth((m) => m - 1);
    else if (to >= next) setMonth((m) => m + 1);
    setFocusDate(to);
  }

  /**
   * Chooses or lets go of dates. A chosen date comes with its saved hours, or 9 to 5 when it has none yet, and opens,
   * ready to change (the earliest, when a weekday chooses several).
   */
  function choose(dates: string[], on: boolean) {
    setNotice(null);
    if (on) setOpenDate([...dates].sort().find((d) => !selected.includes(d)) ?? openDate);
    else if (openDate && dates.includes(openDate)) setOpenDate(null);
    setSelected((s) => (on ? [...new Set([...s, ...dates])].sort() : s.filter((d) => !dates.includes(d))));
    setDraft((prev) => {
      const out = { ...prev };
      for (const d of dates) {
        if (!on) delete out[d];
        else out[d] ??= startingRows(byDate.get(d));
      }
      return out;
    });
  }

  /** Every date of one weekday left in the month: all chosen already, so let them go; otherwise choose them all. */
  function toggleWeekday(index: number) {
    const dates = days.filter((d) => open(d) && weekdayIndex(d) === index);
    if (!dates.length) return;
    choose(dates, !dates.every((d) => selected.includes(d)));
  }

  // Saving lets the dates go and says what was saved; the calendar's tints update with it.
  const save = useCallback(async (prev: FormState, fd: FormData) => {
    const result = await saveHours(prev, fd);
    if (result?.ok) {
      setSelected([]);
      setDraft({});
      setOpenDate(null);
      setNotice(result.ok);
    }
    return result;
  }, []);

  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] xl:gap-10">
      <div>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 className="text-title font-semibold text-ink" aria-live="polite">
            {monthName(first)}
          </h3>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm size-11 p-0"
              onClick={() => setMonth((m) => m - 1)}
              disabled={month === 0}
              aria-label="Previous month"
            >
              <Chevron dir="left" />
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm size-11 p-0"
              onClick={() => setMonth((m) => m + 1)}
              disabled={month >= calendarMonths(firstDate, lastDate) - 1}
              aria-label="Next month"
            >
              <Chevron dir="right" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {WEEKDAYS.map((w, i) => (
            <button
              key={w}
              type="button"
              onClick={() => toggleWeekday(i)}
              className="min-h-11 rounded-[10px] text-tag font-semibold text-ink-2 hover:bg-blush-100 hover:text-ink"
              aria-label={`Choose every ${w} in ${monthName(first)}`}
            >
              {w.slice(0, 3)}
            </button>
          ))}
        </div>

        <div ref={grid} role="group" aria-label={monthName(first)} onKeyDown={onKeyDown} className="mt-1 grid grid-cols-7 gap-1 sm:gap-1.5">
          {Array.from({ length: weekdayIndex(first) }, (_, i) => (
            <span key={`pad-${i}`} aria-hidden />
          ))}
          {days.map((d) => {
            const free = byDate.get(d) ?? [];
            const taken = bookedByDate.get(d) ?? [];
            const isOpen = open(d);
            const isSelected = selected.includes(d);
            const label = [
              longDate(d),
              d === today ? "today" : null,
              free.length ? `free ${free.map((b) => `${clockLabel(b.start_min)} to ${clockLabel(b.end_min)}`).join(" and ")}` : null,
              taken.length ? `${taken.length} booked session${taken.length === 1 ? "" : "s"}` : null,
            ]
              .filter(Boolean)
              .join(", ");
            return (
              <button
                key={d}
                type="button"
                data-date={d}
                disabled={!isOpen}
                tabIndex={d === focusable ? 0 : -1}
                onFocus={() => setFocusDate(d)}
                onClick={() => {
                  setFocusDate(d);
                  choose([d], !isSelected);
                }}
                aria-pressed={isOpen ? isSelected : undefined}
                aria-current={d === today ? "date" : undefined}
                aria-label={label}
                className={`relative flex h-12 flex-col items-center justify-center rounded-[10px] text-small tabular-nums transition-colors sm:h-14 ${
                  !isOpen
                    ? "text-ink-3"
                    : isSelected
                      ? `bg-rose-700 font-semibold text-white ${d === openDate ? "ring-2 ring-rose-700 ring-offset-2 ring-offset-cream" : ""}`
                      : free.length
                        ? "bg-blush-200 font-semibold text-rose-800 hover:bg-blush-300"
                        : "border border-line bg-card text-ink hover:border-rose-700"
                }`}
              >
                <span className={d === today ? "underline decoration-2 underline-offset-4" : undefined}>{Number(d.slice(8))}</span>
                {taken.length > 0 && <span aria-hidden className="absolute bottom-1.5 size-1.5 rounded-full bg-current" />}
              </button>
            );
          })}
        </div>

        {/* The key: just the dot, on a small copy of a date in the calendar (the user, 2026-12-11: "i just want 2
            indicators - no dot (not booked); dot (booked)"). */}
        <ul role="list" aria-label="Key" className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-label text-ink-2">
          <li className="inline-flex items-center gap-2">
            <KeyDate />
            Not booked
          </li>
          <li className="inline-flex items-center gap-2">
            <KeyDate booked />
            Booked
          </li>
        </ul>
        {/* Always in view, so artists know which dates they can set (the user, 2026-12-11: "the artists should know they
            can only set their availability for the next 4 weeks at every time"; 14 days since 2026-12-12). */}
        <p className="mt-4 rounded-[14px] bg-blush-100 px-4 py-3 text-small text-ink">
          You can set hours from <span className="font-semibold">{shortDate(firstDate)}</span> to{" "}
          <span className="font-semibold">{shortDate(lastDate)}</span>, the dates learners can book. A new date opens every day.
        </p>
      </div>

      <HoursPanel
        selected={selected}
        draft={draft}
        setDraft={setDraft}
        byDate={byDate}
        bookedByDate={bookedByDate}
        sessionMinutes={sessionMinutes}
        firstDate={firstDate}
        firstFrom={firstFrom}
        notice={notice}
        openDate={openDate}
        onOpen={setOpenDate}
        onUnselect={() => choose(selected, false)}
        save={save}
        timezone={timezone}
        zoneSet={zoneSet}
      />
    </div>
  );
}

/**
 * Beside the calendar on wide screens, under it on narrower ones: each chosen date with its own times, then one Save.
 * A card from 1280px; on phones it drops the card's padding so two time pickers and a remove button fit on a line.
 */
function HoursPanel({
  selected,
  draft,
  setDraft,
  byDate,
  bookedByDate,
  sessionMinutes,
  firstDate,
  firstFrom,
  notice,
  openDate,
  onOpen,
  onUnselect,
  save,
  timezone,
  zoneSet,
}: {
  selected: string[];
  draft: Record<string, Row[]>;
  setDraft: (update: (prev: Record<string, Row[]>) => Record<string, Row[]>) => void;
  byDate: Map<string, Hours[]>;
  bookedByDate: Map<string, Booked[]>;
  sessionMinutes: number;
  firstDate: string;
  firstFrom: number;
  notice: string | null;
  openDate: string | null;
  onOpen: (date: string | null) => void;
  onUnselect: () => void;
  save: (prev: FormState, fd: FormData) => Promise<FormState>;
  timezone: string;
  zoneSet: boolean;
}) {
  const [state, onSubmit, saving] = useActionForm<FormState, FormData>(save, undefined);
  // An error belongs to the dates it was about: choose others and it goes.
  const [sentFor, setSentFor] = useState<string | null>(null);
  // A new time's "From" picker takes the focus, ready to set.
  const focusRow = useRef<number | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Opening or closing a date from the panel keeps the focus on that date's line.
  const focusHead = useRef<string | null>(null);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (focusRow.current != null) {
      panel.current?.querySelector<HTMLSelectElement>(`[data-row="${focusRow.current}"] select`)?.focus();
      focusRow.current = null;
    }
    if (focusHead.current != null) {
      panel.current?.querySelector<HTMLButtonElement>(`[data-head="${focusHead.current}"]`)?.focus();
      focusHead.current = null;
    }
  });

  // On wide screens the list scrolls inside the panel: the open date is scrolled into its view.
  useEffect(() => {
    const box = list.current;
    const el = openDate ? box?.querySelector<HTMLElement>(`[data-day="${openDate}"]`) : null;
    if (!box || !el || box.scrollHeight <= box.clientHeight) return;
    const outer = box.getBoundingClientRect();
    const inner = el.getBoundingClientRect();
    if (inner.top < outer.top) box.scrollTop += inner.top - outer.top - 8;
    else if (inner.bottom > outer.bottom) box.scrollTop += Math.min(inner.bottom - outer.bottom + 8, inner.top - outer.top - 8);
  }, [openDate]);

  const openFromPanel = (date: string | null, focus: string) => {
    focusHead.current = focus;
    onOpen(date);
  };

  // From 1280px a card beside the calendar that stays in view, never taller than the window: the dates scroll inside
  // it and Save stays at its foot. Below that, under the calendar, as long as its dates.
  const box =
    "self-start border-t border-line pt-6 xl:sticky xl:top-[104px] xl:flex xl:max-h-[calc(100svh-128px)] xl:flex-col xl:rounded-[24px] xl:border xl:bg-card xl:p-6";

  if (!selected.length) {
    return (
      <div className={box}>
        <h3 className="text-title font-semibold text-ink">Choose dates</h3>
        <p className="mt-2 text-small text-ink-2">
          Tap the dates you&apos;re free, then set the hours for each one. Tap a weekday to choose all its open dates this month.
        </p>
        {!zoneSet && <ZoneNotice className="mt-4" />}
        {notice && (
          <p className="notice notice-success mt-4" role="status">
            {notice}
          </p>
        )}
      </div>
    );
  }

  // What an error was about: these dates, in this time zone. Confirming or changing the time zone clears one too.
  const chosen = `${selected.join(",")}|${zoneSet ? timezone : ""}`;
  const dirty = selected.some((d) => !sameAsSaved(draft[d] ?? [], byDate.get(d)));
  const error = state?.error && sentFor === chosen ? state.error : null;

  function copyToAll(from: string) {
    const rows = draft[from] ?? [];
    setDraft((prev) => {
      const out = { ...prev };
      for (const d of selected) if (d !== from) out[d] = rows.map((r) => newRow(r.start, r.end));
      return out;
    });
    const others = selected.length - 1;
    setCopied(`Copied ${shortDate(from)}’s hours to the other ${others} date${others === 1 ? "" : "s"}.`);
  }

  return (
    <div ref={panel} className={box}>
      <div className="flex-none">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-title font-semibold text-ink">Your hours</h3>
          <button type="button" onClick={onUnselect} className="btn btn-ghost btn-sm -mr-3 whitespace-nowrap">
            {selected.length > 1 ? "Unselect all" : "Unselect"}
          </button>
        </div>
        {selected.length > 1 && (
          <p className="text-small text-ink-2">
            {selected.length} dates. Tap one to change its hours.
          </p>
        )}
      </div>
      <p className="sr-only" role="status">
        {copied}
      </p>

      <div ref={list} className="mt-3 xl:-mx-6 xl:min-h-0 xl:flex-1 xl:overflow-y-auto xl:px-6 xl:pb-2 xl:scroll-shadows">
        {selected.map((d) =>
          d === openDate || selected.length === 1 ? (
            <DayHours
              key={d}
              date={d}
              rows={draft[d] ?? []}
              booked={bookedByDate.get(d) ?? []}
              others={selected.length - 1}
              sessionMinutes={sessionMinutes}
              bookableFrom={d === firstDate ? firstFrom : 0}
              onClose={selected.length > 1 ? () => openFromPanel(null, d) : undefined}
              onChange={(rows) => setDraft((prev) => ({ ...prev, [d]: rows }))}
              onAdd={(row) => (focusRow.current = row.key)}
              onCopy={() => copyToAll(d)}
            />
          ) : (
            <DaySummary
              key={d}
              date={d}
              rows={draft[d] ?? []}
              saved={byDate.get(d)}
              booked={bookedByDate.get(d)?.length ?? 0}
              sessionMinutes={sessionMinutes}
              onOpen={() => openFromPanel(d, d)}
            />
          ),
        )}
      </div>

      <form
        onSubmit={(e) => {
          setSentFor(chosen);
          setCopied("");
          onSubmit(e);
        }}
        className="flex flex-none flex-col gap-3 border-t border-line pt-5"
      >
        {selected.map((d) => (
          <input key={d} type="hidden" name="date" value={d} />
        ))}
        {selected.flatMap((d) =>
          (draft[d] ?? []).map((r) => <input key={`${d}-${r.key}`} type="hidden" name="slot" value={`${d}|${clockValue(r.start)}|${clockValue(r.end)}`} />),
        )}
        {/* The time zone they saw: saving checks it's still theirs (saveHours). */}
        <input type="hidden" name="timezone" value={timezone} />
        {/* The zone is named above the calendar (ZoneFirst), confirmed before it opens. */}
        {zoneSet ? null : <ZoneNotice />}
        <p className="flex items-center gap-2 text-label text-ink-2">
          {dirty ? (
            <>
              <span aria-hidden className="size-2 rounded-full bg-rose-700" />
              Not saved yet
            </>
          ) : (
            <>
              <CheckMark />
              Saved
            </>
          )}
        </p>
        <button className="btn btn-primary w-full" disabled={saving || !dirty || !zoneSet}>
          {saving ? "Saving…" : "Save hours"}
        </button>
        {error && (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}

/** Hours can't be saved until the artist has confirmed their time zone, above the calendar (the user, 2026-12-12). */
function ZoneNotice({ className = "" }: { className?: string }) {
  return (
    <p className={`notice notice-warn ${className}`} role="status">
      Confirm your time zone before you save, so learners see your hours at the right times.{" "}
      <a href="#timezone" className="link font-semibold">
        Confirm it
      </a>
    </p>
  );
}

/** One chosen date: its times, each a From and a To with a remove button, then "Add a time" and any booked sessions. */
function DayHours({
  date,
  rows,
  booked,
  others,
  sessionMinutes,
  bookableFrom,
  onClose,
  onChange,
  onAdd,
  onCopy,
}: {
  date: string;
  rows: Row[];
  booked: Booked[];
  /** How many other dates are chosen: "Copy to all" shows when there are any. */
  others: number;
  sessionMinutes: number;
  /** On the calendar's first date, the clock time learners can book from (MIN_NOTICE_HOURS from now); 0 on the rest. */
  bookableFrom: number;
  /** Closes it back to a line; left out when it's the only date chosen. */
  onClose?: () => void;
  onChange: (rows: Row[]) => void;
  onAdd: (row: Row) => void;
  onCopy: () => void;
}) {
  const id = `hours-${date}`;
  const day = shortDate(date);

  /** A start at or after the end moves the end along, so a time never runs backwards. */
  const change = (key: number, part: Partial<Row>) =>
    onChange(
      rows.map((r) => {
        if (r.key !== key) return r;
        const out = { ...r, ...part };
        if (out.end <= out.start) out.end = Math.min(out.start + 60, 1440);
        return out;
      }),
    );

  /** A new time starts an hour after the latest one ends (9 to 5 on an empty date) and lasts two hours. */
  function add() {
    const latest = rows.length ? Math.max(...rows.map((r) => r.end)) : null;
    const start = latest == null ? 9 * 60 : Math.min(latest + 60, 1440 - 60);
    const row = latest == null ? newRow(start, 17 * 60) : newRow(start, Math.min(start + 120, 1440));
    onChange([...rows, row]);
    onAdd(row);
  }

  const room = mergeBlocks(rows.map((r) => ({ start_min: r.start, end_min: r.end }))).reduce(
    (n, b) => n + sessionsIn(b, sessionMinutes, bookableFrom),
    0,
  );
  // A round time to name: everything before it is too soon to book.
  const tooSoonBefore = Math.floor(bookableFrom / HOUR_STEP) * HOUR_STEP;

  return (
    <section
      data-day={date}
      aria-labelledby={id}
      className={onClose ? "my-2 rounded-[18px] border border-line-strong bg-card px-4 pt-1 pb-4" : "pt-1 pb-4"}
    >
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h4 id={id} className="font-semibold text-ink">
          {onClose ? (
            <button
              type="button"
              data-head={date}
              aria-expanded
              onClick={onClose}
              className="-ml-2 flex min-h-11 items-center gap-1.5 rounded-[12px] px-2 hover:bg-blush-100"
            >
              {day}
              <Chevron dir="up" />
              <span className="sr-only">, close</span>
            </button>
          ) : (
            day
          )}
        </h4>
        {others > 0 && rows.length > 0 && (
          <button type="button" onClick={onCopy} className="btn btn-ghost btn-sm -mr-3 text-rose-700">
            Copy to all<span className="sr-only"> dates: {day}&apos;s hours</span>
          </button>
        )}
      </div>
      {tooSoonBefore > 0 && (
        <p className="mb-1 text-label text-ink-2">
          Learners book at least {MIN_NOTICE_HOURS} hours ahead, so they can’t book times before {clockLabel(tooSoonBefore)} on this
          date.
        </p>
      )}

      {rows.length ? (
        <ul role="list" className="mt-2 flex flex-col gap-3">
          {rows.map((r, i) => {
            const which = rows.length > 1 ? `${day}, time ${i + 1}` : day;
            return (
              <li key={r.key} data-row={r.key}>
                <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-2">
                  <select
                    aria-label={`From, ${which}`}
                    className="input input-time tabular-nums"
                    value={clockValue(r.start)}
                    onChange={(e) => change(r.key, { start: toMin(e.target.value) })}
                  >
                    {STARTS.map((m) => (
                      <option key={m} value={clockValue(m)}>
                        {clockLabel(m)}
                      </option>
                    ))}
                  </select>
                  <span aria-hidden className="text-small text-ink-2">
                    to
                  </span>
                  <select
                    aria-label={`To, ${which}`}
                    className="input input-time tabular-nums"
                    value={clockValue(r.end)}
                    onChange={(e) => change(r.key, { end: toMin(e.target.value) })}
                  >
                    {ENDS.map((m) => (
                      <option key={m} value={clockValue(m)} disabled={m <= r.start}>
                        {clockLabel(m)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
                    className="btn btn-ghost size-11 shrink-0 p-0 text-ink-2 hover:text-danger"
                    aria-label={`Remove ${clockLabel(r.start)} to ${clockLabel(r.end)}, ${day}`}
                  >
                    <TrashCan />
                  </button>
                </div>
                {sessionsIn({ start_min: r.start, end_min: r.end }, sessionMinutes) === 0 && (
                  <p className="mt-1.5 text-label text-danger">Too short for a session ({lengthWords(sessionMinutes)}).</p>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-1 text-small text-ink-2">No hours on this date.</p>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <button type="button" onClick={add} className="btn btn-ghost btn-sm -ml-3 text-rose-700">
          <PlusMark />
          Add a time<span className="sr-only">, {day}</span>
        </button>
        {room > 0 && (
          <span className="text-label text-ink-2">
            Room for {room} session{room === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {booked.length > 0 && (
        <div className="mt-3 rounded-[14px] bg-blush-100 px-4 py-3">
          <ul role="list" className="flex flex-col gap-1 text-small text-ink">
            {booked.map((t) => (
              <li key={t.start_min}>
                Booked {clockLabel(t.start_min)} to {clockLabel(t.end_min)}, {t.name}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-label text-ink-2">Booked sessions stay booked, whatever you change here.</p>
        </div>
      )}
    </section>
  );
}

/**
 * A chosen date that isn't open: its day and times on one line, marked when they've changed and not been saved. Tapping
 * it opens it.
 */
function DaySummary({
  date,
  rows,
  saved,
  booked,
  sessionMinutes,
  onOpen,
}: {
  date: string;
  rows: Row[];
  saved: Hours[] | undefined;
  /** How many sessions are booked on it. */
  booked: number;
  sessionMinutes: number;
  onOpen: () => void;
}) {
  const day = shortDate(date);
  const sorted = [...rows].sort((a, b) => a.start - b.start);
  const tooShort = sorted.some((r) => sessionsIn({ start_min: r.start, end_min: r.end }, sessionMinutes) === 0);
  const changed = !sameAsSaved(rows, saved);
  return (
    <h4 data-day={date} className="border-t border-line first:border-t-0">
      <button
        type="button"
        data-head={date}
        aria-expanded={false}
        onClick={onOpen}
        className="group -mx-2 flex min-h-14 w-[calc(100%+1rem)] items-center gap-3 rounded-[12px] px-2 py-2.5 text-left hover:bg-blush-100"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2 font-semibold text-ink">
          {day}
          {changed && (
            <>
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-rose-700" />
              <span className="sr-only">, not saved yet,</span>
            </>
          )}
        </span>
        <span className={`text-right text-small tabular-nums ${tooShort ? "text-danger" : "text-ink-2"}`}>
          {sorted.length
            ? sorted.map((r) => (
                <span key={r.key} className="block">
                  {clockLabel(r.start)} to {clockLabel(r.end)}
                </span>
              ))
            : "No hours"}
          {tooShort && <span className="block">Too short for a session</span>}
          {booked > 0 && <span className="block text-ink-2">{booked} booked</span>}
        </span>
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full text-ink-2 group-hover:text-ink">
          <Chevron dir="down" />
        </span>
      </button>
    </h4>
  );
}

/** A date in the calendar's key: a small copy of one with hours in the calendar, with the booked dot or without. */
function KeyDate({ booked }: { booked?: boolean }) {
  return (
    <span aria-hidden className="relative flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-blush-200 text-[13px] font-semibold tabular-nums text-rose-800">
      9{booked && <span className="absolute bottom-[3px] size-1 rounded-full bg-current" />}
    </span>
  );
}

const CHEVRONS = { left: "M12.5 4.5 7 10l5.5 5.5", right: "M7.5 4.5 13 10l-5.5 5.5", up: "M4.5 12.5 10 7l5.5 5.5", down: "M4.5 7.5 10 13l5.5-5.5" };

function Chevron({ dir }: { dir: keyof typeof CHEVRONS }) {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={CHEVRONS[dir]} />
    </svg>
  );
}

function TrashCan() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5.5 5.5l.8 10.6a1 1 0 0 0 1 .9h5.4a1 1 0 0 0 1-.9l.8-10.6M8.5 9v5M11.5 9v5" />
    </svg>
  );
}

function PlusMark() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M10 4v12M4 10h12" />
    </svg>
  );
}

function CheckMark() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="size-4 text-rose-700" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4.5 10.5 3.5 3.5 7.5-8" />
    </svg>
  );
}

function group<T extends { date: string }>(rows: T[]) {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(r.date, [...(m.get(r.date) ?? []), r]);
  return m;
}

const toMin = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
