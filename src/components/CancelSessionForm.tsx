"use client";

import { useActionState, useMemo, useState } from "react";
import {
  askToMoveSession,
  cancelSession,
  cantMakeItAction,
  confirmRequest,
  declineRequestAction,
  notFreeAction,
  pickFreeTimeAction,
  sendFreeTimesAction,
  type CancelState,
} from "@/app/actions/commerce";

type Copy = { open: string; openClass: string; question: string; yes: string; pending: string; keep: string };

/** Asks once more before it acts: a session change can't be undone. */
function ConfirmForm({ action, copy, consequence }: { action: (prev: CancelState) => Promise<CancelState>; copy: Copy; consequence: string }) {
  const [state, formAction, pending] = useActionState<CancelState, FormData>(action, undefined);
  const [confirming, setConfirming] = useState(false);

  if (state?.done) return <p className="notice notice-success" role="status">{state.done}</p>;
  return (
    <div className="flex flex-col gap-3">
      {!confirming ? (
        <button type="button" className={`btn ${copy.openClass} self-start`} onClick={() => setConfirming(true)}>
          {copy.open}
        </button>
      ) : (
        <form action={formAction} className="card p-4 flex flex-col gap-3 border-danger/40">
          <p className="font-semibold">{copy.question}</p>
          <p className="text-small">{consequence}</p>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-danger" disabled={pending}>{pending ? copy.pending : copy.yes}</button>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirming(false)}>{copy.keep}</button>
          </div>
        </form>
      )}
      {state?.error && <p className="notice notice-error" role="alert">{state.error}</p>}
    </div>
  );
}

/** One button that acts straight away, with its error below it. */
function ActNow({ action, label, pending: busy, className }: { action: (prev: CancelState) => Promise<CancelState>; label: string; pending: string; className: string }) {
  const [state, formAction, pending] = useActionState<CancelState, FormData>(action, undefined);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <button className={`btn ${className} self-start`} disabled={pending}>
        {pending ? busy : label}
      </button>
      {state?.error && <p className="notice notice-error" role="alert">{state.error}</p>}
    </form>
  );
}

/** A cancel, by either side. "withdraw": a request the artist hasn't answered yet, taken back (nothing is charged). */
export function CancelSessionForm({ bookingId, consequence, withdraw = false, label = "Cancel session" }: { bookingId: string; consequence: string; withdraw?: boolean; label?: string }) {
  // What this page offered goes with it: a withdraw pressed after the artist confirmed is refused, not charged.
  const action = useMemo(() => cancelSession.bind(null, bookingId, withdraw ? "withdraw" : "cancel"), [bookingId, withdraw]);
  const copy: Copy = withdraw
    ? { open: "Withdraw request", openClass: "btn-secondary", question: "Withdraw this request?", yes: "Yes, withdraw", pending: "Withdrawing…", keep: "Keep request" }
    : { open: label, openClass: "btn-danger", question: "Cancel this session?", yes: "Yes, cancel", pending: "Cancelling…", keep: "Keep session" };
  return <ConfirmForm action={action} copy={copy} consequence={consequence} />;
}

/** The artist can't make it: the learner is asked for the times they're free. Once per booking. */
export function MoveSessionForm({ bookingId, learner, consequence }: { bookingId: string; learner: string; consequence: string }) {
  const action = useMemo(() => askToMoveSession.bind(null, bookingId), [bookingId]);
  const copy: Copy = { open: "Ask to move it", openClass: "btn-secondary", question: `Ask ${learner} for the times they’re free?`, yes: "Yes, ask", pending: "Asking…", keep: "Go back" };
  return <ConfirmForm action={action} copy={copy} consequence={consequence} />;
}

/** The learner isn't free in the next 14 days and keeps the booked time: the session stays as booked. */
export function NotFreeForm({ bookingId, consequence }: { bookingId: string; consequence: string }) {
  const action = useMemo(() => notFreeAction.bind(null, bookingId), [bookingId]);
  const copy: Copy = { open: "Keep the booked time", openClass: "btn-secondary", question: "Not free at another time? Keep the booked time?", yes: "Yes, keep it", pending: "Sending…", keep: "Go back" };
  return <ConfirmForm action={action} copy={copy} consequence={consequence} />;
}

/**
 * The learner can't make a session that starts within 24 hours (the user, 2026-12-13): too late to cancel, so the artist
 * records it for them.
 */
export function CantMakeItForm({ bookingId, consequence }: { bookingId: string; consequence: string }) {
  const action = useMemo(() => cantMakeItAction.bind(null, bookingId), [bookingId]);
  const copy: Copy = { open: "I can’t make it", openClass: "btn-secondary", question: "Can’t make it?", yes: "Yes, record it for me", pending: "Sending…", keep: "Go back" };
  return <ConfirmForm action={action} copy={copy} consequence={consequence} />;
}

export type FreeDay = { date: string; label: string; times: { iso: string; label: string }[] };

/** The learner ticks the times they're free over the next 14 days, by day; the artist then picks one. */
export function FreeTimesForm({ bookingId, days, artist, timezone }: { bookingId: string; days: FreeDay[]; artist: string; timezone: string }) {
  const action = useMemo(() => sendFreeTimesAction.bind(null, bookingId), [bookingId]);
  const [state, formAction, pending] = useActionState<CancelState, FormData>(action, undefined);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = (iso: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(iso)) next.delete(iso);
      else next.add(iso);
      return next;
    });
  return (
    <form action={formAction} className="flex flex-col gap-6">
      <input type="hidden" name="timezone" value={timezone} />
      <div className="flex flex-col gap-3">
        {days.map((d) => {
          const count = d.times.filter((t) => picked.has(t.iso)).length;
          return (
            <details key={d.date} className="card group p-0">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 font-semibold text-ink">
                <span>{d.label}</span>
                <span className="text-label font-normal text-ink-2">{count ? `${count} chosen` : "Choose times"}</span>
              </summary>
              <fieldset className="border-t border-line px-5 py-4">
                <legend className="sr-only">Times you’re free on {d.label}</legend>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {d.times.map((t) => (
                    <label key={t.iso} className={`chip cursor-pointer justify-center py-2 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--rose-700)] ${picked.has(t.iso) ? "chip-strong" : ""}`}>
                      <input type="checkbox" name="time" value={t.iso} checked={picked.has(t.iso)} onChange={() => toggle(t.iso)} className="sr-only" />
                      {t.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </details>
          );
        })}
      </div>
      {state?.error && <p className="notice notice-error" role="alert">{state.error}</p>}
      <div className="flex flex-col gap-2">
        <button className="btn btn-primary btn-lg self-start" disabled={!picked.size || pending}>
          {pending ? "Sending…" : picked.size ? `Send ${picked.size} time${picked.size === 1 ? "" : "s"} to ${artist}` : "Choose the times you’re free"}
        </button>
        <p className="text-label text-ink-2">The more you choose, the likelier one suits {artist}.</p>
      </div>
    </form>
  );
}

/** The artist picks one of the learner's times; one where either of them has another session is shown but can't be picked. */
export function PickTimeForm({ bookingId, choices, timezone }: { bookingId: string; choices: { iso: string; label: string; free: boolean }[]; timezone: string }) {
  const action = useMemo(() => pickFreeTimeAction.bind(null, bookingId), [bookingId]);
  const [state, formAction, pending] = useActionState<CancelState, FormData>(action, undefined);
  const [chosen, setChosen] = useState("");
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="timezone" value={timezone} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-small font-semibold text-ink">The learner’s free times</legend>
        {choices.map((c) => (
          <label
            key={c.iso}
            className={`card flex items-center gap-3 px-4 py-3 has-[:checked]:border-berry has-[:checked]:bg-berry-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-berry ${c.free ? "cursor-pointer" : "text-ink-2"}`}
          >
            <input type="radio" name="startsAt" value={c.iso} disabled={!c.free} checked={chosen === c.iso} onChange={() => setChosen(c.iso)} />
            <span className="text-body text-ink">{c.label}</span>
            {!c.free && <span className="ml-auto text-label text-ink-2">One of you has another session then</span>}
          </label>
        ))}
      </fieldset>
      {state?.error && <p className="notice notice-error" role="alert">{state.error}</p>}
      <button className="btn btn-primary self-start" disabled={!chosen || pending}>
        {pending ? "Moving it…" : "Move it to this time"}
      </button>
    </form>
  );
}

/** The artist's answer to a learner's request: Confirm (charges the learner's card) acts at once; Decline asks once more. */
export function AnswerForms({ bookingId, learner, declineConsequence }: { bookingId: string; learner: string; declineConsequence: string }) {
  const yes = useMemo(() => confirmRequest.bind(null, bookingId), [bookingId]);
  const no = useMemo(() => declineRequestAction.bind(null, bookingId), [bookingId]);
  const copy: Copy = { open: "Decline", openClass: "btn-secondary", question: `Decline ${learner}’s request?`, yes: "Yes, decline", pending: "Declining…", keep: "Go back" };
  return (
    <div className="flex flex-wrap items-start gap-3">
      <ActNow action={yes} label="Confirm session" pending="Confirming…" className="btn-primary" />
      <ConfirmForm action={no} copy={copy} consequence={declineConsequence} />
    </div>
  );
}
