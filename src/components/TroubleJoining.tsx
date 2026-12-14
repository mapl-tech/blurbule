"use client";

import { useActionState, useMemo } from "react";
import { sendTroubleJoining, type TroubleState } from "@/app/actions/contact";

/**
 * Trouble joining a live session (the user, 2026-12-13): a short message to our team, straight from the session's page,
 * with the session's details. Folded away until it's needed; the room links here (#trouble) and opens it.
 */
export function TroubleJoining({ bookingId, other, open = false }: { bookingId: string; other: string; open?: boolean }) {
  const action = useMemo(() => sendTroubleJoining.bind(null, bookingId), [bookingId]);
  const [state, formAction, pending] = useActionState<TroubleState, FormData>(action, undefined);
  return (
    <details id="trouble" className="scroll-mt-24" open={open || undefined}>
      <summary className="link cursor-pointer self-start text-small font-semibold">Trouble joining? Tell us</summary>
      {state?.sent ? (
        <p className="notice notice-success mt-3" role="status">
          {state.sent}
        </p>
      ) : (
        <form action={formAction} className="mt-3 flex flex-col gap-3">
          <label htmlFor="trouble-message" className="field-label">
            What’s happening?
          </label>
          <p id="trouble-hint" className="field-hint -mt-2">
            It goes straight to our team, with this session’s details.
          </p>
          <textarea
            id="trouble-message"
            name="message"
            required
            minLength={10}
            maxLength={4000}
            rows={3}
            className="input"
            aria-describedby="trouble-hint"
            placeholder={`For example: the Join button does nothing, or I can’t hear ${other}.`}
          />
          <button className="btn btn-secondary self-start" disabled={pending}>
            {pending ? "Sending…" : "Send to our team"}
          </button>
          {state?.error && (
            <p className="notice notice-error" role="alert">
              {state.error}
            </p>
          )}
        </form>
      )}
    </details>
  );
}
