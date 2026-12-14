import type { ShareState } from "./payouts";
import { REPORT_HOURS } from "./booking-rules";
import { formatUsd } from "./money";

/**
 * Where an artist's share of a sale stands (payouts.saleStates), in a sentence for them. `when` writes a time in their
 * time zone. Empty when there's nothing to say: nothing is left to send.
 */
export function shareWords(s: ShareState, when: (iso: string) => string): string {
  if (s.kind === "session") return `It’s sent ${REPORT_HOURS} hours after the session, unless the learner reports a problem.`;
  if (s.kind === "window") return `It’s sent ${when(s.until)}, unless the learner reports a problem before then.`;
  if (s.kind === "held") {
    if (s.why === "fix") return `On hold: our team asked you to fix it by ${when(s.until)}.`;
    if (s.why === "checklist") return "It waits for your after-session checklist: it’s sent once that’s in.";
    if (s.why === "report") return "On hold: the learner reported a problem. Our team will be in touch if they need anything from you.";
    return "On hold: the learner’s bank is disputing the payment. Our team will be in touch.";
  }
  if (s.kind === "account") return "It’s ready to send: add the account to pay it into on the Payouts page.";
  if (s.kind === "tax") return "It’s ready to send: sign your tax form on the Payouts page.";
  if (s.kind === "small") return `It goes with your next payout: on its own it doesn’t cover Wise’s ${formatUsd(s.fee)} fee.`;
  if (s.kind === "ready") return "It’s ready, and goes with the next payout run, within the hour.";
  if (s.kind === "debt") return "It went towards what you owed Blurbule.";
  if (s.kind === "sent") {
    if (s.status === "failed" || s.status === "returned") return "The transfer didn’t go through. Check your account details on the Payouts page, and we’ll send it again.";
    if (s.status === "sending") return "It’s on its way to your account.";
    return `Sent${s.at ? ` ${when(s.at)}` : ""}${s.received ? `: ${formatUsd(s.received)} reached your account after Wise’s fee` : ""}.`;
  }
  return "";
}
