"use client";

import { useActionForm } from "./useActionForm";
import { sayFixed, type FixState } from "@/app/actions/fixes";

/** "It's fixed": the artist tells our team a tutorial they were asked to fix is ready to check (lib/fixes.ts). */
export function FixReadyForm({ lookId }: { lookId: string }) {
  const [state, onSubmit, pending] = useActionForm<FixState, FormData>(sayFixed.bind(null, lookId), undefined);
  if (state?.ok) {
    return (
      <p className="notice notice-success mt-5" role="status">
        Thanks. Our team will check it and let you know.
      </p>
    );
  }
  return (
    <form onSubmit={onSubmit} className="mt-5 flex flex-col gap-4" noValidate>
      <div>
        <label htmlFor="fix-note" className="field-label">
          Anything to tell our team? (optional)
        </label>
        <p id="fix-note-hint" className="field-hint !mt-0 mb-2">
          If it didn’t need a new video, tell us why.
        </p>
        <textarea id="fix-note" name="note" rows={3} maxLength={600} className="input" aria-describedby="fix-note-hint" />
      </div>
      {state?.error && (
        <p className="notice notice-error" role="alert">
          {state.error}
        </p>
      )}
      <button className="btn btn-primary self-start" disabled={pending}>
        {pending ? "Sending…" : "Tell us it’s fixed"}
      </button>
    </form>
  );
}
