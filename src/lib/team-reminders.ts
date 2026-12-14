import "server-only";
import { all, one } from "./db";
import { formatUsd } from "./money";
import { claimReminder, forgetUnsent } from "./reminders";
import { mailTeamAlert } from "./mails";
import { describePayment, getPayment } from "./payments";
import { adminZone, formatInZone } from "./zones";
import { HELD_WORDS, STOPPED_WORDS } from "./payouts";
import { FIX_HOURS } from "./booking-rules";
import { REPORT_REASONS } from "./report-reasons";
import { timeUp } from "./job-runs";

// ---------------------------------------------------------------------------------------------
// Reminders for our team (the user, 2026-12-13: "the site should not make decisions by itself - anything urgent we
// should be sent reminders!"). When something needs a decision, the site doesn't make it: it emails our team, again
// every 24 hours until someone has, and before a bank's deadline. Each is kept like any reminder (lib/reminders.ts),
// to "team", with the sale it's about when there is one, so its case file shows when we were told. Sample accounts
// (npm run seed, removed on launch day) don't email us.
// ---------------------------------------------------------------------------------------------

const DAY = 86_400_000;
const HOUR = 3_600_000;
const SAMPLES = "(SELECT id FROM users WHERE email LIKE '%@makemeup.test')";
/** Before a bank's deadline for evidence: 3 days, 1 day and 6 hours before it, each once. */
const DUE_STEPS = [72, 24, 6] as const;

/** The daily reminder this is, counted from `since`: day-0 at once, day-1 after 24 hours, and so on. */
const dayOf = (since: string, now: number) => Math.max(0, Math.floor((now - Date.parse(since)) / DAY));

/** "3 days", "1 day", "5 hours": how long ago, or how long left. */
function span(ms: number) {
  const hours = Math.max(1, Math.round(Math.abs(ms) / HOUR));
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.round(hours / 24);
  return `${days} days`;
}

const EVERY_DAY = "We’ll remind you every 24 hours until it’s done.";

/**
 * Claims one reminder for our team and emails it to the orders inbox. False when it went already (another run, or an
 * earlier day), so each goes once.
 */
async function remind(r: { refId: string; step: string; deadline?: string | null; subject: string; paragraphs: string[]; path: string; footnote?: string; payment?: string | null }) {
  const id = await claimReminder({ kind: "team", refId: r.refId, userId: "team", step: r.step, deadline: r.deadline ?? null });
  if (!id) return false;
  await mailTeamAlert(r.subject, r.paragraphs, r.path, "orders", { ref: r.payment ?? undefined, reminder: id, footnote: r.footnote ?? EVERY_DAY });
  await forgetUnsent(id);
  return true;
}

/** What a payment was for, in a few words: “Bridal glow” by Amara Okafor, or a live session with her. */
async function about(paymentId: string) {
  const p = await getPayment(paymentId);
  return p ? await describePayment(p) : "a sale";
}

/**
 * Everything waiting on our team that's due a reminder now. `samples`: include the sample accounts (for tests).
 * Returns how many reminders went.
 */
export async function remindTeam(opts: { samples?: boolean } = {}): Promise<number> {
  const now = Date.now();
  const real = (col: string) => (opts.samples ? "1 = 1" : `${col} NOT IN ${SAMPLES}`);
  const tz = adminZone((await one<{ timezone: string }>("SELECT timezone FROM users WHERE role = 'admin' AND timezone IS NOT NULL ORDER BY created_at LIMIT 1"))?.timezone);
  const at = (iso: string) => formatInZone(iso, tz, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  let sent = 0;

  // Problem reports: a fix that wasn't made in time, a fix to check, or one waiting a day or more for a decision.
  for (const r of await all<{
    id: string; payment_id: string; reason: string; created_at: string; learner: string | null;
    fix_id: string | null; fix_due: string | null; fix_ready: string | null; fix_closed: string | null; fix_outcome: string | null;
  }>(
    `SELECT r.id, r.payment_id, r.reason, r.created_at, u.name AS learner,
            f.id AS fix_id, f.due_at AS fix_due, f.ready_at AS fix_ready, f.closed_at AS fix_closed, f.outcome AS fix_outcome
       FROM problem_reports r JOIN payments p ON p.id = r.payment_id LEFT JOIN users u ON u.id = r.user_id
       LEFT JOIN fix_requests f ON f.id = (SELECT id FROM fix_requests WHERE report_id = r.id ORDER BY asked_at DESC LIMIT 1)
      WHERE r.status = 'open' AND ${real("p.user_id")}`,
  )) {
    if (timeUp()) break;
    const what = await about(r.payment_id);
    const path = `/admin/reports?open=problem-${r.id}#problem-${r.id}`;
    if (r.fix_id && !r.fix_closed && !r.fix_ready) continue; // the artist is fixing it: nothing to do yet
    if (r.fix_id && !r.fix_closed && r.fix_ready) {
      const n = dayOf(r.fix_ready, now);
      if (
        await remind({
          refId: r.payment_id, step: `report-fix:day-${n}`, payment: r.payment_id, path,
          subject: `${n ? "Reminder: check" : "Check"} the artist’s fix to ${what}`,
          paragraphs: [
            `The artist says they’ve fixed ${what}, after ${r.learner ?? "a learner"}’s problem report. They said so ${span(now - Date.parse(r.fix_ready))} ago.`,
            "Watch it, then decide the report on the Reports tab: pay the artist, or refund the learner. The artist’s pay waits until you do.",
          ],
        })
      ) sent++;
      continue;
    }
    if (r.fix_outcome === "missed" && r.fix_closed) {
      const n = dayOf(r.fix_closed, now);
      if (
        await remind({
          refId: r.payment_id, step: `report-missed:day-${n}`, payment: r.payment_id, path,
          subject: `${n ? "Reminder: decide" : "Decide"} the problem report on ${what}: it wasn’t fixed in time`,
          paragraphs: [
            `The artist had ${FIX_HOURS} hours to fix ${what} after ${r.learner ?? "a learner"}’s problem report, and the time ran out ${at(r.fix_closed)}. Nobody has been refunded: the site leaves that to you.`,
            "The terms give the learner a full refund, with the artist paying the card payment’s cost. Decide it on the Reports tab.",
          ],
        })
      ) sent++;
      continue;
    }
    // Waiting for us: from a day after it came in (or after its fix was checked), every day.
    const n = dayOf(r.fix_closed ?? r.created_at, now);
    if (n < 1) continue;
    if (
      await remind({
        refId: r.payment_id, step: `report:day-${n}`, payment: r.payment_id, path,
        subject: `Reminder: a problem report on ${what} is waiting for you`,
        paragraphs: [
          `${r.learner ?? "A learner"} reported a problem with ${what} ${span(now - Date.parse(r.created_at))} ago.`,
          "The artist’s pay for it waits until you decide. Pay them, refund the learner, or give the artist time to fix it, on the Reports tab.",
        ],
      })
    ) sent++;
  }

  // Artists' fixes to bank-disputed tutorials, ready to check.
  for (const f of await all<{ id: string; payment_id: string; dispute_id: string; ready_at: string }>(
    `SELECT f.id, f.payment_id, f.dispute_id, f.ready_at FROM fix_requests f JOIN payments p ON p.id = f.payment_id
      WHERE f.dispute_id IS NOT NULL AND f.closed_at IS NULL AND f.ready_at IS NOT NULL AND ${real("p.user_id")}`,
  )) {
    if (timeUp()) break;
    const n = dayOf(f.ready_at, now);
    if (
      await remind({
        refId: f.payment_id, step: `dispute-fix:day-${n}`, payment: f.payment_id, path: `/admin/cases/${f.payment_id}`,
        subject: `${n ? "Reminder: check" : "Check"} the artist’s fix to ${await about(f.payment_id)}`,
        paragraphs: [
          `The artist says they’ve fixed ${await about(f.payment_id)}, which a learner’s bank disputed. They said so ${span(now - Date.parse(f.ready_at))} ago.`,
          "Watch it on the case file and say whether it’s right. If it is, send the bank the new video as evidence in Stripe’s dashboard.",
        ],
      })
    ) sent++;
  }

  // Bank disputes: evidence due before the bank's deadline, or the bank's decision in and nobody's ruled whose it is.
  for (const d of await all<{
    id: string; payment_id: string | null; amount_cents: number; reason: string | null; outcome: string | null; evidence_due_at: string | null;
    answered: number; fixing: number; fix_outcome: string | null;
  }>(
    `SELECT d.id, d.payment_id, d.amount_cents, d.reason, d.outcome, d.evidence_due_at, d.answered,
            EXISTS (SELECT 1 FROM fix_requests f WHERE f.dispute_id = d.id AND f.closed_at IS NULL) AS fixing,
            (SELECT f.outcome FROM fix_requests f WHERE f.dispute_id = d.id ORDER BY f.asked_at DESC LIMIT 1) AS fix_outcome
       FROM disputes d LEFT JOIN payments p ON p.id = d.payment_id
      WHERE d.provider = 'stripe' AND d.ruling IS NULL AND d.status != 'warning_closed' AND (p.id IS NULL OR ${real("p.user_id")})`,
  )) {
    if (timeUp()) break;
    const what = d.payment_id ? await about(d.payment_id) : "a payment";
    const path = d.payment_id ? `/admin/cases/${d.payment_id}` : "/admin/cases?tab=disputes";
    const refId = d.payment_id ?? d.id;
    if (!d.outcome && !d.answered && d.evidence_due_at && Date.parse(d.evidence_due_at) > now) {
      const left = Date.parse(d.evidence_due_at) - now;
      const due = [...DUE_STEPS].reverse().find((h) => left <= h * HOUR);
      if (!due) continue;
      if (
        await remind({
          refId, step: `dispute-due:${due}h`, deadline: d.evidence_due_at, payment: d.payment_id, path,
          subject: `Bank dispute: evidence due in ${span(left)}, ${what}`,
          paragraphs: [
            `A learner’s bank disputed ${what} (${formatUsd(d.amount_cents)}): “${(d.reason ?? "no reason given").replaceAll("_", " ")}”.`,
            `Answer it with evidence in Stripe’s dashboard by ${at(d.evidence_due_at)}. If it isn’t answered by then, the bank decides without it.`,
            d.fixing ? "The artist is fixing the tutorial: once it’s fixed and you’ve checked it, send the new video as evidence." : "The case file has what you need: the checklists, the timeline, and the emails we sent.",
          ],
          footnote: "We’ll remind you 3 days, 1 day and 6 hours before the deadline.",
        })
      ) sent++;
      continue;
    }
    if (d.outcome && !d.fixing) {
      // Counted from the first of these reminders: the dispute's own dates move with each message from Stripe.
      const first = (await one<{ at: string | null }>("SELECT MIN(created_at) AS at FROM reminders WHERE kind = 'team' AND ref_id = ? AND starts_with(step, 'dispute-rule:')", refId))?.at;
      const n = first ? dayOf(first, now) : 0;
      if (
        await remind({
          refId, step: `dispute-rule:day-${n}`, payment: d.payment_id, path,
          subject: `${n ? "Reminder: rule" : "Rule"} the bank dispute on ${what}`,
          paragraphs: [
            `The bank ${d.outcome === "won" ? "decided for us" : "decided against us"} on the dispute of ${what} (${formatUsd(d.amount_cents)}). The site doesn’t decide whose it was: that’s yours to rule.`,
            ...(d.outcome === "lost" && d.fix_outcome === "missed"
              ? ["The artist didn’t fix the tutorial in time, so the rules make it theirs to pay."]
              : d.outcome === "lost" && d.fix_outcome === "not_fixed"
                ? ["The artist’s fix wasn’t right, so the rules make it theirs to pay."]
                : []),
            "Rule it on the case file: the learner’s, the artist’s, or nobody’s. Whoever owes it is charged once you have.",
          ],
        })
      ) sent++;
    }
  }

  // Payouts that keep failing on our side (Wise's balance, say): tried every hour, but someone needs to look.
  for (const po of await all<{ id: string; expert_id: string; amount_cents: number; error: string | null; attempts: number; created_at: string; name: string }>(
    `SELECT po.id, po.expert_id, po.amount_cents, po.error, po.attempts, po.created_at, u.name
       FROM payouts po JOIN users u ON u.id = po.expert_id
      WHERE po.status = 'failed' AND po.settled_at IS NULL AND COALESCE(po.error, '') NOT IN (?, ?) AND ${real("po.expert_id")}`,
    HELD_WORDS,
    STOPPED_WORDS,
  )) {
    if (timeUp()) break;
    const n = dayOf(po.created_at, now);
    if (
      await remind({
        refId: po.id, step: `payout:day-${n}`, path: "/admin/payments?show=attention#payouts",
        subject: `${n ? "Reminder: a" : "A"} payout keeps failing: ${formatUsd(po.amount_cents)} to ${po.name}`,
        paragraphs: [
          `It’s been tried ${po.attempts} time${po.attempts === 1 ? "" : "s"} since ${at(po.created_at)}.${po.error ? ` The last answer: ${po.error}` : ""}`,
          "It’s tried again every hour. If Wise’s balance is low, top it up; otherwise check it on the Payouts tab.",
        ],
      })
    ) sent++;
  }

  // Reports about a tutorial or an artist ("Report it"), waiting a day or more.
  for (const r of await all<{ id: string; reason: string; created_at: string; look_id: string | null; title: string | null; artist: string | null }>(
    `SELECT r.id, r.reason, r.created_at, r.look_id, l.title, a.name AS artist
       FROM reports r LEFT JOIN looks l ON l.id = r.look_id LEFT JOIN users a ON a.id = r.artist_id
      WHERE r.status = 'open' AND ${real("r.artist_id")}`,
  )) {
    if (timeUp()) break;
    const n = dayOf(r.created_at, now);
    if (n < 1) continue;
    const label = REPORT_REASONS[r.reason as keyof typeof REPORT_REASONS]?.label ?? r.reason;
    if (
      await remind({
        refId: r.id, step: `content:day-${n}`, path: `/admin/reports?open=content-${r.id}#content-${r.id}`,
        subject: `Reminder: a report about ${r.look_id ? `“${r.title ?? "a tutorial"}”` : `${r.artist ?? "an artist"}’s artist page`} is waiting for you`,
        paragraphs: [
          `Reported ${span(now - Date.parse(r.created_at))} ago: ${label}.`,
          "Look at it on the Reports tab, then hide it, take it down, or dismiss the report.",
        ],
      })
    ) sent++;
  }
  return sent;
}
