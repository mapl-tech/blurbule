"use server";

import { refresh } from "next/cache";
import { requireUser } from "@/lib/auth";
import { reportProblem } from "@/lib/problem-reports";
import { sendLearnerCheck } from "@/lib/learner-checks";

export type ProblemState = { ok?: string; error?: string } | undefined;

/** A learner reports a problem with something they bought, from its receipt (lib/problem-reports.ts). */
export async function sendProblemReport(paymentId: string, _prev: ProblemState, formData: FormData): Promise<ProblemState> {
  const user = await requireUser(undefined, `/payments/${paymentId}`);
  const res = await reportProblem(paymentId, user.id, String(formData.get("reason") ?? ""), String(formData.get("details") ?? ""));
  if ("error" in res) return { error: res.error };
  refresh();
  return { ok: "Sent. Our team will look into it and get back to you, usually within 2 working days." };
}

/** A learner's checklist for a tutorial they bought or a session they had (lib/learner-checks.ts), from its receipt. */
export async function sendLearnerChecklist(paymentId: string, _prev: ProblemState, formData: FormData): Promise<ProblemState> {
  const user = await requireUser(undefined, `/payments/${paymentId}`);
  const res = await sendLearnerCheck(paymentId, user.id, formData.getAll("item").map(String), String(formData.get("note") ?? ""));
  if ("error" in res) return { error: res.error };
  refresh();
  return {
    ok: res.reported ? "Sent to our team. We’ll look into it and get back to you, usually within 2 working days." : "Sent. Thank you!",
  };
}
