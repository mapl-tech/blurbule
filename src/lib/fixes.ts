import "server-only";
import { all, one, run, newId, nowIso } from "./db";
import { FIX_HOURS } from "./booking-rules";
import { notifyPayout } from "./notifications";
import { mailTeamAlert } from "./mails";
import { getPayment } from "./payments";
import { videoJobState } from "./video-jobs";

// ---------------------------------------------------------------------------------------------
// Fixes (the user, 2026-12-12). When a learner reports a tutorial as incomplete, or not what its page described, or
// their bank disputes it for that, our team can give the artist FIX_HOURS to put it right: upload a new video (every
// buyer gets it) and tell us it's ready, or tell us why it was right all along. Our team checks it. With no answer in
// time, nothing happens by itself (the user, 2026-12-13: "the site should not make decisions by itself"): the report,
// or the dispute once the bank has decided, waits for our team, who are reminded until they've decided it
// (problem-reports.expireReportFixes, disputes.ts, team-reminders.ts). Ruled the artist's: a report is refunded and the
// artist isn't paid for the sale; a dispute the bank took the money for is theirs to pay in full. Both owe the card
// payment's cost, charged to their saved card.
// ---------------------------------------------------------------------------------------------

export type FixRequest = {
  id: string;
  look_id: string;
  payment_id: string;
  report_id: string | null;
  dispute_id: string | null;
  note: string;
  asked_by: string | null;
  asked_at: string;
  due_at: string;
  ready_at: string | null;
  ready_note: string | null;
  new_video: number;
  outcome: "fixed" | "not_fixed" | "missed" | null;
  closed_at: string | null;
};

type Result = { ok: true } | { error: string };

/** Our team's words, tidied: one line, a full stop at the end, at most `max` characters. */
export const tidyNote = (text: string, max = 600) => {
  const t = text.replace(/\s+/g, " ").trim().slice(0, max);
  return t && !/[.!?]$/.test(t) ? `${t}.` : t;
};

const firstName = async (userId: string, fallback: string) => (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", userId))?.name ?? fallback;

export const fixForReport = async (reportId: string) => await one<FixRequest>("SELECT * FROM fix_requests WHERE report_id = ?", reportId);
export const fixForDispute = async (disputeId: string) => await one<FixRequest>("SELECT * FROM fix_requests WHERE dispute_id = ?", disputeId);

/** Where a fix stands: waiting for the artist, waiting for our team to check it, or done with. */
export const fixStage = (f: FixRequest | undefined) => (!f ? null : f.closed_at ? "closed" : f.ready_at ? "checking" : "fixing");

/** The fixes still open on one of an artist's looks, soonest due first, for its page in the studio. */
export async function openFixesForLook(lookId: string, artistId: string) {
  return await all<FixRequest & { learner: string; dispute: number }>(
    `SELECT f.*, u.display_name AS learner, f.dispute_id IS NOT NULL AS dispute
       FROM fix_requests f JOIN payments p ON p.id = f.payment_id JOIN users u ON u.id = p.user_id
      WHERE f.look_id = ? AND p.expert_id = ? AND f.closed_at IS NULL
      ORDER BY f.due_at`,
    lookId,
    artistId,
  );
}

/**
 * Gives the artist FIX_HOURS to fix the tutorial a report or a dispute is about, with `note`: what's wrong. They're
 * told what happens if they don't, and so is the learner (who may be waiting on their bank, for a dispute).
 */
export async function requestFix(f: { paymentId: string; reportId?: string; disputeId?: string; adminId: string; note: string }): Promise<Result> {
  const p = await getPayment(f.paymentId);
  if (!p || p.kind !== "video") return { error: "Only a tutorial can be fixed." };
  const text = tidyNote(f.note);
  if (text.length < 10) return { error: "Tell the artist what to fix, in a sentence or two." };
  if ((f.reportId && await fixForReport(f.reportId)) || (f.disputeId && await fixForDispute(f.disputeId))) return { error: "The artist has already been asked to fix it." };
  const now = new Date();
  const due = new Date(now.getTime() + FIX_HOURS * 3_600_000).toISOString();
  const added = Number(
    (await run(
      `INSERT OR IGNORE INTO fix_requests (id, look_id, payment_id, report_id, dispute_id, note, asked_by, asked_at, due_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newId(), p.ref_id, p.id, f.reportId ?? null, f.disputeId ?? null, text, f.adminId, now.toISOString(), due,
    )).changes,
  );
  if (!added) return { error: "The artist has already been asked to fix it." };
  const title = (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title ?? "your tutorial";
  const learner = await firstName(p.user_id, "The learner");
  const artist = await firstName(p.expert_id, "The artist");
  const ifNot = f.disputeId
    ? `If you don’t, and their bank takes the money back, you owe everything Blurbule loses: what you were paid for the sale, the card processing fee and the bank’s fees, plus any applicable taxes, charged to your card.`
    : `If you don’t, our team decides what happens. If ${learner} is refunded, you aren’t paid for this sale, and you owe the card processing fee, plus any applicable taxes.`;
  await Promise.all([
    notifyPayout(p.expert_id, {
      title: `Please fix “${title}” within ${FIX_HOURS} hours`,
      body: `${f.disputeId ? `${learner}’s bank disputed their payment for it` : `We looked into ${learner}’s report`}: ${text} Upload a new video on the look’s page, then tell us it’s ready. ${ifNot}`,
      path: `/studio/looks/${p.ref_id}#fix-h`,
      ref: p.id,
    }),
    notifyPayout(p.user_id, {
      title: "The artist is fixing the tutorial",
      body: `We’ve asked ${artist} to fix “${title}” within ${FIX_HOURS} hours. We’ll let you know once it’s fixed and we’ve checked it.`,
      path: `/payments/${p.id}`,
    }),
  ]);
  return { ok: true };
}

/**
 * The artist says a tutorial they were asked to fix is ready: a new video since we asked, or `note` saying why it was
 * right all along. Answers every open fix on the look at once; our team is told to check it.
 */
export async function markFixReady(lookId: string, artistId: string, note: string): Promise<Result> {
  const now = nowIso();
  const waiting = (await openFixesForLook(lookId, artistId)).filter((f) => !f.ready_at);
  if (!waiting.length) return { error: "Nothing on this look is waiting for a fix." };
  const inTime = waiting.filter((f) => f.due_at > now);
  if (!inTime.length) return { error: `The ${FIX_HOURS} hours to fix it are up.` };
  if ((await videoJobState(lookId)).processing) return { error: "Your new video is still being prepared. Tell us it’s ready once it has finished." };
  const text = tidyNote(note);
  const videoAt = (await one<{ at: string }>("SELECT f.created_at AS at FROM looks l JOIN files f ON f.id = l.video_file WHERE l.id = ?", lookId))?.at;
  const firstAsked = inTime.reduce((a, f) => (f.asked_at < a ? f.asked_at : a), inTime[0].asked_at);
  const newVideo = !!videoAt && videoAt >= firstAsked;
  if (!newVideo && text.length < 10) return { error: "Upload the new video first. If it didn’t need one, tell us why in the box." };
  for (const f of inTime) {
    await run("UPDATE fix_requests SET ready_at = ?, ready_note = ?, new_video = ? WHERE id = ? AND ready_at IS NULL AND closed_at IS NULL", now, text || null, newVideo ? 1 : 0, f.id);
  }
  const title = (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", lookId))?.title ?? "A tutorial";
  await mailTeamAlert(
    "An artist says their tutorial is fixed",
    [
      `${await firstName(artistId, "The artist")} says “${title}” is ready to check, ${newVideo ? "with a new video" : "without a new video"}.`,
      text ? `They wrote: ${text}` : "They didn’t add a note.",
      inTime.some((f) => f.dispute_id)
        ? "It’s about a bank dispute: if it’s fixed, send the bank the new video as evidence in Stripe’s dashboard."
        : "Watch it, then pay them or refund the learner. Their payment stays on hold until you do.",
    ],
    "/admin/reports",
    "orders",
  ).catch(() => {});
  return { ok: true };
}

/** Closes a fix with how it ended. Once. */
export async function closeFix(fixId: string, outcome: NonNullable<FixRequest["outcome"]>) {
  return Number((await run("UPDATE fix_requests SET outcome = ?, closed_at = ? WHERE id = ? AND closed_at IS NULL", outcome, nowIso(), fixId)).changes) > 0;
}

/** Fixes whose time is up with no answer from the artist. */
export async function lapsedFixes() {
  return await all<FixRequest>("SELECT * FROM fix_requests WHERE closed_at IS NULL AND ready_at IS NULL AND due_at <= ?", nowIso());
}
