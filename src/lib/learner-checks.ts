import "server-only";
import { one, run, parseJson } from "./db";
import {
  CHECKLIST_NOTE_MAX,
  CHECKLIST_VERSION,
  LEARNER_RECORDING_CHECKLIST,
  LEARNER_SESSION_CHECKLIST,
  LEARNER_TUTORIAL_CHECKLIST,
  type ChecklistItem,
} from "./checklist-items";
import { REPORT_HOURS } from "./booking-rules";
import { getPayment, type Payment } from "./payments";
import { canReport, reportDeadline, reportProblem } from "./problem-reports";

// ---------------------------------------------------------------------------------------------
// Learners' checklists (the user, 2026-12-12: "the learner should also receive a checklist that they complete after the
// session is done and they have 72h to report if something was missing or checklist items not complete. a checklist
// should also be sent to the learner after they purchase and they have 72h to complete and let us know if something is
// missing"). Sent after buying a tutorial (lib/payments.ts, and in the receipt email) and when a live session that took
// place ends (lib/bookings.ts); ticked on the receipt (/payments/[id]#check) within REPORT_HOURS. Everything ticked:
// kept, and nothing else changes (the artist is paid when the 72 hours are up, as always). Anything not ticked, with a
// few words on what was missing: a problem report (lib/problem-reports.ts), so the artist's pay waits for our team.
// ---------------------------------------------------------------------------------------------

type Result = { ok: true; reported: boolean } | { error: string };
export type LearnerCheck = { items: { id: string; text: string; ticked: boolean }[]; note: string | null; created_at: string };

export const learnerChecklist = (kind: "video" | "live", recorded = false): readonly ChecklistItem[] =>
  kind === "video" ? LEARNER_TUTORIAL_CHECKLIST : recorded ? LEARNER_RECORDING_CHECKLIST : LEARNER_SESSION_CHECKLIST;

/** A live session the learner wasn't at, so the artist recorded it for them (the user, 2026-12-13): its checklist is of the recording. */
export const isRecordedSession = async (p: Pick<Payment, "kind" | "ref_id">) =>
  p.kind === "live" && (await one<{ status: string }>("SELECT status FROM bookings WHERE id = ?", p.ref_id))?.status === "no_show_user";

/** What the learner sent for this payment. */
export async function learnerCheck(paymentId: string): Promise<LearnerCheck | null> {
  const row = await one<{ items: string; note: string | null; created_at: string }>("SELECT items, note, created_at FROM learner_checks WHERE payment_id = ?", paymentId);
  return row ? { items: parseJson<LearnerCheck["items"]>(row.items, []), note: row.note, created_at: row.created_at } : null;
}

/**
 * A payment with a checklist: a tutorial bought, or a live session that went ahead, with the learner or recorded for
 * them when they weren't there (the user, 2026-12-13).
 */
async function hasChecklist(p: Payment) {
  if (p.kind === "video") return true;
  if (p.kind !== "live") return false;
  const status = (await one<{ status: string }>("SELECT status FROM bookings WHERE id = ?", p.ref_id))?.status;
  return status === "completed" || status === "no_show_user";
}

/** Whether the learner can send this payment's checklist now: within its REPORT_HOURS, and not sent or reported yet. */
export async function canCheck(p: Payment, userId: string) {
  return await hasChecklist(p) && !await learnerCheck(p.id) && await canReport(p, userId);
}

/** Where a learner ticks this payment's checklist, and by when; null when there's none to tick now. */
export async function checkDue(paymentId: string | null | undefined, userId: string) {
  const p = paymentId ? await getPayment(paymentId) : null;
  if (!p || !await canCheck(p, userId)) return null;
  const until = await reportDeadline(p);
  return until ? { href: `/payments/${p.id}#check`, until } : null;
}

/**
 * The learner sends their checklist: `ticked`, the ids of what was true, and `note`, their words (needed when something
 * isn't ticked: what was missing or wrong). Anything not ticked is reported to our team as a problem.
 */
export async function sendLearnerCheck(paymentId: string, userId: string, ticked: string[], note: string): Promise<Result> {
  const p = await getPayment(paymentId);
  if (!p || p.user_id !== userId || (p.kind !== "video" && p.kind !== "live")) return { error: "We couldn’t find that payment." };
  if (await learnerCheck(p.id)) return { error: "You’ve sent this checklist already." };
  if (!await canCheck(p, userId)) {
    return { error: `A checklist can be sent for ${REPORT_HOURS} hours after you buy a tutorial, or after your session. For anything else, use Contact us.` };
  }
  const items = learnerChecklist(p.kind, await isRecordedSession(p));
  const set = new Set(ticked.filter((id) => items.some((i) => i.id === id)));
  const missed = items.filter((i) => !set.has(i.id));
  const words = note.replace(/\s+/g, " ").trim().slice(0, CHECKLIST_NOTE_MAX);
  if (missed.length && words.length < 10) return { error: "Tell us what was missing or wrong, in a sentence or two." };
  // Which video they checked: a look's video can be replaced later.
  const videoFile = p.kind === "video" ? ((await one<{ video_file: string | null }>("SELECT video_file FROM looks WHERE id = ?", p.ref_id))?.video_file ?? null) : null;
  const added = Number(
    (await run(
      "INSERT OR IGNORE INTO learner_checks (payment_id, user_id, kind, version, items, note, video_file) VALUES (?, ?, ?, ?, ?, ?, ?)",
      p.id, userId, p.kind, CHECKLIST_VERSION, JSON.stringify(items.map((i) => ({ id: i.id, text: i.text, ticked: set.has(i.id) }))), words || null, videoFile,
    )).changes,
  );
  if (!added) return { error: "You’ve sent this checklist already." };
  if (!missed.length) return { ok: true, reported: false };
  const reason = p.kind === "video" && !set.has("plays") ? "wont_play" : missed.every((i) => i.id === "else") ? "other" : "incomplete";
  const res = await reportProblem(p.id, userId, reason, words, missed.map((i) => i.text));
  if ("error" in res) {
    // Not reported (its time ran out meanwhile): not kept either, so the receipt says what happened.
    await run("DELETE FROM learner_checks WHERE payment_id = ?", p.id);
    return res;
  }
  return { ok: true, reported: true };
}
