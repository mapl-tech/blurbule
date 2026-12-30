"use client";

import { useMemo, useState } from "react";
import { useActionForm } from "./useActionForm";
import { readyForSession, sendSessionChecklist, tickTutorialChecklist, type ChecklistState } from "@/app/actions/checklists";
import { VIDEO_CHECK_WORDS } from "@/lib/look-editor-words";
import { CHECKLIST_NOTE_MAX, sessionAfterChecklist, tutorialChecklist, type ChecklistItem } from "@/lib/checklist-items";

// The artists' checklists (lib/checklists.ts): their tutorial's video, being ready for a live session, and what they did
// in it. The items are in lib/checklist-items.ts.

function Status({ state }: { state: ChecklistState }) {
  if (state?.error) return <p className="notice notice-error" role="alert">{state.error}</p>;
  if (state?.ok) return <p className="notice notice-success" role="status">{state.ok}</p>;
  return null;
}

/** Which items are ticked, by id. */
export function useTicks() {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string, on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return [ticked, toggle] as const;
}

/** One box for each item; a form sends the ticked ones as "item". */
export function ChecklistBoxes({
  items,
  ticked,
  onToggle,
  disabled = false,
}: {
  items: readonly ChecklistItem[];
  ticked: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    // On a touchscreen each row is at least 44px tall, 8px apart, so a thumb can't tick the line next to it.
    <ul role="list" className="flex flex-col gap-3 pointer-coarse:gap-2">
      {items.map((i) => (
        <li key={i.id}>
          <label className="flex cursor-pointer gap-3 text-small text-ink has-[:disabled]:cursor-not-allowed pointer-coarse:min-h-11 pointer-coarse:py-2.5">
            <input
              type="checkbox"
              name="item"
              value={i.id}
              checked={ticked.has(i.id)}
              disabled={disabled}
              onChange={(e) => onToggle(i.id, e.target.checked)}
              className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]"
            />
            <span>{i.text}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/**
 * Ticks off a look's video as it is now: to publish the look, or for a look on sale since before checklists began.
 * `kind`: what the look covers, which the checklist names (lib/look-kinds.ts).
 */
export function TutorialChecklistForm({ lookId, kind }: { lookId: string; kind?: string | null }) {
  const action = useMemo(() => tickTutorialChecklist.bind(null, lookId), [lookId]);
  const [state, onSubmit, pending] = useActionForm<ChecklistState, FormData>(action, undefined);
  const [ticked, toggle] = useTicks();
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <fieldset>
        <legend className="sr-only">{VIDEO_CHECK_WORDS.legend}</legend>
        <ChecklistBoxes items={tutorialChecklist(kind)} ticked={ticked} onToggle={toggle} />
      </fieldset>
      <Status state={state} />
      <button className="btn btn-primary self-start" disabled={pending}>
        {pending ? VIDEO_CHECK_WORDS.saving : VIDEO_CHECK_WORDS.confirm}
      </button>
    </form>
  );
}

/** The artist has read the before-session checklist (shown above it) and is ready: they can join once the room opens. */
export function SessionReadyForm({ bookingId }: { bookingId: string }) {
  const action = useMemo(() => readyForSession.bind(null, bookingId), [bookingId]);
  const [state, onSubmit, pending] = useActionForm<ChecklistState, FormData>(action, undefined);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <label className="flex cursor-pointer gap-3">
        <input type="checkbox" name="ready" required className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
        <span className="text-small text-ink">I’ve read this, and I’ll do all of it in the session.</span>
      </label>
      <Status state={state} />
      <button className="btn btn-primary self-start" disabled={pending}>
        {pending ? "Saving…" : "I’m ready"}
      </button>
    </form>
  );
}

/** What the artist did in a session, ticked off, with a note on anything they didn't tick. Their pay waits for it. */
export function SessionAfterForm({
  bookingId,
  recorded = false,
  lookKind = null,
}: {
  bookingId: string;
  recorded?: boolean;
  /** The kind of look booked, which its 'complete' line names (lib/checklist-items.ts sessionAfterChecklist). */
  lookKind?: string | null;
}) {
  const action = useMemo(() => sendSessionChecklist.bind(null, bookingId), [bookingId]);
  const [state, onSubmit, pending] = useActionForm<ChecklistState, FormData>(action, undefined);
  const [ticked, toggle] = useTicks();
  // Recorded for a learner who wasn't there (the user, 2026-12-13): no questions to answer.
  const items = useMemo(() => sessionAfterChecklist(lookKind, recorded), [lookKind, recorded]);
  const missed = items.some((i) => !ticked.has(i.id));
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
      <fieldset>
        <legend className="sr-only">What you did in the session</legend>
        <ChecklistBoxes items={items} ticked={ticked} onToggle={toggle} />
      </fieldset>
      <div>
        <label htmlFor="after-note" className="field-label">
          {missed ? "What happened with the ones you didn’t tick?" : "Anything to add? (optional)"}
        </label>
        <textarea
          id="after-note"
          name="note"
          rows={3}
          maxLength={CHECKLIST_NOTE_MAX}
          required={missed}
          minLength={missed ? 10 : undefined}
          className="input"
          aria-describedby="after-note-hint"
        />
        <p id="after-note-hint" className="field-hint">
          Only our team reads this.
        </p>
      </div>
      <Status state={state} />
      <button className="btn btn-primary self-start" disabled={pending}>
        {pending ? "Sending…" : "Send"}
      </button>
    </form>
  );
}
