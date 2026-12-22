"use client";

import { useActionState, useId, useState } from "react";
import { actOnListing, removeFacePhoto, setSuspended, setVerifiedBadge, type PersonActionState } from "@/app/actions/admin";

/** What happened after a form was sent: done, or what to fix. */
function Outcome({ state }: { state: PersonActionState }) {
  if (!state) return null;
  return (
    <p role={state.error ? "alert" : "status"} className={`text-small font-semibold ${state.error ? "text-danger" : "text-ink"}`}>
      {state.error ?? state.ok}
    </p>
  );
}

/** The note the person is sent by email, saying why. */
function NoteField({ id, label = "Note to them (sent by email)" }: { id: string; label?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label font-semibold text-ink">
        {label}
      </label>
      <textarea id={id} name="note" required rows={2} maxLength={600} className="input min-h-[72px] text-small" />
    </div>
  );
}

/** Suspend an account with a note, or lift the suspension. */
export function SuspendForm({ userId, suspended }: { userId: string; suspended: boolean }) {
  const [state, action, pending] = useActionState(setSuspended.bind(null, userId, !suspended), undefined);
  const id = useId();
  return (
    <form action={action} className="flex flex-col gap-3">
      {!suspended && <NoteField id={`${id}-note`} />}
      <div className="flex flex-wrap items-center gap-3">
        {/* Taking something away is in the danger style, as on the rest of the site (deleting a look, cancelling a session),
            not the main-action gradient (design review, 2026-12-19). */}
        <button disabled={pending} className={`btn btn-sm ${suspended ? "btn-secondary" : "btn-danger"}`}>
          {suspended ? "Lift the suspension" : "Suspend the account"}
        </button>
        <Outcome state={state} />
      </div>
    </form>
  );
}

export type ListingChoice = { value: "takedown" | "putback" | "hold" | "unhold" | "hide" | "show" | "delete" | "removeall"; label: string };
const NEEDS_NOTE = new Set(["takedown", "hold", "hide", "delete", "removeall"]);

/** What can be done to one tutorial now: choose, add the note the artist gets, confirm a delete. */
export function ListingForm({ lookId, choices }: { lookId: string; choices: ListingChoice[] }) {
  const [state, action, pending] = useActionState(actOnListing.bind(null, lookId), undefined);
  const [what, setWhat] = useState<string>(choices[0]?.value ?? "");
  const id = useId();
  if (!choices.length) return null;
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-do`} className="text-label font-semibold text-ink">
          What to do
        </label>
        <select id={`${id}-do`} name="do" value={what} onChange={(e) => setWhat(e.target.value)} className="input text-small">
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </div>
      {NEEDS_NOTE.has(what) && <NoteField id={`${id}-note`} label="Note to the artist (sent by email)" />}
      {what === "delete" && (
        <label className="flex cursor-pointer items-start gap-2.5 text-small text-ink">
          <input type="checkbox" name="confirm" value="yes" required className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
          Delete the tutorial, its photos and its video for good. This can’t be undone.
        </label>
      )}
      {what === "removeall" && (
        <label className="flex cursor-pointer items-start gap-2.5 text-small text-ink">
          <input type="checkbox" name="confirm" value="yes" required className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
          Take it down and refund every buyer in full: none of them can watch it any more, and the refunds are the
          artist’s to pay, with the card processing fee on each sale. This can’t be undone.
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} className={`btn btn-sm ${what === "delete" || what === "removeall" ? "btn-danger" : "btn-secondary"}`}>
          {choices.find((c) => c.value === what)?.label ?? "Do it"}
        </button>
        <Outcome state={state} />
      </div>
    </form>
  );
}

/** Delete their face photo (both their profiles share it), with a note, so they take a new one. */
export function FacePhotoForm({ userId, learns, teaches }: { userId: string; learns: boolean; teaches: boolean }) {
  const [state, action, pending] = useActionState(removeFacePhoto.bind(null, userId), undefined);
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => setOpen(true)} className="btn btn-secondary btn-sm">
          Delete this photo…
        </button>
        <Outcome state={state} />
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-3">
      <NoteField id={`${id}-note`} />
      <label className="flex cursor-pointer items-start gap-2.5 text-small text-ink">
        <input type="checkbox" name="confirm" value="yes" required className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
        {learns && teaches
          ? "Delete it from both their profiles: they see no matches, and learners can’t find them, until they take a new one."
          : learns
            ? "Delete it: they see no matches until they take a new one."
            : "Delete it: learners can’t find them until they take a new one."}
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} className="btn btn-danger btn-sm">
          Delete the face photo
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn btn-ghost btn-sm">
          Keep it
        </button>
        <Outcome state={state} />
      </div>
    </form>
  );
}

/**
 * Remove a tutorial's Verified badge, with why (for the activity log: nobody is emailed), or put back one our team
 * removed (the user, 2026-12-13). `open`: the form shows at once, inside a fold that's already open, rather than
 * behind a button.
 */
export function BadgeForm({ lookId, removed, open: startOpen = false }: { lookId: string; removed: boolean; open?: boolean }) {
  const [state, action, pending] = useActionState(setVerifiedBadge.bind(null, lookId), undefined);
  const [open, setOpen] = useState(startOpen);
  const id = useId();
  if (removed) {
    return (
      <form action={action} className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="do" value="restore" />
        <button disabled={pending} className="btn btn-secondary btn-sm">
          Put it back
        </button>
        <Outcome state={state} />
      </form>
    );
  }
  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => setOpen(true)} className="btn btn-secondary btn-sm">
          Remove it…
        </button>
        <Outcome state={state} />
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="do" value="remove" />
      <NoteField id={`${id}-note`} label="Why (for the activity log; nobody is emailed)" />
      <p className="-mt-1.5 text-tag text-ink-2">It stays off this video until you put it back. A new video can earn it again.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} className="btn btn-danger btn-sm">
          Remove it
        </button>
        {!startOpen && (
          <button type="button" onClick={() => setOpen(false)} className="btn btn-ghost btn-sm">
            Keep it
          </button>
        )}
        <Outcome state={state} />
      </div>
    </form>
  );
}
