import "server-only";
import { newId, run } from "./db";

// ---------------------------------------------------------------------------------------------
// Reminders, kept as evidence (the user, 2026-12-13: "we would also keep log of each time a reminder email is sent for
// anything (e.g completing checklist, request not completed by artist, waiting on artist for something, etc), this would
// be used as evidence against any refund claims and bank disputes"). Each reminder is claimed here before it goes, and
// kept (reminders): what it was about, who it went to, which one it was and the deadline it gave. Its email's copy
// (email_log.reminder_id) holds what it said, whether the email service took it, and that service's own id for it. The
// case file lists them beside the sale or session (lib/case-file.ts).
// ---------------------------------------------------------------------------------------------

export type ReminderKind =
  /** A learner's tutorial checklist, not sent yet (lib/check-reminders.ts). */
  | "tutorial_check"
  /** A live session coming up, to both (lib/bookings.ts). */
  | "session"
  /** An artist's after-session checklist, which their pay waits for (lib/checklists.ts). */
  | "after_checklist"
  /** What an artist owes Blurbule (our team's reminder, app/actions/admin-money.ts). */
  | "artist_debt"
  /** What a learner owes after a bank dispute that was theirs (our team's reminder). */
  | "learner_debt"
  /** An artist's pay waiting for their payout account or tax information (lib/payment-issues.ts). */
  | "payout_details"
  /** An artist's saved card running out (lib/payment-issues.ts). */
  | "card"
  /** An artist in Canada not registered for GST/HST whose sales pass the C$30,000 small-supplier limit (lib/payment-issues.ts). */
  | "gst_limit"
  /** An artist's look spots renewing in 3 days, or hidden looks to pay for before they're deleted (lib/look-spots.ts). */
  | "look_spots"
  /** Something waiting on our team: a decision, a fix to check, a bank's deadline (lib/team-reminders.ts). */
  | "team";

/**
 * Claims one reminder before it's sent: its id, to pass to the email (Message.reminder), or null when this one has been
 * sent already, so two runs at once send it once. `step` says which one it is (day-1, last, 3d:<session time>, a date).
 */
export async function claimReminder(r: { kind: ReminderKind; refId: string; userId: string; step: string; deadline?: string | null }): Promise<string | null> {
  const id = newId();
  const added = (await run(
    "INSERT OR IGNORE INTO reminders (id, kind, ref_id, user_id, step, deadline) VALUES (?, ?, ?, ?, ?, ?)",
    id, r.kind, r.refId, r.userId, r.step, r.deadline ?? null,
  )).changes;
  return Number(added) ? id : null;
}

/**
 * After a claimed reminder was sent: kept when its email went out or was tried (its copy says which), let go when there
 * was no one to email (an account that's gone), so the record holds only reminders that were really sent.
 */
export async function forgetUnsent(id: string | null) {
  if (id) await run("DELETE FROM reminders WHERE id = ? AND NOT EXISTS (SELECT 1 FROM email_log WHERE reminder_id = ?)", id, id);
}

/** What a reminder to our team was about, from its step ("report-missed:day-2"), in words. */
const TEAM_WORDS: Record<string, string> = {
  "report-fix": "Check the artist’s fix to a reported tutorial",
  "report-missed": "Decide a problem report: the fix time ran out",
  report: "Decide a problem report",
  "dispute-fix": "Check the artist’s fix to a disputed tutorial",
  "dispute-due": "Answer a bank dispute",
  "dispute-rule": "Rule a bank dispute",
  payout: "A payout keeps failing",
  refund: "A refund hasn’t gone through",
  "refund-failed": "A refund failed after Stripe took it",
  "refund-outside": "A refund was made outside the site",
  content: "A report about a tutorial or an artist",
};

/** Which reminder a kept one was, in words for our team: "2 days before the deadline", "1 day before the session". */
export function reminderWords(kind: string, step: string) {
  if (kind === "team") {
    const [what, when = ""] = step.split(":");
    const day = /^day-(\d+)$/.exec(when);
    const hours = /^(\d+)h$/.exec(when);
    const which = day ? (day[1] === "0" ? "" : `, reminder ${Number(day[1]) + 1}`) : hours ? `, ${Number(hours[1]) >= 48 ? `${Number(hours[1]) / 24} days` : Number(hours[1]) === 24 ? "1 day" : `${hours[1]} hours`} before the deadline` : "";
    return `${TEAM_WORDS[what] ?? "For our team"}${which}`;
  }
  const what: Record<string, string> = {
    tutorial_check: "Tutorial checklist",
    session: "Session coming up",
    after_checklist: "After-session checklist",
    artist_debt: "What they owe Blurbule",
    learner_debt: "What they owe Blurbule",
    payout_details: "Payout account or tax information",
    card: "Card running out",
    gst_limit: "GST/HST registration",
    look_spots: "Look spots renewing",
  };
  const which =
    step === "last"
      ? "last one, 1 hour before the deadline"
      : /^day-\d+$/.test(step)
        ? `${step.slice(4)} day${step === "day-1" ? "" : "s"} after buying`
        : step.startsWith("3d:")
          ? "3 days before"
          : step.startsWith("1d:")
            ? "1 day before"
            : step === "again"
              ? "second and last one"
              : "";
  return which ? `${what[kind] ?? kind}, ${which}` : (what[kind] ?? kind);
}
