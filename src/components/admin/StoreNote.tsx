"use client";

import { useActionState, useId } from "react";
import { saveStoreNote, type StoreNoteState } from "@/app/actions/admin";

/**
 * Our team's note on a store, written straight into the Affiliates table (the user, 2026-12-13): where getting its code
 * stands, like "Applied 14 Dec, waiting". Save keeps it, and so does Enter (a note is one line); saving it empty clears it.
 */
export function StoreNote({ store, label, note, max }: { store: string; label: string; note: string; max: number }) {
  const [state, action, pending] = useActionState<StoreNoteState, FormData>(saveStoreNote.bind(null, store), undefined);
  const id = useId();
  return (
    <form action={action} className="flex flex-col gap-1">
      <label htmlFor={`${id}-note`} className="sr-only">
        Note on {label}
      </label>
      <div className="flex items-start gap-2">
        <textarea
          id={`${id}-note`}
          name="note"
          rows={2}
          maxLength={max}
          defaultValue={note}
          placeholder="Add a note"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          className="input min-h-11 max-h-40 min-w-0 flex-1 resize-none px-3 py-2 text-small field-sizing-content"
        />
        <button disabled={pending} className="btn btn-secondary btn-sm shrink-0">
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
      {state && (
        <p role={state.error ? "alert" : "status"} className={`text-tag ${state.error ? "font-semibold text-danger" : "text-ink-2"}`}>
          {state.error ?? state.ok}
        </p>
      )}
    </form>
  );
}
