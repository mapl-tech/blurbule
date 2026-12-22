"use client";

import { useActionForm } from "./useActionForm";
import { useMemo, useState } from "react";
import { useIsClient } from "./AuthForms";
import { bookSlot, rescheduleSlot, type BookState } from "@/app/actions/commerce";
import { BOOKING_WINDOW_DAYS, PAYMENT_HOLD_MINUTES, lengthWords } from "@/lib/booking-rules";
import { zoneLabel } from "@/lib/zones";

type Slot = { startsAt: string; endsAt: string };

type Props = {
  /** The look being booked live (each has its own length and price); none when moving a booking. */
  lookId?: string;
  slots: Slot[];
  expertName: string;
  minutes: number;
  /** The time zone the learner confirmed just before (ZoneFirst): every time is shown in it, and it's kept with the booking. */
  timezone: string;
  /** Moving an existing booking instead of making one: no payment and no consent step (both were done at booking). */
  rescheduleBookingId?: string;
  /** The cancellation rules with this booking's own amounts, agreed before paying (the user, 2026-12-12). */
  policy?: { percent: number; servicePercent: number; cutoffHours: number; graceMinutes: number };
};

// Formatting happens in the browser, so this renders only on the client.
export function SlotPicker(props: Props) {
  const mounted = useIsClient();
  // Keyed by the zone: a new one regroups the days, so the choice starts again.
  return mounted ? (
    <Picker key={props.timezone} {...props} />
  ) : (
    <div className="h-72 animate-pulse rounded-[14px] bg-blush-100" aria-busy="true" aria-label="Loading open times" />
  );
}

function Picker({ lookId, slots, expertName, minutes, timezone, rescheduleBookingId, policy }: Props) {
  const fmt = useMemo(() => (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, ...opts }), [timezone]);
  const [state, action, pending] = useActionForm<BookState, FormData>(
    useMemo(() => (rescheduleBookingId ? rescheduleSlot.bind(null, rescheduleBookingId) : bookSlot.bind(null, lookId ?? "")), [lookId, rescheduleBookingId]),
    undefined,
  );
  // Every time below is in the zone they confirmed, named the way people say it: "EST (Eastern): UTC−5".
  const zone = useMemo(() => zoneLabel(timezone), [timezone]);

  const days = useMemo(() => {
    const map = new Map<string, { weekday: string; day: string; month: string; long: string; slots: Slot[] }>();
    for (const s of slots) {
      const d = new Date(s.startsAt);
      const key = d.toLocaleDateString("en-CA", { timeZone: timezone });
      if (!map.has(key)) {
        map.set(key, {
          weekday: fmt({ weekday: "short" }).format(d),
          day: fmt({ day: "numeric" }).format(d),
          month: fmt({ month: "short" }).format(d),
          long: fmt({ weekday: "long", month: "long", day: "numeric" }).format(d),
          slots: [],
        });
      }
      map.get(key)!.slots.push(s);
    }
    return [...map.entries()];
  }, [slots, fmt, timezone]);

  const [day, setDay] = useState(days[0]?.[0] ?? "");
  const [chosen, setChosen] = useState("");
  const time = fmt({ hour: "numeric", minute: "2-digit" });
  const current = days.find(([k]) => k === day)?.[1];
  const picked = current?.slots.find((s) => s.startsAt === chosen);

  if (!days.length) {
    return (
      <p className="notice notice-info">
        {expertName} has no open times in the next {BOOKING_WINDOW_DAYS} days. New times can open any day, so check back soon.
      </p>
    );
  }

  return (
    <form onSubmit={action} className="flex flex-col gap-9">
      <input type="hidden" name="timezone" value={timezone} />
      {/* min-w-0: a fieldset won't shrink below its content otherwise, and the day strip would widen the page. */}
      <fieldset className="min-w-0">
        <legend className="field-label mb-3">Day</legend>
        <div className="day-strip -mx-1 flex snap-x gap-2 overflow-x-auto px-1 pt-1 pr-10 pb-3">
          {days.map(([key, d]) => (
            <button
              type="button"
              key={key}
              onClick={() => {
                setDay(key);
                setChosen("");
              }}
              aria-pressed={key === day}
              aria-label={`${d.long}, ${d.slots.length} time${d.slots.length === 1 ? "" : "s"} open`}
              className={`day-chip ${key === day ? "is-on" : ""}`}
            >
              <span className="text-tag font-semibold">{d.weekday}</span>
              <span className="display text-[26px] leading-none tabular-nums">{d.day}</span>
              <span className="text-tag">{d.month}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="min-w-0">
        <legend className="field-label">Time on {current?.long}</legend>
        <p className="mb-4 text-label text-ink-2">Shown in your time zone, {zone}.</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-5">
          {current?.slots.map((s) => (
            <label key={s.startsAt} className="option-pill justify-center tabular-nums">
              <input
                type="radio"
                name="startsAt"
                value={s.startsAt}
                checked={chosen === s.startsAt}
                onChange={() => setChosen(s.startsAt)}
                className="sr-only"
              />
              {time.format(new Date(s.startsAt))}
            </label>
          ))}
        </div>
      </fieldset>

      {/* The two agreements before paying (the owner's notes, 2026-12-16): a short line to tick, and the full words folded
          away in a scrolling box, in the owner's wording, with the cancellation rules of 2026-12-16: a learner can cancel
          within 24 hours too, and gets the session as a recording instead of a refund. */}
      {!rescheduleBookingId && (
        <fieldset className="card-tint flex flex-col gap-5 rounded-[20px] p-5 md:p-6">
          <legend className="sr-only">Before you pay</legend>
          <Agreement
            name="recordingConsent"
            label="I agree to have this session recorded so I can watch it again later."
            more="How the recording is kept"
          >
            <p>
              The recording will only be accessible to {expertName} and me. Blurbule staff may access it only when necessary to
              investigate or resolve an issue. I can mute my microphone or turn off my camera at any time during the session.
            </p>
          </Agreement>
          {policy && (
            <Agreement name="cancelPolicy" label="I agree to the cancellation and rescheduling policy." more="Read the policy">
              {/* Percentages, not dollars (the user, 2026-12-12): processing fees can change. */}
              <ul role="list" className="flex flex-col gap-2.5">
                <li>
                  <span className="font-semibold text-ink">Before {expertName} confirms:</span> I can withdraw my request at any time,
                  free of charge.
                </li>
                <li>
                  <span className="font-semibold text-ink">
                    After {expertName} confirms, but more than {policy.cutoffHours} hours before the session:
                  </span>{" "}
                  I can reschedule once, free of charge, or cancel and get back what I paid, less the {policy.servicePercent}%
                  platform fee, the card processing fee and any applicable taxes on them.
                </li>
                <li>
                  <span className="font-semibold text-ink">Within {policy.cutoffHours} hours of the session:</span> the session can’t be
                  rescheduled. If I can’t attend, I can have {expertName} record the session for me, with no refund, or cancel and
                  get back what I paid, less {policy.percent}% of the session price, the card processing fee and any applicable
                  taxes on them. If I don’t join within {policy.graceMinutes} minutes of the
                  scheduled start time, {expertName} will record the session for me, and no refund will be issued. If nothing is
                  recorded, I get back what I paid, less the platform fee, the card processing fee and any applicable taxes on
                  them.
                </li>
                <li>
                  {/* Only when the learner joins (decisions of 2026-12-15): if neither joins, the bullet above applies. */}
                  <span className="font-semibold text-ink">
                    If {expertName} cancels, or if I join and {expertName} doesn’t join within {policy.graceMinutes} minutes of the
                    scheduled start time:
                  </span>{" "}
                  I will receive a full refund, including all fees and applicable taxes.
                </li>
              </ul>
            </Agreement>
          )}
        </fieldset>
      )}

      <div className="flex flex-col gap-4">
        <p className="text-small text-ink-2" role="status">
          {picked ? (
            <>
              Your session:{" "}
              <strong className="font-semibold text-ink">
                {current?.long}, {time.format(new Date(picked.startsAt))} to {time.format(new Date(picked.endsAt))}
              </strong>{" "}
              ({lengthWords(minutes)})
            </>
          ) : (
            "Choose a day and a time to continue."
          )}
        </p>
        {state?.error && (
          <p className="notice notice-error" role="alert">
            {state.error}
          </p>
        )}
        <button className="btn btn-primary btn-lg w-full sm:w-auto sm:self-start" disabled={!chosen || pending}>
          {rescheduleBookingId ? (pending ? "Moving it…" : "Move it to this time") : pending ? "Reserving your time…" : "Continue to payment"}
        </button>
        <p className="text-label text-ink-2">
          {rescheduleBookingId
            ? `It moves straight away, ${expertName} is told, and it can’t be moved again.`
            : `We keep the time for ${PAYMENT_HOLD_MINUTES} minutes while you check out.`}
        </p>
      </div>
    </form>
  );
}

/** One agreement: a short line to tick, and the full words in a folded, scrolling box (keyboard-scrollable). */
function Agreement({ name, label, more, children }: { name: string; label: string; more: string; children: React.ReactNode }) {
  const id = `${name}-words`;
  return (
    <div className="flex flex-col gap-2">
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" name={name} required aria-describedby={id} className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
        <span className="text-small font-semibold text-ink">{label}</span>
      </label>
      <details className="group ml-8">
        {/* py-1: at least 24px tall to tap (WCAG 2.5.8). */}
        <summary className="link w-fit cursor-pointer py-1 text-label">{more}</summary>
        <div
          id={id}
          role="region"
          aria-label={more}
          tabIndex={0}
          className="mt-2 max-h-48 overflow-y-auto rounded-[14px] border border-line bg-[var(--card)] p-4 text-label leading-relaxed text-ink-2"
        >
          {children}
        </div>
      </details>
    </div>
  );
}
