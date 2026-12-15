// The hours an artist is free for live sessions, set date by date in the studio calendar. Shared by the calendar (in the
// browser) and the studio actions, so it imports nothing but the booking numbers. Dates are "YYYY-MM-DD" and times are
// minutes after midnight, both in the artist's own time zone.

import { BOOKING_WINDOW_DAYS, GAP_MINUTES, MIN_NOTICE_HOURS } from "./booking-rules";

export type Block = { start_min: number; end_min: number };

/** Hours are set in half-hour steps. */
export const HOUR_STEP = 30;

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (d: Date) => d.toISOString().slice(0, 10);

export const addDays = (iso: string, days: number) => {
  const d = toDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toIso(d);
};

/** The first day of the month `months` after the one `iso` is in. */
export const monthStart = (iso: string, months = 0) => {
  const d = toDate(iso);
  return toIso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1)));
};

/** The date and the clock time (minutes after midnight) an instant falls on in a time zone. */
function wallClock(ms: number, timeZone: string) {
  const part = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(ms)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${part.year}-${part.month}-${part.day}`, minutes: (Number(part.hour) % 24) * 60 + Number(part.minute) };
}

/**
 * The dates an artist can set hours on, in their own time zone: the ones learners can book, so every hour set can be
 * booked. From the date MIN_NOTICE_HOURS from now falls on (the user, 2026-12-11: "the artists first availability should
 * also be at least 48h after the current date") to the last date of the booking window, BOOKING_WINDOW_DAYS counting
 * today ("should book up to 4 weeks ahead", then 14 days from 2026-12-12), so a new date opens every day. `firstFrom`: the clock time on the first
 * date that's MIN_NOTICE_HOURS from now; learners can't book that date's earlier times.
 */
export function hoursWindow(timeZone: string, now = Date.now()) {
  const today = wallClock(now, timeZone).date;
  const soonest = wallClock(now + MIN_NOTICE_HOURS * 3_600_000, timeZone);
  return { today, first: soonest.date, firstFrom: soonest.minutes, last: addDays(today, BOOKING_WINDOW_DAYS - 1) };
}

/** How many months the calendar pages through: from the one its first date is in to the one its last date is in. */
export const calendarMonths = (first: string, last: string) => {
  let months = 1;
  while (monthStart(first, months) <= last) months++;
  return months;
};

/** 0 for Monday … 6 for Sunday. */
export const weekdayIndex = (iso: string) => (toDate(iso).getUTCDay() + 6) % 7;

export const isRealDate = (iso: string) => ISO_DATE.test(iso) && toIso(toDate(iso)) === iso;

/** "Wednesday, December 9" */
export const longDate = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(toDate(iso));

/** "Wed, Dec 9" */
export const shortDate = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(toDate(iso));

/** "December 2026" */
export const monthName = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(toDate(iso));

/** Minutes after midnight as a clock time: 570 is "9:30 AM", and 1440, the end of the day, is "Midnight". */
export const clockLabel = (minutes: number) =>
  minutes >= 1440
    ? "Midnight"
    : new Date(Date.UTC(2000, 0, 1, 0, minutes)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

/** "09:30" for 570, the value the time pickers send. */
/** A time zone as people read it: "America / New York". */
/** A zone named the way people say it: "EST (Eastern): UTC−5" (lib/zones.ts). */
export { zoneLabel } from "./zones";

export const clockValue = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** "09:30" back to 570; NaN for anything else. "24:00" is the end of the day. */
export const toMinutes = (hhmm: string) => {
  const m = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!m) return NaN;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && minutes <= 1440 ? minutes : NaN;
};

/** Blocks that overlap or touch become one, so a date never lists 9 to 12 and 11 to 2 separately. */
export function mergeBlocks(blocks: Block[]): Block[] {
  const sorted = [...blocks].sort((a, b) => a.start_min - b.start_min);
  const out: Block[] = [];
  for (const b of sorted) {
    const last = out.at(-1);
    if (last && b.start_min <= last.end_min) last.end_min = Math.max(last.end_min, b.end_min);
    else out.push({ start_min: b.start_min, end_min: b.end_min });
  }
  return out;
}

/**
 * How many sessions of `length` minutes fit in a block, one after another from its start with GAP_MINUTES between them
 * (how the booking page offers them). `from`: count only the ones starting then or later, the ones learners can still
 * book on the calendar's first date.
 */
export const sessionsIn = (b: Block, length: number, from = 0) => {
  const step = length + GAP_MINUTES;
  const fits = Math.floor((b.end_min - b.start_min + GAP_MINUTES) / step);
  const tooSoon = Math.max(0, Math.ceil((from - b.start_min) / step));
  return Math.max(0, fits - tooSoon);
};
