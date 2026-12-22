"use server";

import { refresh } from "@/lib/refresh";
import { after } from "next/server";
import { requireUser } from "@/lib/auth";
import { reportProblem } from "@/lib/problem-reports";
import { sendLearnerCheck } from "@/lib/learner-checks";
import { releaseDuePayouts } from "@/lib/payouts";

export type ProblemState = { ok?: string; error?: string } | undefined;

/** A learner reports a problem with something they bought, from its receipt (lib/problem-reports.ts). */
export async function sendProblemReport(paymentId: string, _prev: ProblemState, formData: FormData): Promise<ProblemState> {
  const user = await requireUser(undefined, `/payments/${paymentId}`);
  const res = await reportProblem(paymentId, user.id, String(formData.get("reason") ?? ""), String(formData.get("details") ?? ""));
  if ("error" in res) return { error: res.error };
  refresh();
  return { ok: "Sent. Our team will look into it and get back to you as soon as we can." };
}

/** A learner's checklist for a tutorial they bought or a session they had (lib/learner-checks.ts), from its receipt. */
export async function sendLearnerChecklist(paymentId: string, _prev: ProblemState, formData: FormData): Promise<ProblemState> {
  const user = await requireUser(undefined, `/payments/${paymentId}`);
  const res = await sendLearnerCheck(paymentId, user.id, formData.getAll("item").map(String), String(formData.get("note") ?? ""));
  if ("error" in res) return { error: res.error };
  // Everything ticked: the artist's share is sent now, once this answer is on its way (the scheduled jobs send it
  // otherwise, within minutes).
  const artist = res.payNow;
  if (artist) after(() => releaseDuePayouts(artist).then(() => undefined, (err) => console.error("Couldn't send the payout after a checklist:", err)));
  refresh();
  return {
    ok: res.reported ? "Sent to our team. We’ll look into it and get back to you as soon as we can." : "Sent. Thank you!",
  };
}
