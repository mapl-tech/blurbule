import "server-only";
import { formatUsd } from "@/lib/money";
import { unsentShares } from "@/lib/payments";
import { accountProblem, payoutAccount } from "@/lib/payout-account";
import { taxReady } from "@/lib/tax";

/**
 * The one note at the top of an artist's Notifications while money of theirs waits on their payout details, in place of
 * saying what's missing in every weekly "$X is ready to send you" notice (the user, 2027-01-01: "the 'add the account we
 * pay you into...' shouldnt be repetitive like that. it can be shown once top of the screen or something like that and
 * individual notifications should be much shorter"). What stops the money is worked out as the Earnings page does
 * (lib/studio-earnings.ts: the account, or saving it again after a payout to it came back or was refused, then their tax
 * information), in the Earnings page's words. The site's /notifications and the iPhone app's Notifications both show it.
 * Reads only: nothing about the money or its payouts changes here.
 */
export type PayoutWaitingNote = {
  /** "$71.38 is waiting for you": every share of theirs not sent yet (what Earnings calls Waiting to be sent). */
  title: string;
  line: string;
  /** The button's words, and the Payouts tab it opens. */
  cta: string;
  href: string;
};

export async function payoutWaitingNote(expertId: string): Promise<PayoutWaitingNote | null> {
  const cents = await unsentShares(expertId);
  if (cents <= 0) return null;
  const [account, tax] = await Promise.all([payoutAccount(expertId), taxReady(expertId)]);
  const problem = !!account && !!accountProblem(account);
  if (account && !problem && tax) return null;
  const title = `${formatUsd(cents)} is waiting for you`;
  if (problem) {
    return {
      title,
      line: "A payout to your account didn’t go through. Check its details and save them again to receive it.",
      cta: "Fix it",
      href: "/studio/payouts?tab=account",
    };
  }
  if (!account) {
    return {
      title,
      line: tax ? "Add your payout account to receive it." : "Add your payout account and tax information to receive it.",
      cta: "Add your account",
      href: "/studio/payouts?tab=account",
    };
  }
  return { title, line: "Add your tax information to receive it.", cta: "Add tax information", href: "/studio/payouts?tab=tax" };
}
