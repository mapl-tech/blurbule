"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useActionForm } from "./useActionForm";
import { ChecklistBoxes, useTicks } from "./Checklists";
import { clearSent, markSent } from "./FocusAfterSend";
import { sendLearnerChecklist, type ProblemState } from "@/app/actions/problem-report";
import { CHECKLIST_NOTE_MAX, learnerSessionChecklist, learnerTutorialChecklist } from "@/lib/checklist-items";

/**
 * A learner's checklist for a tutorial they bought or a session they had (lib/learner-checks.ts): they tick what was true.
 * Anything not ticked goes to our team as a problem, with their words on what was missing.
 */
export function LearnerCheckForm({
  paymentId,
  kind,
  recorded = false,
  lookKind = null,
}: {
  paymentId: string;
  kind: "video" | "live";
  recorded?: boolean;
  /** The kind of look bought or booked, which its 'complete' line names (lib/checklist-items.ts learnerTutorialChecklist). */
  lookKind?: string | null;
}) {
  const action = useMemo(() => sendLearnerChecklist.bind(null, paymentId), [paymentId]);
  const [state, onSubmit, pending] = useActionForm<ProblemState, FormData>(action, undefined);
  const [ticked, toggle] = useTicks();
  // A session the learner wasn't at is checked as its recording (the user, 2026-12-13).
  const items = useMemo(
    () => (kind === "video" ? learnerTutorialChecklist(lookKind) : learnerSessionChecklist(lookKind, recorded)),
    [kind, recorded, lookKind],
  );
  const missed = items.some((i) => !ticked.has(i.id));
  // Until they tick something or start telling us what was wrong, it's a checklist like any other; from then on, if any
  // aren't ticked, the button says where it's going. (An untouched form can't be sent: the note is needed.)
  const [writing, setWriting] = useState(false);
  const toTeam = missed && (ticked.size > 0 || writing);
  // What they sent takes the focus when it replaces this form (FocusAfterSend); an error keeps the form here.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    markSent(paymentId);
    onSubmit(e);
  };
  useEffect(() => {
    if (state?.error) clearSent();
  }, [state]);
  if (state?.ok) {
    return (
      <p className="notice notice-success" role="status">
        {state.ok}
      </p>
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <fieldset>
        <legend className="sr-only">{kind === "video" ? "What was true about your tutorial" : "What was true about your session"}</legend>
        <ChecklistBoxes items={items} ticked={ticked} onToggle={toggle} />
      </fieldset>
      <div>
        <label htmlFor="check-note" className="field-label">
          {missed ? "If one isn’t true, tell us what was missing or wrong" : "Anything to add? (optional)"}
        </label>
        <textarea
          id="check-note"
          name="note"
          rows={3}
          maxLength={CHECKLIST_NOTE_MAX}
          required={missed}
          minLength={missed ? 10 : undefined}
          onChange={(e) => setWriting(e.target.value.trim().length > 0)}
          className="input"
          aria-describedby="check-note-hint"
        />
        <p id="check-note-hint" className="field-hint">
          {missed
            ? "Anything you don’t tick goes to our team, and the artist isn’t paid for it until we’ve looked into it."
            : "Only our team reads this."}
        </p>
      </div>
      {state?.error && (
        <p className="notice notice-error" role="alert">
          {state.error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "Sending…" : toTeam ? "Send to our team" : "Send checklist"}
        </button>
        <p className="text-small text-ink-2 tabular-nums">
          {ticked.size} of {items.length} ticked
        </p>
      </div>
      {/* The checklist is the learner's say on it (the user, 2026-12-17): everything ticked pays the artist, and closes it; so
          does its time running out ("if they dont respond in 72h, it is assumed there were no problems"). */}
      {!toTeam && (
        <p className="-mt-2 text-small text-ink-2">
          When you send it with everything ticked, or if you don’t send it in time, the artist is paid, and you can’t report a problem with this{" "}
          {kind === "video" ? "tutorial" : "session"} later.
        </p>
      )}
    </form>
  );
}
