import "server-only";
import { all, one, run, newId, nowIso } from "./db";
import { formatUsd } from "./money";
import { notifyPayout } from "./notifications";
import { mailTeamAlert } from "./mails";
import { FIX_HOURS, REPORT_HOURS } from "./booking-rules";
import { getPayment, reportWindowEnd, shareLeft, staffRefund, describePayment, paymentWords, type Payment } from "./payments";
import { PROBLEM_REASONS, problemReasonLabel } from "./problem-reasons";
import { logAdmin } from "./admin-log";
import { closeFix, fixForReport, lapsedFixes, requestFix, tidyNote } from "./fixes";
import { logEvent } from "./events";
import { timeUp } from "./job-runs";
import { sessionEnd } from "./bookings";

// ---------------------------------------------------------------------------------------------
// Problem reports (the user, 2026-12-12): a learner has REPORT_HOURS after buying a tutorial, or after a live session, to
// tell us something was wrong ("incomplete", "not taking place"). The artist's payment for it waits while our team looks
// into it and talks to the artist: they pay the artist, or refund the learner and say whose fault it was. Money lost
// through the artist's fault is theirs to pay (payments.staffRefund). A tutorial that won't play because of Blurbule
// isn't a refund: our team sends the learner the video another way.
//
// Every report comes to our team first (the user, 2026-12-12). For a tutorial that's incomplete, or not what its page
// described, our team can give the artist FIX_HOURS to fix it (askArtistToFix, lib/fixes.ts): they upload a new video
// and tell us it's ready, and our team checks it and decides. With no answer in time, nothing happens by itself (the
// user, 2026-12-13: the site never decides on its own): both are told, and our team decides (expireReportFixes). If the
// learner is refunded, the artist isn't paid for the sale and owes the card payment's cost.
// ---------------------------------------------------------------------------------------------

export type ProblemReport = {
  id: string;
  payment_id: string;
  user_id: string;
  reason: string;
  details: string;
  status: "open" | "resolved";
  outcome: "paid" | "refunded" | null;
  fault: "artist" | "learner" | "blurbule" | "nobody" | null;
  note: string | null;
  claimed_at: string | null;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
};

type Result = { ok: true } | { error: string };

/** Someone's first name, as the site shows it. */
const firstName = async (userId: string, fallback: string) => (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", userId))?.name ?? fallback;
const lookTitle = async (p: Payment) => (p.kind === "video" ? (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title : undefined);
/** "Tutorial: Soft glam" for our team, and "the tutorial “Soft glam”" for the middle of a sentence to the learner or artist. */
const saleWords = async (p: Payment) => ({ what: await describePayment(p), sale: await paymentWords(p) });

/**
 * When a learner's time to report a problem with a payment ends: REPORT_HOURS after buying a tutorial, or after their
 * session ended (later than booked if the artist ran over to finish the look, as the artist's pay waits: bookings.ts).
 * Null while a session hasn't happened yet, or when there's nothing to report (refunded, not theirs).
 */
export async function reportDeadline(p: Payment): Promise<string | null> {
  if (p.status !== "paid" || !p.paid_at) return null;
  if (p.kind === "video") return reportWindowEnd(p.paid_at);
  if (p.kind !== "live") return null;
  const b = await one<{ status: string; ends_at: string; expert_seen_at: string | null; ended_at: string | null }>(
    "SELECT status, ends_at, expert_seen_at, ended_at FROM bookings WHERE id = ?",
    p.ref_id,
  );
  if (!b || (b.status !== "completed" && b.status !== "no_show_user")) return null;
  return reportWindowEnd(sessionEnd(b));
}

/** Whether the learner has sent this payment's checklist (lib/learner-checks.ts). */
const checkSent = async (paymentId: string) => !!(await one("SELECT 1 FROM learner_checks WHERE payment_id = ?", paymentId));

export async function reportFor(paymentId: string) {
  return await one<ProblemReport>("SELECT * FROM problem_reports WHERE payment_id = ?", paymentId);
}

/**
 * Where a report stands: being looked into, waiting for the artist's fix, the fix waiting for our team, or decided. One
 * whose fix time ran out is with our team again, to decide (expireReportFixes).
 */
export type ReportStage = "looking" | "fixing" | "checking" | "decided";
export async function reportStage(r: Pick<ProblemReport, "id" | "status">): Promise<ReportStage> {
  if (r.status !== "open") return "decided";
  const fix = await fixForReport(r.id);
  if (!fix || fix.closed_at) return "looking";
  return fix.ready_at ? "checking" : "fixing";
}

/** Whether the learner can report a problem with this payment now. */
export async function canReport(p: Payment, userId: string, fromChecklist = false) {
  if (p.user_id !== userId || p.kind === "settle" || await reportFor(p.id)) return false;
  // Once the artist has been paid, it's too late: what's sent can't be taken back.
  if (p.transfer_ref && p.transfer_ref !== "none") return false;
  // The learner's checklist is their say on it (the user, 2026-12-17: "the checklist is what determines if/when the artist
  // gets paid, the learner cant report a problem after"). Sent with everything ticked, the artist is paid at once
  // (lib/learner-checks.ts); with something not ticked, it's the report itself, made from the checklist.
  if (!fromChecklist && await checkSent(p.id)) return false;
  const until = await reportDeadline(p);
  return !!until && until > nowIso();
}

/** A learner reports a problem: the artist's payment waits, and our team, the artist and the learner all hear. */
export async function reportProblem(paymentId: string, userId: string, reason: string, details: string, missed: readonly string[] = []): Promise<Result> {
  const p = await getPayment(paymentId);
  if (!p || p.user_id !== userId) return { error: "We couldn’t find that payment." };
  if (p.kind === "settle") return { error: "There’s nothing to report on this payment." };
  if (await reportFor(p.id)) return { error: "You’ve already reported a problem with this. Our team will be in touch." };
  // Made from their checklist: what they didn't tick (lib/learner-checks.ts). Otherwise, once that's sent, it's too late.
  const fromChecklist = missed.length > 0;
  if (!fromChecklist && await checkSent(p.id)) return { error: "You’ve sent its checklist, so it can’t be reported now. For anything else, use Contact us." };
  if (!await canReport(p, userId, fromChecklist)) {
    return { error: `Problems can be reported for ${REPORT_HOURS} hours after you buy a tutorial, or after your session. For anything else, use Contact us.` };
  }
  const kind = p.kind === "video" ? "video" : "live";
  if (!PROBLEM_REASONS[kind].some(([r]) => r === reason)) return { error: "Choose what went wrong." };
  const text = details.replace(/\s+/g, " ").trim().slice(0, 1000);
  if (reason === "other" && text.length < 10) return { error: "Tell us what went wrong, in a sentence or two." };
  // From the learner's checklist (lib/learner-checks.ts): what they didn't tick, first, for our team.
  const notTicked = missed.length ? `Not ticked on their checklist: ${missed.map((m) => `“${m.replace(/\.$/, "")}”`).join(", ")}.` : "";
  const stored = notTicked ? `${notTicked}${text ? ` They wrote: ${text}` : ""}` : text;
  const added = Number(
    (await run("INSERT OR IGNORE INTO problem_reports (id, payment_id, user_id, reason, details) VALUES (?, ?, ?, ?, ?)", newId(), p.id, userId, reason, stored)).changes,
  );
  if (!added) return { error: "You’ve already reported a problem with this. Our team will be in touch." };
  const { what, sale } = await saleWords(p);
  const learner = await firstName(userId, "A learner");
  await Promise.all([
    notifyPayout(userId, {
      title: "We’ve got your report",
      body: `Thanks for telling us about ${sale}. Our team will look into it and get back to you as soon as we can. The artist isn’t paid for it until we have.`,
      path: `/payments/${p.id}`,
    }),
    notifyPayout(p.expert_id, {
      title: "A payment is on hold: a learner reported a problem",
      body: `${learner} reported a problem with ${sale}: “${problemReasonLabel(kind, reason)}”. Your payment for it waits while our team looks into it; we’ll be in touch if we need anything from you.`,
      path: "/studio/earnings",
      ref: p.id,
    }),
    mailTeamAlert(
      "A learner reported a problem with a sale",
      [
        `${what}, ${formatUsd(p.total_cents)}: “${problemReasonLabel(kind, reason)}”.`,
        ...(notTicked ? [notTicked] : []),
        text ? `They wrote: ${text}` : "They didn’t add any details.",
        "The artist’s payment waits until it’s decided on the admin page.",
      ],
      "/admin/reports",
      "orders",
    ).catch(() => {}),
  ]);
  return { ok: true };
}

/** Open reports with what our team needs to decide, for the admin page: fixes to check first, then oldest first. */
export async function openProblemReports() {
  return await all<
    ProblemReport & {
      kind: "video" | "live";
      ref_id: string;
      total_cents: number;
      refunded_cents: number;
      expert_net_cents: number;
      learner: string;
      artist: string;
      expert_id: string;
      paid_at: string;
      transfer_ref: string | null;
      look_title: string | null;
      fix_note: string | null;
      fix_due_at: string | null;
      fix_ready_at: string | null;
      fix_ready_note: string | null;
      fix_new_video: number | null;
    }
  >(
    `SELECT r.*, p.kind, p.ref_id, p.total_cents, p.refunded_cents, p.expert_net_cents, p.expert_id, p.paid_at, p.transfer_ref,
            lu.name AS learner, au.name AS artist,
            (SELECT l.title FROM looks l WHERE p.kind = 'video' AND l.id = p.ref_id) AS look_title,
            f.note AS fix_note, f.due_at AS fix_due_at, f.ready_at AS fix_ready_at, f.ready_note AS fix_ready_note, f.new_video AS fix_new_video
       FROM problem_reports r JOIN payments p ON p.id = r.payment_id
       JOIN users lu ON lu.id = r.user_id JOIN users au ON au.id = p.expert_id
       LEFT JOIN fix_requests f ON f.report_id = r.id
      WHERE r.status = 'open' ORDER BY f.ready_at IS NULL, r.created_at`,
  );
}

/**
 * Our team gives the artist FIX_HOURS to fix the tutorial a report is about (lib/fixes.ts), with `note`: what's wrong.
 * Their payment stays on hold meanwhile.
 */
export async function askArtistToFix(reportId: string, adminId: string, note: string): Promise<Result> {
  const r = await one<ProblemReport>("SELECT * FROM problem_reports WHERE id = ?", reportId);
  if (!r || r.status !== "open") return { error: "This report has already been decided." };
  const p = await getPayment(r.payment_id);
  if (!p || p.kind !== "video") return { error: "Only a tutorial can be fixed. Decide this one below." };
  const res = await requestFix({ paymentId: p.id, reportId: r.id, adminId, note });
  if ("error" in res) return res;
  await logAdmin(adminId, "report_fix_asked", `Problem report on ${await describePayment(p)}: the artist was asked to fix it within ${FIX_HOURS} hours`, { type: "payment", id: p.id });
  return { ok: true };
}

export type ReportDecision =
  | { outcome: "paid"; note: string }
  | { outcome: "refunded"; amountCents: number; fault: "artist" | "blurbule" | "nobody"; removeAccess: boolean; note: string };

/**
 * Our team decides a report. "paid": nothing was wrong (or it's been put right), and the artist is paid as usual.
 * "refunded": the learner gets `amountCents` back; when it was the artist's fault, it comes out of their share, and a
 * full refund costs them the card fee too (payments.staffRefund); otherwise Blurbule covers it. Both hear the outcome,
 * with `note`, our team's words to them. `adminId` is null when it's decided automatically (expireFixes).
 */
export async function decideReport(reportId: string, adminId: string | null, d: ReportDecision): Promise<Result> {
  const r = await one<ProblemReport>("SELECT * FROM problem_reports WHERE id = ?", reportId);
  if (!r || r.status !== "open") return { error: "This report has already been decided." };
  const p = await getPayment(r.payment_id);
  if (!p) return { error: "Its payment is missing." };
  // Claimed first, while it stays open (and the artist's payment on hold), so two decisions can't both go through.
  const claimed = Number(
    (await run(
      "UPDATE problem_reports SET claimed_at = ? WHERE id = ? AND status = 'open' AND (claimed_at IS NULL OR claimed_at < ?)",
      nowIso(), r.id, new Date(Date.now() - 5 * 60_000).toISOString(),
    )).changes,
  );
  if (!claimed) return { error: "This report is being decided already. Reload the page in a minute." };
  const release = async () => await run("UPDATE problem_reports SET claimed_at = NULL WHERE id = ? AND status = 'open'", r.id);
  const note = tidyNote(d.note);
  const { what, sale } = await saleWords(p);
  const title = await lookTitle(p);
  const fix = await fixForReport(r.id);
  const fixing = !!fix;
  // Only a fix the artist sent us with a new video, still open, is one "fixed" and checked when the artist is paid. A fix
  // still being made, one they answered without a new video, or one whose time ran out: they hear it was looked into.
  const fixed = !!fix && !fix.closed_at && !!fix.ready_at && !!fix.new_video;
  try {
    if (d.outcome === "refunded") {
      const res = await staffRefund(p.id, {
        amountCents: d.amountCents,
        artistCents: d.fault === "artist" ? d.amountCents : 0,
        reason: `Problem report: ${problemReasonLabel(p.kind === "video" ? "video" : "live", r.reason)}`,
        adminId,
        removeAccess: d.removeAccess,
        artistFault: d.fault === "artist",
        artistNote: d.fault === "artist" && fixing ? note : undefined,
        fault: d.fault,
      });
      if ("error" in res) {
        await release();
        return res;
      }
    }
    await run(
      "UPDATE problem_reports SET status = 'resolved', outcome = ?, fault = ?, note = ?, resolved_at = ?, resolved_by = ?, claimed_at = NULL WHERE id = ? AND status = 'open'",
      d.outcome, d.outcome === "refunded" ? d.fault : null, note || null, nowIso(), adminId, r.id,
    );
    // "fixed" only when the artist sent a fix with a new video and the artist is paid. Paid without one (nothing needed
    // fixing after all, or a fix that never came) isn't a fix, so the case file mustn't say "fixed in time" (logic audit,
    // 2026-12-18): it's "not_fixed", like a refund our team decides. No answer in time, decided automatically: "missed".
    if (fix) await closeFix(fix.id, d.outcome === "paid" && fixed ? "fixed" : adminId ? "not_fixed" : "missed");
  } catch (err) {
    await release();
    throw err;
  }
  const how = adminId ? "" : "Automatically: ";
  await logAdmin(
    adminId,
    "report_decided",
    d.outcome === "paid"
      ? `${how}Problem report on ${what}: the artist is paid${fixed ? " (fixed)" : ""}`
      : `${how}Problem report on ${what}: refunded ${formatUsd(d.amountCents)} (${d.fault === "artist" ? "the artist’s fault" : d.fault === "blurbule" ? "Blurbule covered it" : "nobody’s fault"})`,
    { type: "payment", id: p.id },
  );
  const words = note ? ` ${note}` : "";
  if (d.outcome === "paid") {
    if (fixed) {
      await notifyPayout(r.user_id, {
        title: "The tutorial has been fixed",
        body: `${await firstName(p.expert_id, "The artist")} has fixed “${title ?? "the tutorial"}”, and we’ve checked it. Watch it again from your library.${words}`,
        path: `/looks/${p.ref_id}`,
        ref: p.id,
      });
    } else {
      await notifyPayout(r.user_id, { title: "Your report has been looked into", body: `We’ve looked into the problem you reported with ${sale}, and it isn’t being refunded.${words}`, path: `/payments/${p.id}` });
    }
    // The artist's share goes on the next run of the payouts, if its 72 hours are up.
    if (await shareLeft(p.id) > 0) {
      await notifyPayout(p.expert_id, {
        title: "Your payment is no longer on hold",
        body: fixed
          ? `We’ve checked your fix to “${title ?? "your tutorial"}”, and you’ll be paid for the sale as usual.${words}`
          : `Our team looked into the problem reported with ${sale}, and you’ll be paid for it as usual.${words}`,
        path: "/studio/earnings",
        ref: p.id,
      });
    }
  } else {
    // The learner's refund email is sent by staffRefund; this adds what our team said.
    if (note) await notifyPayout(r.user_id, { title: "Your report has been looked into", body: `We’ve refunded ${formatUsd(d.amountCents)} for ${sale}.${words}`, path: `/payments/${p.id}` });
    if (d.fault !== "artist" && await shareLeft(p.id) > 0) {
      await notifyPayout(p.expert_id, { title: "Your payment is no longer on hold", body: `Our team looked into the problem reported with ${sale}. You’re paid for it as usual.${words}`, path: "/studio/earnings", ref: p.id });
    }
  }
  return { ok: true };
}

/**
 * Reports whose fix time is up with no answer from the artist: the fix is closed as missed, and the report waits for our
 * team, who decide it (the user, 2026-12-13: "the site should not make decisions by itself - anything urgent we should
 * be sent reminders!"). We're reminded at once and every 24 hours until it's decided (lib/team-reminders.ts). The terms
 * give the learner a full refund then, with the artist paying the card payment's cost (the user, 2026-12-12), and the
 * Reports tab says so beside the decision. The artist and the learner are told the time is up, and that our team decides
 * (2026-12-15). Run by the scheduled jobs.
 */
export async function expireReportFixes() {
  for (const f of await lapsedFixes()) {
    if (timeUp()) break;
    if (!f.report_id) continue;
    if (!(await closeFix(f.id, "missed"))) continue;
    await logEvent("payment", f.payment_id, "report_fix_missed", null, { report: f.report_id, due: f.due_at });
    const p = await getPayment(f.payment_id);
    if (!p) continue;
    const title = (await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title ?? "the tutorial";
    const name = async (id: string, fallback: string) => (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", id))?.name ?? fallback;
    await notifyPayout(p.expert_id, {
      title: `Your time to fix “${title}” is up`,
      body: `You had ${FIX_HOURS} hours to fix it after ${await name(p.user_id, "the learner")}’s report. Our team will look at the report and decide what happens, and we’ll let you know. Your payment for the sale stays on hold until then.`,
      path: `/studio/looks/${p.ref_id}`,
      ref: p.id,
    }).catch((err) => console.error("[reports] Couldn't tell the artist their fix time is up.", err));
    await notifyPayout(p.user_id, {
      title: "The tutorial wasn’t fixed in time",
      body: `${await name(p.expert_id, "The artist")} had ${FIX_HOURS} hours to fix “${title}” and didn’t. Our team will look at your report and decide what happens, and we’ll let you know.`,
      path: `/payments/${p.id}`,
    }).catch((err) => console.error("[reports] Couldn't tell the learner the fix time is up.", err));
  }
}
