"use server";

import { requireUser } from "@/lib/auth";
import { fileReport, reportTarget } from "@/lib/moderation";
import { isReportReason } from "@/lib/report-reasons";
import { asTyped } from "@/lib/form-text";

export type ReportState = { error?: string; fieldErrors?: Record<string, string>; sent?: boolean } | undefined;

/** A report of a look or an artist (lib/moderation.ts), with one reason or several, from someone signed in. */
export async function sendReport(q: { look?: string; artist?: string }, _prev: ReportState, formData: FormData): Promise<ReportState> {
  const user = await requireUser();
  const target = await reportTarget(user.id, q);
  if (!target) return { error: "This can’t be reported any more: it may already have been taken down." };
  // One or more boxes ticked (components/ReportForm.tsx).
  const reasons = formData.getAll("reason").filter(isReportReason);
  if (!reasons.length) return { fieldErrors: { reason: "Choose what’s wrong." } };
  const problem = await fileReport(user.id, target, reasons, asTyped(String(formData.get("details") ?? "")));
  if (problem) return problem.startsWith("Tell us") ? { fieldErrors: { details: problem } } : { error: problem };
  return { sent: true };
}
