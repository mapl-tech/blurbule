import "server-only";
import { DateTime } from "luxon";
import { all, run, newId } from "./db";
import { MIN_NOTICE_HOURS } from "./booking-rules";
import { HOUR_STEP, mergeBlocks, type Block } from "./hours";

// An artist's free hours keep the time zone they were set in (2026-12-15). Someone who learns and teaches has one time
// zone on their account, and confirming a new one as a learner must never move the hours they already offer: each block
// is read in its own zone (bookings.openSlots). The Availability page shows them all in the zone on the page, and saving
// there rewrites any set in another zone into that one, so the hours saved from then on are in the zone on the page.

export type HoursRow = { id: string; date: string; start_min: number; end_min: number; timezone: string | null };

/** When a block starts and ends: clock times on its date, in the zone it was set in (`fallback` for one from before). */
function span(r: HoursRow, fallback: string) {
  const day = DateTime.fromISO(r.date, { zone: r.timezone || fallback });
  const at = (m: number) => (m >= 1440 ? day.plus({ days: 1 }) : day.set({ hour: Math.floor(m / 60), minute: m % 60 }));
  return { s: at(r.start_min), e: at(r.end_min) };
}

/**
 * Blocks as they fall in `zone`, date by date: split at midnight there, and rounded inward to HOUR_STEP (a zone half an
 * hour off another never offers a time the artist didn't choose). Merged on each date.
 */
export function blocksInZone(rows: HoursRow[], zone: string, fallback: string): Map<string, Block[]> {
  const out = new Map<string, Block[]>();
  for (const r of rows) {
    const { s, e } = span(r, fallback);
    let cur = s.setZone(zone);
    const end = e.setZone(zone);
    while (cur < end) {
      const midnight = cur.startOf("day").plus({ days: 1 });
      const pieceEnd = end < midnight ? end : midnight;
      const from = Math.ceil((cur.hour * 60 + cur.minute) / HOUR_STEP) * HOUR_STEP;
      const to = +pieceEnd === +midnight ? 1440 : Math.floor((pieceEnd.hour * 60 + pieceEnd.minute) / HOUR_STEP) * HOUR_STEP;
      if (from < to) {
        const date = cur.toISODate()!;
        out.set(date, [...(out.get(date) ?? []), { start_min: from, end_min: to }]);
      }
      cur = pieceEnd;
    }
  }
  for (const [date, blocks] of out) out.set(date, mergeBlocks(blocks));
  return out;
}

/** Their blocks from the day before yesterday in `zone` on (earlier ones are over, whatever zone they were set in). */
async function hoursFrom(expertId: string, zone: string) {
  const from = DateTime.now().setZone(zone).startOf("day").minus({ days: 2 }).toISODate()!;
  return await all<HoursRow>("SELECT id, date, start_min, end_min, timezone FROM available_hours WHERE expert_id = ? AND date >= ? ORDER BY date, start_min", expertId, from);
}

/** The artist's hours on `first`–`last`, in `zone` (their account's), for the Availability page's calendar. */
export async function hoursInZone(expertId: string, zone: string, first: string, last: string) {
  const days = blocksInZone(await hoursFrom(expertId, zone), zone, zone);
  return [...days]
    .filter(([date]) => date >= first && date <= last)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([date, blocks]) => blocks.map((b, i) => ({ id: `${date}-${i}`, date, ...b })));
}

/** Whether they've set hours learners can still book: some ending more than MIN_NOTICE_HOURS from now. */
export async function hasBookableHours(expertId: string, zone: string) {
  const soonest = DateTime.utc().plus({ hours: MIN_NOTICE_HOURS });
  return (await hoursFrom(expertId, zone)).some((r) => span(r, zone).e > soonest);
}

/**
 * Before hours are saved in `zone`: hours still to come that were set in another zone are rewritten in this one, as the
 * Availability page showed them, so every date's hours are in one zone again. Run in the saving transaction.
 */
export async function rewriteHoursInZone(expertId: string, zone: string) {
  // Blocks from before zones were kept were read in the account's zone, which is this one (the page checks it).
  await run("UPDATE available_hours SET timezone = ? WHERE expert_id = ? AND timezone IS NULL", zone, expertId);
  const others = (await hoursFrom(expertId, zone)).filter((r) => r.timezone !== zone);
  if (!others.length) return;
  const moved = blocksInZone(others, zone, zone);
  for (const r of others) await run("DELETE FROM available_hours WHERE id = ?", r.id);
  for (const [date, blocks] of moved) {
    const there = await all<Block>("SELECT start_min, end_min FROM available_hours WHERE expert_id = ? AND date = ? AND timezone = ?", expertId, date, zone);
    await run("DELETE FROM available_hours WHERE expert_id = ? AND date = ? AND timezone = ?", expertId, date, zone);
    for (const b of mergeBlocks([...there, ...blocks])) {
      await run("INSERT INTO available_hours (id, expert_id, date, start_min, end_min, timezone) VALUES (?, ?, ?, ?, ?, ?)", newId(), expertId, date, b.start_min, b.end_min, zone);
    }
  }
}
