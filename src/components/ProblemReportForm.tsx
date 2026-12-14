"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useActionForm } from "./useActionForm";
import { clearSent, markSent } from "./FocusAfterSend";
import { sendProblemReport, type ProblemState } from "@/app/actions/problem-report";
import { PROBLEM_REASONS } from "@/lib/problem-reasons";

/** What went wrong with something a learner bought: a reason, and a few words (needed for "something else"). */
export function ProblemReportForm({ paymentId, kind }: { paymentId: string; kind: "video" | "live" }) {
  const action = useMemo(() => sendProblemReport.bind(null, paymentId), [paymentId]);
  const [state, onSubmit, pending] = useActionForm<ProblemState, FormData>(action, undefined);
  const [reason, setReason] = useState("");
  // What they reported takes the focus when it replaces this form (FocusAfterSend); an error keeps the form here.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    markSent(paymentId);
    onSubmit(e);
  };
  useEffect(() => {
    if (state?.error) clearSent();
  }, [state]);
  if (state?.ok) return <p className="notice notice-success" role="status">{state.ok}</p>;
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="field-label">What went wrong?</legend>
        {PROBLEM_REASONS[kind].map(([value, label]) => (
          <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 text-ink">
            <input type="radio" name="reason" value={value} checked={reason === value} onChange={() => setReason(value)} className="size-5 shrink-0 accent-[var(--berry)]" />
            {label}
          </label>
        ))}
      </fieldset>
      <div>
        <label htmlFor="problem-details" className="field-label">
          {reason === "other" ? "Tell us what happened" : "Anything to add? (optional)"}
        </label>
        <textarea id="problem-details" name="details" maxLength={1000} required={reason === "other"} minLength={reason === "other" ? 10 : undefined} className="input" />
      </div>
      {state?.error && <p className="notice notice-error" role="alert">{state.error}</p>}
      <button className="btn btn-primary self-start" disabled={pending || !reason}>
        {pending ? "Sending…" : "Send report"}
      </button>
    </form>
  );
}
