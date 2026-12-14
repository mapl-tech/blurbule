"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useActionForm } from "./useActionForm";
import { ChecklistBoxes, useTicks } from "./Checklists";
import { clearSent, markSent } from "./FocusAfterSend";
import { sendLearnerChecklist, type ProblemState } from "@/app/actions/problem-report";
import { CHECKLIST_NOTE_MAX, LEARNER_RECORDING_CHECKLIST, LEARNER_SESSION_CHECKLIST, LEARNER_TUTORIAL_CHECKLIST } from "@/lib/checklist-items";

/**
 * A learner's checklist for a tutorial they bought or a session they had (lib/learner-checks.ts): they tick what was true.
 * Anything not ticked goes to our team as a problem, with their words on what was missing.
 */
export function LearnerCheckForm({ paymentId, kind, recorded = false }: { paymentId: string; kind: "video" | "live"; recorded?: boolean }) {
  const action = useMemo(() => sendLearnerChecklist.bind(null, paymentId), [paymentId]);
  const [state, onSubmit, pending] = useActionForm<ProblemState, FormData>(action, undefined);
  const [ticked, toggle] = useTicks();
  // A session the learner wasn't at is checked as its recording (the user, 2026-12-13).
  const items = kind === "video" ? LEARNER_TUTORIAL_CHECKLIST : recorded ? LEARNER_RECORDING_CHECKLIST : LEARNER_SESSION_CHECKLIST;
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
    </form>
  );
}
