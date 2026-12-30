import type { ShareState } from "./payouts";
import { REPORT_HOURS } from "./booking-rules";
import { formatUsd } from "./money";
import { formatMoney } from "./payout-routes";

/**
 * Where an artist's share of a sale stands (payouts.saleStates), in a sentence for them. `when` writes a time in their
 * time zone. Empty when there's nothing to say: nothing is left to send. `beside: "chip"` when it sits under a chip that
 * already says "On hold" (the Earnings table), so the sentence starts with the reason instead of saying it again.
 */
export function shareWords(s: ShareState, when: (iso: string) => string, beside: "chip" | "alone" = "alone"): string {
  const held = (reason: string) => (beside === "chip" ? reason.charAt(0).toUpperCase() + reason.slice(1) : `On hold: ${reason}`);
  if (s.kind === "session") return `It’s sent once the session’s over, your after-session checklist is in and the learner has sent theirs, or ${REPORT_HOURS} hours after it ends if they don’t, unless they report a problem.`;
  if (s.kind === "window") return `It’s sent when the learner sends its checklist, or ${when(s.until)} at the latest, unless they report a problem.`;
  if (s.kind === "held") {
    if (s.why === "fix") return held(`our team asked you to fix it by ${when(s.until)}.`);
    if (s.why === "checklist") return `It waits for your after-session checklist: it’s sent once that’s in and the learner has sent theirs, or ${REPORT_HOURS} hours have passed since the session ended, unless they report a problem.`;
    if (s.why === "report") return held("the learner reported a problem. Our team will be in touch if they need anything from you.");
    if (s.why === "apple") return `Sold in the Blurbule app: it’s sent once Apple pays Blurbule for that month’s app sales, within about 45 days of the month’s end, unless the learner reports a problem.`;
    if (s.why === "refund")
      return beside === "chip" ? "What’s yours is sent once the learner’s refund has gone through." : "On hold until the learner’s refund has gone through. Then what’s yours is sent.";
    return held("the learner’s bank is disputing the payment. Our team will be in touch.");
  }
  if (s.kind === "account") {
    if (s.problem) return "It’s ready to send, but a payout to your account didn’t go through. Check its details on the Payouts page and save them again, and we’ll send it then.";
    return "It’s ready to send: add the account to pay it into on the Payouts page.";
  }
  if (s.kind === "tax") {
    if (s.why === "old") return "It’s ready to send: fill in our new tax form on the Payouts page. The W-9 or W-8BEN you signed no longer counts.";
    return "It’s ready to send: add your tax information on the Payouts page.";
  }
  if (s.kind === "small") return `It goes with your next payout: on its own it doesn’t cover Wise’s ${formatUsd(s.fee)} fee.`;
  if (s.kind === "ready") return "It’s ready, and goes with the next payout run, within the hour.";
  if (s.kind === "debt") return "It went towards what you owed Blurbule.";
  if (s.kind === "given-up") return "You gave it up when you deleted your artist profile: it was less than Wise’s fee to send.";
  if (s.kind === "sent") {
    // A payout Wise refused or their bank sent back is undone, and its sales wait again ("account" above). One that
    // failed on our side is tried again hourly (payouts.retryFailed).
    if (s.held) return "Waiting: a learner’s bank is disputing a sale in this payout. It’s sent once that’s settled.";
    if (s.status === "failed" || s.status === "returned") return "It didn’t go through on our side. We try again every hour, so there’s nothing for you to do.";
    if (s.status === "sending") return "It’s on its way to your account.";
    // What arrived in the account's own currency, when Wise changed it into another (2026-12-15).
    const arrived = s.local ? formatMoney(s.local.currency, s.local.amount) : s.received ? formatUsd(s.received) : "";
    if (s.status === "sent") return `Sent${s.at ? ` ${when(s.at)}` : ""}: it’s on its way to your account${arrived ? `, where ${arrived} arrives after Wise’s fee` : ""}.`;
    return `Sent${s.at ? ` ${when(s.at)}` : ""}${arrived ? `: ${arrived} reached your account after Wise’s fee` : ""}.`;
  }
  return "";
}
