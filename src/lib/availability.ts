import { DateTime } from "luxon";
import { all, one } from "./db";
import { artistCard, cardName, usableCard } from "./artist-card";
import { hoursWindow } from "./hours";
import { hoursInZone } from "./artist-hours";
import { waitingRequests } from "./off-sale";
import { CARD_WORKS } from "./card-sql";
import { CALENDAR_WORDS } from "./availability-words";

/**
 * What the Availability page shows an artist (/studio/live), shared by the site's page and the iPhone app's screen
 * (lib/app-availability.ts): their live-session settings, the dates and hours they can set, and what's booked.
 */
export async function availabilityOf(user: { id: string; timezone: string }) {
  // hidden_missed: hidden after missing a session (bookings.hideArtist), not by our team after a report or a suspension.
  const p = (await one<{ live_enabled: number; recording_consent_at: string | null; hidden_at: string | null; hidden_missed: number; card_ok: number }>(
    `SELECT live_enabled, recording_consent_at, hidden_at, hidden_booking_id IS NOT NULL AS hidden_missed, ${CARD_WORKS("e")} AS card_ok
       FROM expert_profiles e WHERE user_id = ?`,
    user.id,
  ))!;
  // The calendar warns about times too short for the shortest session on sale. The looks taught live are listed on the
  // Live sessions page (components/LiveLooks.tsx; the user, 2026-12-19: "move this into the artist live session tab").
  const liveLooks = await all<{ live_minutes: number | null }>(
    `SELECT live_minutes FROM looks
      WHERE expert_id = ? AND sell_live = 1 AND status = 'published' AND removed_at IS NULL AND left_at IS NULL AND deleted_at IS NULL`,
    user.id,
  );
  const shortest = Math.min(...liveLooks.filter((l) => l.live_minutes).map((l) => l.live_minutes!), Infinity);
  // An expired card doesn't count: they're asked to save one, as with none. The paused notice still names the one saved.
  const card = await usableCard(user.id);
  const saved = card ?? (await artistCard(user.id));
  // Whether they've confirmed their time zone: they can't save hours until they have (the user, 2026-12-12).
  const zoneSet = !!(await one<{ at: string | null }>("SELECT timezone_set_at AS at FROM users WHERE id = ?", user.id))?.at;
  // Dates and times in the artist's own time zone, over the dates they can set hours on: the ones learners can book.
  const { today, first, firstFrom, last } = hoursWindow(user.timezone);
  // Each block is kept in the zone it was set in (2026-12-15), and shown here in the one on the page.
  const hours = await hoursInZone(user.id, user.timezone, first, last);
  // Requests waiting for an answer: turning live sessions off declines them, and the form says so first (lib/off-sale.ts).
  const waiting = p.live_enabled ? await waitingRequests({ artistId: user.id }) : 0;
  // Booked sessions, placed on the artist's own calendar, with the requests waiting for their answer. Those are closed
  // to other learners too (first come, first served).
  const now = new Date().toISOString();
  const booked = (await all<{ starts_at: string; ends_at: string; name: string }>(
    `SELECT b.starts_at, b.ends_at,
            u.display_name || CASE WHEN b.status = 'requested' THEN ? ELSE '' END AS name
       FROM bookings b JOIN users u ON u.id = b.user_id
      WHERE b.expert_id = ? AND b.status IN ('confirmed','requested') AND b.ends_at > ?
      ORDER BY 1`,
    CALENDAR_WORDS.waiting, user.id, now,
  )).map((b) => {
    const s = DateTime.fromISO(b.starts_at, { zone: user.timezone });
    const e = DateTime.fromISO(b.ends_at, { zone: user.timezone });
    return { date: s.toISODate()!, start_min: s.hour * 60 + s.minute, end_min: e.hasSame(s, "day") ? e.hour * 60 + e.minute : 1440, name: b.name };
  });
  return {
    enabled: !!p.live_enabled,
    consented: !!p.recording_consent_at,
    /** Hidden from learners: "missed" after not joining a session, "team" by our team; null when they can be booked. */
    hidden: p.hidden_at ? (p.hidden_missed ? ("missed" as const) : ("team" as const)) : null,
    /** New bookings paused for want of a working card (on, with none that works): the one saved, or null for none. */
    paused: p.live_enabled && !p.card_ok ? { card: saved ? cardName(saved) : null } : null,
    /** The card fees are charged to ("Visa ending 4242"); null when there's none that works. */
    card: card ? cardName(card) : null,
    waiting,
    zoneSet,
    today,
    first,
    firstFrom,
    last,
    hours,
    booked,
    sessionMinutes: Number.isFinite(shortest) ? shortest : 30,
  };
}
