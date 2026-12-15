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
  policy?: { percent: number; cutoffHours: number; graceMinutes: number };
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
        {expertName} has no open times in the next {BOOKING_WINDOW_DAYS} days. Artists add times often, so check back soon.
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

      {!rescheduleBookingId && (
        <label className="flex cursor-pointer gap-3 border-t border-line pt-7">
          <input type="checkbox" name="recordingConsent" required className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
          <span className="text-small text-ink">
            I agree to this session being recorded so I can rewatch it. Only {expertName} and I can watch the recording, and Blurbule
            staff only if they need to look into a problem. I can mute or turn off my camera at any time.
          </span>
        </label>
      )}
      {!rescheduleBookingId && policy && (
        <label className="flex cursor-pointer gap-3">
          <input type="checkbox" name="cancelPolicy" required className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
          <span className="text-small text-ink">
            {/* A percentage, not dollars (the user, 2026-12-12): processing fees can change, so the learner is told how the
                fee is made up, and the rest is refunded. */}
            I agree to the cancellation rules. Until {expertName} confirms, I can withdraw for free. After that, up to{" "}
            {policy.cutoffHours} hours before the start, I can cancel for a fee of {policy.percent}% of the session price, plus
            processing fees and any applicable taxes, and the rest is refunded. Within {policy.cutoffHours} hours it can’t be
            cancelled or moved: if I can’t make it, or don’t join within {policy.graceMinutes} minutes of the start,{" "}
            {expertName} records the session for me and there’s no refund. If {expertName} cancels, or doesn’t join when I do,
            I get everything back. If neither of us joins, or I said I couldn’t make it and {expertName} doesn’t join, I get back
            what I paid less the card processing fee and the service fee.
          </span>
        </label>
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
