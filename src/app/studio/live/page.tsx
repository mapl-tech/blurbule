import Link from "next/link";
import { Suspense } from "react";
import { formatUsd } from "@/lib/money";
import { requireArtist } from "@/lib/artist-gate";
import { all, one } from "@/lib/db";
import { DateTime } from "luxon";
import { BOOKING_WINDOW_DAYS, MIN_NOTICE_HOURS } from "@/lib/bookings";
import { CANCEL_PERCENT, CONFIRM_HOURS, CUTOFF_HOURS, JOIN_GRACE_MINUTES, MOVE_ANSWER_HOURS, NO_SHOW_FEE_PERCENT, REPORT_HOURS, lengthWords } from "@/lib/booking-rules";
import { artistCard, cardName, usableCard } from "@/lib/artist-card";
import { hoursWindow } from "@/lib/hours";
import { hoursInZone } from "@/lib/artist-hours";
import { waitingRequests } from "@/lib/off-sale";
import { LiveSettingsForm } from "@/components/StudioForms";
import { ZoneFirst } from "@/components/ZoneFirst";
import { AvailabilityCalendar } from "@/components/AvailabilityCalendar";
import { PageSkeleton } from "@/components/ui";
import { mediaUrl, photoSrcSet } from "@/lib/media";
import { firstName } from "@/lib/names";
import { CARD_WORKS, TAX_GIVEN } from "@/lib/card-sql";

export const metadata = { title: "Availability" };

// The rules for live sessions (the user, 2026-12-12), in the artist's words. Never what the learner gets back or what
// Blurbule keeps (the user, 2026-12-11: "the artist can not know this info"). Fees by percentage only, with no amounts
// (the user, 2026-12-15: "keep this simple, it shouldnt have exact numbers, percentages and stuff are fine"): what's
// really charged is shown when it happens.
const RULES: [string, string][] = [
  ["A learner books", `You’re told right away, and you have ${CONFIRM_HOURS} hours to confirm or decline. The learner’s card is only charged once you confirm. If you don’t answer, it’s declined for you.`],
  ["A learner cancels", `Only more than ${CUTOFF_HOURS} hours before the start. You aren’t paid for that session.`],
  ["A learner moves the session", `Once per booking, more than ${CUTOFF_HOURS} hours before, to one of your free times. You’re told, and it can’t be moved again.`],
  [
    "You can’t make it",
    `More than ${CUTOFF_HOURS} hours before, you can ask to move a session once (the learner sends the times they’re free within ${MOVE_ANSWER_HOURS} hours, then you pick one within ${MOVE_ANSWER_HOURS} hours, both ending ${CUTOFF_HOURS} hours before the session) or cancel it. If they aren’t free at another time, the booked time stands, and you keep it or cancel it. Cancelling, or not picking one of their times, costs a cancellation fee of ${CANCEL_PERCENT}% of the session price, plus processing fees.`,
  ],
  [`Within ${CUTOFF_HOURS} hours of the start`, "Nobody can cancel or move it. A learner who can’t make it gets the session as a recording: you’re told, and you record the look for them at the booked time."],
  ["Before you join", `Tick the before-session checklist to say you’re ready. You both have ${JOIN_GRACE_MINUTES} minutes after the start to join.`],
  ["The learner doesn’t join", `Carry on with the look: it’s recorded for them, and you’re paid in full, as for any session.`],
  ["Neither of you joins", "It doesn’t go ahead: you aren’t paid for it, and you aren’t charged a fee. The same goes if the learner told you they can’t make it and you don’t join."],
  [
    "The learner joins and you don’t",
    `You owe a no-show fee of ${NO_SHOW_FEE_PERCENT}% of the session price, plus processing fees. The learner gets everything back, and learners can’t see you until our team has looked into what happened.`,
  ],
  ["When you’re paid", `Fill in the after-session checklist. Wise sends your pay ${REPORT_HOURS} hours after the session ends, unless the learner reports a problem; Wise’s fee comes off it.`],
  ["Fees you owe", "They’re charged to the card on your Payouts page. Anything it doesn’t cover comes off your future earnings."],
];

async function Live() {
  const user = await requireArtist("/studio/live");
  // hidden_missed: hidden after missing a session (bookings.hideArtist), not by our team after a report or a suspension.
  const p = (await one<{ live_enabled: number; recording_consent_at: string | null; hidden_at: string | null; hidden_missed: number; card_ok: number; tax_ok: number }>(
    `SELECT live_enabled, recording_consent_at, hidden_at, hidden_booking_id IS NOT NULL AS hidden_missed, ${CARD_WORKS("e")} AS card_ok,
            ${TAX_GIVEN("e")} AS tax_ok
       FROM expert_profiles e WHERE user_id = ?`,
    user.id,
  ))!;
  // The looks they teach live, each with its own length and price (the user, 2026-12-12), drafts too, with their photos
  // (the user, 2026-12-15: "should have the looks (picture) up").
  const liveLooks = await all<{
    id: string; title: string; status: string; held_at: string | null; live_minutes: number | null; live_price_cents: number | null;
    photo_before: string | null; photo_front: string | null;
  }>(
    `SELECT id, title, status, held_at, live_minutes, live_price_cents, photo_before, photo_front FROM looks
      WHERE expert_id = ? AND sell_live = 1 AND removed_at IS NULL AND left_at IS NULL
      ORDER BY status = 'published' DESC, live_price_cents`,
    user.id,
  );
  const you = firstName(user.name);
  // The calendar warns about times too short for the shortest session on sale.
  const shortest = Math.min(...liveLooks.filter((l) => l.status === "published" && l.live_minutes).map((l) => l.live_minutes!), Infinity);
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
          Live sessions are a masterclass for one: you teach a look done on your own face while the learner watches and asks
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
      {/* Live sessions need their tax information (the user, 2026-12-15): on before it was asked for, new bookings wait. */}
      {!!p.live_enabled && !!p.card_ok && !p.tax_ok && (
        <p className="notice notice-warn mt-8" role="status">
          New bookings are paused until you fill in your tax information. Sessions already booked still go ahead.{" "}
          <Link href="/studio/payouts?tab=tax" className="link font-semibold">
            Fill it in
          </Link>{" "}
          and learners can book you again.
        </p>
      )}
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

      <section className="mt-12 border-t border-line pt-8 md:pt-10" aria-labelledby="set-h">
        <h2 id="set-h" className="display display-4 mb-6 text-ink">
          Live sessions
        </h2>
        <LiveSettingsForm enabled={!!p.live_enabled} consented={!!p.recording_consent_at} card={card ? cardName(card) : null} waiting={waiting} />
      </section>

      <section className="mt-14 border-t border-line pt-8 md:pt-10" aria-labelledby="looks-h">
        <h2 id="looks-h" className="display display-4 text-ink">
          Looks you teach live
        </h2>
        {liveLooks.length ? (
          <>
            <p className="mt-2 max-w-[40rem] text-small text-ink-2">Each has its own length and price. Open a look to change them.</p>
            {/* Each look's finished photo up top (its before photo is the artist's bare face, the same on every card); the
                whole card opens the look. */}
            <ul role="list" className="mt-6 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 md:grid-cols-4">
              {liveLooks.map((l) => (
                <li key={l.id}>
                  <Link href={`/studio/looks/${l.id}`} className="look-link h-full">
                    <figure className="relative aspect-[4/5] overflow-hidden rounded-[18px] bg-blush-100">
                      {l.photo_front ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={mediaUrl(l.photo_front)!}
                          srcSet={photoSrcSet(mediaUrl(l.photo_front))}
                          sizes="(min-width: 768px) 200px, 50vw"
                          alt={`${you} wearing ${l.title}`}
                          className="zoom size-full object-cover"
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <span className="flex size-full items-center justify-center p-4 text-center text-label text-ink-3">No photo yet</span>
                      )}
                      {l.status !== "published" && (
                        <figcaption className={`photo-tag left-2 top-2 bottom-auto px-2 py-1 ${l.held_at ? "!text-danger" : ""}`}>
                          {l.held_at ? "Off sale" : "Draft"}
                        </figcaption>
                      )}
                    </figure>
                    <h3 className="look-title display mt-3 text-[17px] leading-tight text-ink md:text-[19px]">{l.title}</h3>
                    <p className="mt-1 text-small text-ink-2 tabular-nums">
                      {l.live_minutes && l.live_price_cents ? `${lengthWords(l.live_minutes)}, ${formatUsd(l.live_price_cents)}` : "Length and price not set yet"}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mt-3 max-w-[40rem] text-ink-2">
            None yet. Open a look, tick <span className="font-semibold text-ink">Live session</span> and set its length and price.
          </p>
        )}
        <Link href="/studio/looks" className="btn btn-secondary btn-sm mt-8">
          All your looks
        </Link>
      </section>

      <section className="mt-14 border-t border-line pt-8 md:pt-10" aria-labelledby="av-h">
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
