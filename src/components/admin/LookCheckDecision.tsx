"use client";

import { useState } from "react";
import { useActionForm } from "@/components/useActionForm";
import { decideLookCheck, type PersonActionState } from "@/app/actions/admin";

/**
 * Our team's decision on a tutorial check its artist paid for (lib/look-checks.ts; the user, 2026-12-17): the checklist
 * learners tick after buying a tutorial, ticked here while watching it, and a note for the artist. Every item ticked
 * passes it, for the Verified badge; otherwise the artist is told what wasn't met, with the note, and can ask for it
 * again, free. `video`: the video watched, so a new one uploaded meanwhile isn't passed unseen.
 */
export function LookCheckDecision({ checkId, video, items }: { checkId: string; video: string; items: readonly { id: string; text: string }[] }) {
  const [state, onSubmit, pending] = useActionForm<PersonActionState, FormData>(decideLookCheck.bind(null, checkId), undefined);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const all = items.every((i) => ticked.has(i.id));
  const toggle = (id: string, on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <input type="hidden" name="video" value={video} />
      <fieldset>
        <legend className="text-label font-semibold text-ink">Tick each item the tutorial meets</legend>
        <ul role="list" className="mt-3 flex flex-col gap-2.5">
          {items.map((i) => (
            <li key={i.id}>
              <label className="flex cursor-pointer gap-3 text-small text-ink pointer-coarse:min-h-11 pointer-coarse:py-2.5">
                <input
                  type="checkbox"
                  name="item"
                  value={i.id}
                  checked={ticked.has(i.id)}
                  onChange={(e) => toggle(i.id, e.target.checked)}
                  className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]"
                />
                <span>{i.text}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="check-note" className="text-label font-semibold text-ink">
          Note to the artist
        </label>
        <textarea id="check-note" name="note" rows={3} maxLength={1000} className="input min-h-[88px] text-small" aria-describedby="check-note-hint" />
        <p id="check-note-hint" className="text-tag text-ink-2">
          Sent with your decision. Say what to change in a few plain words: it’s needed when “Nothing else was wrong” isn’t ticked.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button name="decision" value="pass" disabled={pending || !all} className="btn btn-primary btn-sm">
          Pass it: Verified badge
        </button>
        <button name="decision" value="changes" disabled={pending || all} className="btn btn-secondary btn-sm">
          Ask for changes
        </button>
        {!all && <span className="text-tag text-ink-2">Tick every item to pass it.</span>}
      </div>
      {state && (
        <p role={state.error ? "alert" : "status"} className={`text-small font-semibold ${state.error ? "text-danger" : "text-ink"}`}>
          {state.error ?? state.ok}
        </p>
      )}
    </form>
  );
}
