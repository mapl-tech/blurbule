"use server";

import { requireUser } from "@/lib/auth";
import { fileReport, reportTarget } from "@/lib/moderation";
import { isReportReason } from "@/lib/report-reasons";

export type ReportState = { error?: string; fieldErrors?: Record<string, string>; sent?: boolean } | undefined;

/** A report of a look or an artist (lib/moderation.ts), from someone signed in. */
export async function sendReport(q: { look?: string; artist?: string }, _prev: ReportState, formData: FormData): Promise<ReportState> {
  const user = await requireUser();
  const target = await reportTarget(user.id, q);
  if (!target) return { error: "This can’t be reported any more: it may already have been taken down." };
  const reason = formData.get("reason");
  if (!isReportReason(reason)) return { fieldErrors: { reason: "Choose what’s wrong." } };
  const problem = await fileReport(user.id, target, reason, String(formData.get("details") ?? ""));
  if (problem) return problem.startsWith("Tell us") ? { fieldErrors: { details: problem } } : { error: problem };
  return { sent: true };
}
