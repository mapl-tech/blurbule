import Link from "next/link";
import { Suspense } from "react";
import { formatUsd } from "@/lib/money";
import { requireArtist } from "@/lib/artist-gate";
import { all, one } from "@/lib/db";
import { DateTime } from "luxon";
import { BOOKING_WINDOW_DAYS, MIN_NOTICE_HOURS } from "@/lib/bookings";
import { CANCEL_PERCENT, CUTOFF_HOURS, JOIN_GRACE_MINUTES, MOVE_ANSWER_HOURS, NO_SHOW_FEE_PERCENT, REPORT_HOURS } from "@/lib/booking-rules";
import { artistCard, cardName } from "@/lib/artist-card";
import { hoursWindow } from "@/lib/hours";
import { LiveSettingsForm } from "@/components/StudioForms";
import { ZoneFirst } from "@/components/ZoneFirst";
import { AvailabilityCalendar } from "@/components/AvailabilityCalendar";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Availability" };

// The rules for live sessions (the user, 2026-12-12), in the artist's words. Never what the learner gets back or what
// Blurbule keeps (the user, 2026-12-11: "the artist can not know this info").
const RULES: [string, string][] = [
  ["A learner books", "You’re told right away, and you have 24 hours to confirm or decline. The learner’s card is only charged once you confirm. If you don’t answer, it’s declined for you."],
  ["A learner cancels", `Only more than ${CUTOFF_HOURS} hours before the start. You aren’t paid for that session.`],
  ["A learner moves the session", `Once per booking, more than ${CUTOFF_HOURS} hours before, to one of your free times. You’re told, and it can’t be moved again.`],
  [
    "You can’t make it",
    `More than ${CUTOFF_HOURS} hours before, you can ask to move a session once (the learner sends the times they’re free within ${MOVE_ANSWER_HOURS} hours, then you pick one within ${MOVE_ANSWER_HOURS} hours, both ending ${CUTOFF_HOURS} hours before the session) or cancel it. If they aren’t free at another time, the booked time stands, and you keep it or cancel it. Cancelling, or not picking one of their times, costs a cancellation fee: ${CANCEL_PERCENT}% of your price and the card payment’s cost.`,
  ],
  [`Within ${CUTOFF_HOURS} hours of the start`, "Nobody can cancel or move it. A learner who can’t make it gets the session as a recording: you’re told, and you record the look for them at the booked time."],
  ["Before you join", `Tick the before-session checklist to say you’re ready. You both have ${JOIN_GRACE_MINUTES} minutes after the start to join.`],
  ["The learner doesn’t join", `Carry on with the look: it’s recorded for them, and you’re paid in full, as for any session.`],
  ["Neither of you joins", "It doesn’t go ahead: you aren’t paid for it, and you aren’t charged a fee."],
  [
    "You don’t join",
    `You owe the no-show fee: ${NO_SHOW_FEE_PERCENT}% of your price and the card payment’s cost. The learner gets everything back, and learners can’t see you until our team has looked into what happened.`,
  ],
  ["When you’re paid", `Fill in the after-session checklist. Wise sends your pay ${REPORT_HOURS} hours after the session ends, unless the learner reports a problem; Wise’s fee comes off it.`],
  ["Fees you owe", "Are charged to the card on your Payouts page. Anything it doesn’t cover comes off your future earnings."],
];

async function Live() {
  const user = await requireArtist("/studio/live");
  const p = (await one<{ live_enabled: number; recording_consent_at: string | null; hidden_at: string | null }>(
    "SELECT live_enabled, recording_consent_at, hidden_at FROM expert_profiles WHERE user_id = ?",
    user.id,
  ))!;
  // The looks they teach live, each with its own length and price (the user, 2026-12-12), drafts too.
  const liveLooks = await all<{ id: string; title: string; status: string; live_minutes: number | null; live_price_cents: number | null }>(
    `SELECT id, title, status, live_minutes, live_price_cents FROM looks
      WHERE expert_id = ? AND sell_live = 1 AND removed_at IS NULL AND left_at IS NULL
      ORDER BY status = 'published' DESC, live_price_cents`,
    user.id,
  );
  // The calendar warns about times too short for the shortest session on sale.
  const shortest = Math.min(...liveLooks.filter((l) => l.status === "published" && l.live_minutes).map((l) => l.live_minutes!), Infinity);
  const card = await artistCard(user.id);
  // Whether they've confirmed their time zone: they can't save hours until they have (the user, 2026-12-12).
  const zoneSet = !!(await one<{ at: string | null }>("SELECT timezone_set_at AS at FROM users WHERE id = ?", user.id))?.at;
  // Dates and times in the artist's own time zone, over the dates they can set hours on: the ones learners can book.
  const { today, first, firstFrom, last } = hoursWindow(user.timezone);
  const hours = await all<{ id: string; date: string; start_min: number; end_min: number }>(
    "SELECT id, date, start_min, end_min FROM available_hours WHERE expert_id = ? AND date >= ? AND date <= ? ORDER BY date, start_min",
    user.id, first, last,
  );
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
          Live sessions are a masterclass for one: you do a look on your own face while the learner watches and asks
          questions. Each look you teach live has its own length and price, set on the look. Mark the dates you’re free below.
        </p>
      </header>
      {/* Hidden from learners after missing a session (bookings.hideArtist): their hours stay, but nobody can book them. */}
      {p.hidden_at && (
        <p className="notice notice-warn mt-8" role="status">
          Learners can’t book you right now, because you didn’t join a session. Your other booked sessions still go ahead, and
          our team will be in touch.
        </p>
      )}

      <section className="mt-12 border-t border-line pt-8 md:pt-10" aria-labelledby="set-h">
        <h2 id="set-h" className="display display-4 mb-6 text-ink">
          Live sessions
        </h2>
        <LiveSettingsForm enabled={!!p.live_enabled} consented={!!p.recording_consent_at} card={card ? cardName(card) : null} />
      </section>

      <section className="mt-14 border-t border-line pt-8 md:pt-10" aria-labelledby="looks-h">
        <h2 id="looks-h" className="display display-4 text-ink">
          Looks you teach live
        </h2>
        {liveLooks.length ? (
          <ul role="list" className="mt-5 divide-y divide-line border-y border-line">
            {liveLooks.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-4">
                <span className="min-w-0">
                  <Link href={`/studio/looks/${l.id}`} className="font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
                    {l.title}
                  </Link>
                  <span className="block text-small text-ink-2">
                    {l.live_minutes && l.live_price_cents ? `${l.live_minutes} minutes, ${formatUsd(l.live_price_cents)}` : "Length and price not set yet"}
                    {l.status === "published" ? "" : ", draft"}
                  </span>
                </span>
                <Link href={`/studio/looks/${l.id}`} className="btn btn-ghost btn-sm">
                  Change
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 max-w-[40rem] text-ink-2">
            None yet. Open a look, tick <span className="font-semibold text-ink">Live session</span> and set its length and price.
          </p>
        )}
        <Link href="/studio/looks" className="btn btn-secondary btn-sm mt-5">
          Your looks
        </Link>
      </section>

      <section className="mt-14 border-t border-line pt-8 md:pt-10" aria-labelledby="av-h">
        <h2 id="av-h" className="display display-4 text-ink">
          When you’re free
        </h2>
        <p className="mt-2 max-w-[40rem] text-small text-ink-2">
          You can set hours for the next {BOOKING_WINDOW_DAYS} days, starting {MIN_NOTICE_HOURS} hours from now, which is
          when learners can book. A new date opens every day. Learners see your times in their own time zone.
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

      <section className="mt-14 border-t border-line pt-8 md:pt-10" aria-labelledby="policy-h">
        <h2 id="policy-h" className="display display-4 text-ink">
          If plans change
        </h2>
        <dl className="mt-6 grid gap-x-10 gap-y-5 sm:grid-cols-2">
          {RULES.map(([when, then]) => (
            <div key={when}>
              <dt className="font-semibold text-ink">{when}</dt>
              <dd className="mt-0.5 text-ink-2">{then}</dd>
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
