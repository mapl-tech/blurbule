"use client";

import Link from "next/link";
import { useState } from "react";
import { useActionForm } from "./useActionForm";
import { sendReport, type ReportState } from "@/app/actions/report";
import { DETAILS_NEEDED, REPORT_DETAILS_MAX, REPORT_REASONS, reasonHint, reasonsFor, type ReportReason, type ReportTargetKind } from "@/lib/report-reasons";

/**
 * Reporting a look or an artist: what's wrong, as many reasons as fit (the user, 2026-12-17: "the options ... should
 * work collectively"), and anything that helps our team look into it.
 */
export function ReportForm({ kind, look, artist, backHref, backLabel }: { kind: ReportTargetKind; look?: string; artist?: string; backHref: string; backLabel: string }) {
  const [state, action, pending] = useActionForm<ReportState, FormData>(sendReport.bind(null, { look, artist }), undefined);
  const [reasons, setReasons] = useState<readonly ReportReason[]>([]);
  // An error stays until the person changes what it was about, then goes until they send again.
  const [answered, setAnswered] = useState(state);
  const [fixed, setFixed] = useState<{ reason?: boolean; details?: boolean }>({});
  if (answered !== state) {
    setAnswered(state);
    setFixed({});
  }
  const fe = { reason: fixed.reason ? undefined : state?.fieldErrors?.reason, details: fixed.details ? undefined : state?.fieldErrors?.details };
  const needsDetails = reasons.some((r) => DETAILS_NEEDED.includes(r));
  const copied = reasons.includes("copyright");

  if (state?.sent) {
    return (
      <div className="flex flex-col items-start gap-5" role="status">
        <div className="notice notice-success">
          <p className="font-semibold">Thanks for telling us</p>
          <p className="mt-1">Our team will look into it. We’ll only get in touch if we need to, and we never tell the artist who reported {kind === "look" ? "it" : "them"}.</p>
        </div>
        <Link href={backHref} className="btn btn-secondary">
          {backLabel}
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={action} className="flex flex-col gap-8" noValidate>
      <fieldset aria-describedby={fe.reason ? "reason-hint reason-err" : "reason-hint"}>
        <legend className="field-label">What’s wrong?</legend>
        <p id="reason-hint" className="field-hint !mt-0">
          Choose all that apply.
        </p>
        <div className="mt-3 grid gap-2">
          {reasonsFor(kind).map((r) => (
            <label
              key={r}
              className="card flex cursor-pointer items-start gap-3 p-4 has-[:checked]:border-berry has-[:checked]:bg-berry-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-berry"
            >
              <input
                type="checkbox"
                name="reason"
                value={r}
                checked={reasons.includes(r)}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  setReasons((now) => (on ? [...now, r] : now.filter((x) => x !== r)));
                  setFixed({ reason: true, details: true });
                }}
                className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]"
              />
              <span>
                <span className="block font-semibold text-ink">{REPORT_REASONS[r].label}</span>
                {reasonHint(r) && <span className="mt-0.5 block text-small text-ink-2">{reasonHint(r)}</span>}
              </span>
            </label>
          ))}
        </div>
        {fe.reason && (
          <p id="reason-err" className="mt-2 text-label text-danger" role="alert">
            {fe.reason}
          </p>
        )}
      </fieldset>
      <div>
        <label htmlFor="r-details" className="field-label">
          Tell us more{needsDetails ? "" : " (optional)"}
        </label>
        <p id="r-details-hint" className="field-hint !mt-0 mb-2">
          {copied
            ? "Whose work is it, and where’s the original? A link is best. And any extra information that could help our investigation."
            : "Any extra information that could help our investigation."}
        </p>
        <textarea
          id="r-details"
          name="details"
          rows={5}
          maxLength={REPORT_DETAILS_MAX}
          className="input"
          aria-invalid={!!fe.details}
          aria-describedby={fe.details ? "r-details-hint details-err" : "r-details-hint"}
          onInput={() => fe.details && setFixed((f) => ({ ...f, details: true }))}
        />
        {fe.details && (
          <p id="details-err" className="mt-1.5 text-label text-danger" role="alert">
            {fe.details}
          </p>
        )}
        {copied && (
          <p className="field-hint">
            Sending a formal copyright notice?{" "}
            <Link href="/terms#reporting-content" className="link font-semibold">
              See what it needs
            </Link>
          </p>
        )}
      </div>
      {state?.error && (
        <p className="notice notice-error" role="alert">
          {state.error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <button className="btn btn-primary btn-lg" disabled={pending}>
          {pending ? "Sending…" : "Send report"}
        </button>
        <Link href={backHref} className="btn btn-ghost">
          Cancel
        </Link>
      </div>
    </form>
  );
}
