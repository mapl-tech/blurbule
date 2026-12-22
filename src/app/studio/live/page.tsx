import Link from "next/link";
import { Suspense } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { all, one } from "@/lib/db";
import { DateTime } from "luxon";
import { BOOKING_WINDOW_DAYS, MIN_NOTICE_HOURS } from "@/lib/bookings";
import { CANCEL_PERCENT, CONFIRM_HOURS, CUTOFF_HOURS, REPORT_HOURS } from "@/lib/booking-rules";
import { artistCard, cardName, usableCard } from "@/lib/artist-card";
import { hoursWindow } from "@/lib/hours";
import { hoursInZone } from "@/lib/artist-hours";
import { waitingRequests } from "@/lib/off-sale";
import { LiveSettingsForm } from "@/components/StudioForms";
import { ZoneFirst } from "@/components/ZoneFirst";
import { AvailabilityCalendar } from "@/components/AvailabilityCalendar";
import { PageSkeleton } from "@/components/ui";
import { CARD_WORKS } from "@/lib/card-sql";

export const metadata = { title: "Availability" };

// The rules for live sessions (the user, 2026-12-12), in the artist's words. Never what the learner gets back or what
// Blurbule keeps (the user, 2026-12-11: "the artist can not know this info"). Fees by percentage only, with no amounts
// (the user, 2026-12-15: "keep this simple, it shouldnt have exact numbers, percentages and stuff are fine"): what's
// really charged is shown when it happens. Short, and in order (the owner's notes, 2026-12-16): no rows for a learner
// cancelling early or not joining, or for neither joining, and pay without naming Wise or its fee.
// No "Before you join" or "Fees you owe" rows (the user, 2026-12-19: "remove the 'before you join' and 'fees you owe'
// rows"): the session's page and room say what to do before joining, and the Payouts page how fees are charged.
const RULES: [string, string][] = [
  ["A learner books", `You’re told right away, and you have ${CONFIRM_HOURS} hours to confirm or decline. The learner’s card is only charged once you confirm. If you don’t answer, it’s declined for you.`],
  ["A learner moves the session", `Once per booking, more than ${CUTOFF_HOURS} hours before, to one of your free times. You’re told, and it can’t be moved again.`],
  [
    `Within ${CUTOFF_HOURS} hours of the start`,
    "It can’t be moved. If the learner can’t make it, they can have it recorded: you’re told, you record the look at the booked time, and you’re paid in full. If they cancel instead, you aren’t paid for it.",
  ],
  // Not joining is in it too, treated like cancelling within CUTOFF_HOURS (the user, 2026-12-18: "artist no show is
  // treated like they canceled within 24h"; 2026-12-19: "remove and incorporate this info into the you cant make it row"),
  // without what the learner gets back or the hiding (the user, 2026-12-19: "remove this 'The learner gets everything
  // back, and if you don't join, learners can't see you…'").
  [
    "You can’t make it",
    `More than ${CUTOFF_HOURS} hours before, ask to move it once, or cancel: you pay the card processing fee, plus any applicable taxes and the cost of charging your card. Cancelling within ${CUTOFF_HOURS} hours, or not joining when the learner does, costs a late cancellation or no-show fee of ${CANCEL_PERCENT}% of the price you set for the session, plus the card processing fee, any applicable taxes and the cost of charging your card.`,
  ],
  ["When you’re paid", `Send the after-session checklist. Your pay is sent once the learner sends theirs, or ${REPORT_HOURS} hours after the session ends if they don’t, unless they report a problem.`],
];

async function Live() {
  const user = await requireArtist("/studio/live");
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
            u.display_name || CASE WHEN b.status = 'requested' THEN ' (waiting for your answer)' ELSE '' END AS name
       FROM bookings b JOIN users u ON u.id = b.user_id
      WHERE b.expert_id = ? AND b.status IN ('confirmed','requested') AND b.ends_at > ?
      ORDER BY 1`,
    user.id, now,
  )).map((b) => {
    const s = DateTime.fromISO(b.starts_at, { zone: user.timezone });
    const e = DateTime.fromISO(b.ends_at, { zone: user.timezone });
    return { date: s.toISODate()!, start_min: s.hour * 60 + s.minute, end_min: e.hasSame(s, "day") ? e.hour * 60 + e.minute : 1440, name: b.name };
  });
  return (
    <div className="container-page max-w-[860px] pt-8 md:pt-14">
      <header>
        <h1 className="display display-2 text-ink">Your availability</h1>
        <p className="lede mt-4 max-w-[40rem]">
          Live sessions are a one-to-one video call: you teach a look done on your face while the learner watches and asks
          questions. You can apply the makeup yourself, or have someone else apply it on you. Each look you teach live has its
          own length and price, set on the look. Mark the dates you’re free below.
        </p>
      </header>
      {/* Hidden from learners after missing a session (bookings.hideArtist), or by our team after a report or a suspension:
          their hours stay, but nobody can book them. */}
      {p.hidden_at ? (
        <p className="notice notice-warn mt-8" role="status">
          {p.hidden_missed
            ? "Learners can’t book you right now, because you didn’t join a session. Your other booked sessions still go ahead, and our team will be in touch."
            : "Learners can’t book you right now, because our team has hidden your profile. Your booked sessions still go ahead, and our team will be in touch."}
        </p>
      ) : null}
      {/* An expired or removed card pauses new bookings until a new one is saved (the user, 2026-12-15). */}
      {!!p.live_enabled && !p.card_ok && (
        <p className="notice notice-warn mt-8" role="status">
          New bookings are paused, because {saved ? `your ${cardName(saved)} has expired` : "you haven’t saved a card"}. Sessions
          already booked still go ahead.{" "}
          <Link href="/studio/payouts?tab=card" className="link font-semibold">
            Save a new card
          </Link>{" "}
          and learners can book you again.
        </p>
      )}

      <section className="card mt-10 p-6 md:p-8" aria-labelledby="set-h">
        <h2 id="set-h" className="display display-4 mb-6 text-ink">
          Live sessions
        </h2>
        <LiveSettingsForm enabled={!!p.live_enabled} consented={!!p.recording_consent_at} card={card ? cardName(card) : null} waiting={waiting} />
      </section>

      <section className="card mt-8 p-6 md:p-8" aria-labelledby="av-h">
        <h2 id="av-h" className="display display-4 text-ink">
          When you’re free
        </h2>
        <p className="mt-2 max-w-[40rem] text-small text-ink-2">
          Learners can book from {MIN_NOTICE_HOURS} hours ahead, up to {BOOKING_WINDOW_DAYS} days ahead counting today, so those
          are the dates you can set hours on. A new date opens every day. Learners see your times in their own time zone.
        </p>
        <div className="mt-6">
          <ZoneFirst current={user.timezone} confirmedBefore={zoneSet} before="before you set your hours">
            <AvailabilityCalendar
              today={today}
              firstDate={first}
              firstFrom={firstFrom}
              lastDate={last}
              hours={hours}
              booked={booked}
              sessionMinutes={Number.isFinite(shortest) ? shortest : 30}
              timezone={user.timezone}
              zoneSet={zoneSet}
            />
          </ZoneFirst>
        </div>
      </section>

      {/* One rule per row, label beside it on wider screens: no gaps between rules of different lengths (the owner's
          notes, 2026-12-16). All of them shown, with no scrolling inside the box (the user, 2026-12-19: "remove the
          scroll in 'if plans change' box"; it scrolled after "shorten this box and make it scrollable inside instead",
          and is shorter now that its "Before you join" and "Fees you owe" rows are gone). */}
      <section className="card mt-8 p-6 md:p-8" aria-labelledby="policy-h">
        <h2 id="policy-h" className="display display-4 text-ink">
          If plans change
        </h2>
        <dl className="mt-4 divide-y divide-line">
          {RULES.map(([when, then]) => (
            <div key={when} className="grid gap-1 py-4 sm:grid-cols-[13rem_1fr] sm:gap-8">
              <dt className="font-semibold text-ink">{when}</dt>
              <dd className="text-ink-2">{then}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

export default function LivePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Live />
    </Suspense>
  );
}
