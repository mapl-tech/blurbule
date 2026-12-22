"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { endSession, getCurrentUser } from "@/lib/auth";
import { one, run } from "@/lib/db";
import { CONFIRM_LINK_MINUTES, pendingChange, restoreChange, spendChange, storedAccountWords } from "@/lib/confirmations";
import { blockersFor, deleteChoices, deleteProfile } from "@/lib/profile-delete";
import { inSentence, storePayoutAccount } from "@/lib/payout-account";
import { releaseDuePayouts } from "@/lib/payouts";
import { giveUpShares } from "@/lib/payments";
import { deleteFace } from "@/lib/queries";
import { confirmEmail, sendEmailChangedNotice, sendVerification } from "@/lib/account";
import { siteOrigin } from "@/lib/site";
import { SIDE_COOKIE } from "@/lib/sides";

export type ConfirmState = { error?: string; done?: string; expired?: boolean } | undefined;

/**
 * The last button on the page a confirmation link opens (lib/confirmations.ts): makes the change the link was for. It
 * works whether or not they're logged in on this device, as having the link shows the email is theirs, and it checks
 * again what was checked when they asked: a deletion still needs nothing left to sort out.
 */
export async function confirmChange(token: string, _prev: ConfirmState): Promise<ConfirmState> {
  const c = await pendingChange(token);
  if (!c) return { expired: true };
  const row = await one<{ id: string; email: string; display_name: string; role: string; timezone: string; learns: number; teaches: number; password_hash: string }>(
    `SELECT id, email, display_name, role, timezone, learner_since IS NOT NULL AS learns, artist_since IS NOT NULL AS teaches, password_hash
       FROM users WHERE id = ?`,
    c.userId,
  );
  if (!row || row.password_hash === "deleted") return { expired: true };
  const user = { ...row, learns: !!row.learns, teaches: !!row.teaches };
  // Logged in as them on this device: then they go on to the page that shows the change.
  const here = (await getCurrentUser())?.id === user.id;
  const d = c.details;

  if (d.kind === "delete") {
    if (!deleteChoices(user).includes(d.choice)) return { expired: true };
    // Earnings they ticked to give up (lib/profile-delete.ts), as long as they still come to no more than they agreed to.
    const blockers = (await blockersFor(user, d.choice)).filter((b) => !(b.giveUp && d.giveUp !== undefined && b.giveUp.cents <= d.giveUp));
    if (blockers.length) return { error: `Nothing was deleted: ${blockers.length === 1 ? blockers[0].text : "there are things to sort out first. Your Account page lists them."}` };
    if (!(await spendChange(c.tokenHash))) return { expired: true };
    if (d.giveUp) await giveUpShares(user.id, d.giveUp);
    await deleteProfile(user.id, d.choice);
    if (d.choice === "account") {
      if (here) await endSession();
      redirect("/?closed=1");
    }
    if (here) {
      // Pages both portals share open in the one that's left.
      (await cookies()).set(SIDE_COOKIE, d.choice === "learner" ? "artist" : "learner", { path: "/", maxAge: 31_536_000, sameSite: "lax" });
      redirect(`/account?deleted=${d.choice}`);
    }
    return { done: d.choice === "learner" ? "Your learner profile is deleted. Your artist profile is just as it was." : "Your artist profile is deleted. Learners who bought your tutorials keep them." };
  }

  if (d.kind === "payout") {
    if (!user.teaches) return { expired: true };
    if (!(await spendChange(c.tokenHash))) return { expired: true };
    await storePayoutAccount(user.id, d.account);
    after(() => releaseDuePayouts(user.id).catch((err) => console.error("[payouts] Sending waiting shares failed.", err)));
    return { done: `Saved. We’ll send your payouts to your ${inSentence(storedAccountWords(d.account))}.` };
  }

  if (d.kind === "face") {
    if (!(await one("SELECT 1 FROM face_profiles WHERE user_id = ?", user.id))) {
      await spendChange(c.tokenHash);
      return { done: "Your face data is already deleted." };
    }
    if (!(await spendChange(c.tokenHash))) return { expired: true };
    // The one face both their profiles share (lib/queries.ts), whichever profile they asked from.
    await deleteFace(user.id);
    // The match scores worked out from it go too: their own matches as a learner, and others' notices about them as an artist.
    await run("DELETE FROM notifications WHERE kind = 'new_match' AND (user_id = ? OR expert_id = ?)", user.id, user.id);
    // Without a face photo the studio sends artists to its photo step (lib/artist-gate.ts), so they go straight there, and
    // the page says what happened (Flash.tsx), as it does for learners.
    if (here) redirect(d.side === "artist" ? "/studio/onboarding?deleted=1" : "/?deleted=1");
    return { done: "Your face photo and face data are deleted." };
  }

  // A new email address: approved by the current one, it now gets its own link.
  if (await one("SELECT 1 FROM users WHERE email = ? AND id != ?", d.newEmail, user.id)) {
    return { error: `There’s already an account with ${d.newEmail}, so your email address hasn’t changed.` };
  }
  if (!(await spendChange(c.tokenHash))) return { expired: true };
  const sent = await sendVerification(user, d.newEmail, await siteOrigin(), { change: true });
  if (!sent) {
    await restoreChange(c.tokenHash, d);
    return { error: "The email didn’t go through just now. Try again in a few minutes." };
  }
  return { done: `Approved. Now open the link we sent to ${d.newEmail} within ${CONFIRM_LINK_MINUTES} minutes and press “Use this email address” to start using it. Until then, we’ll keep using ${user.email}.` };
}

/**
 * The button on the page a new address's link opens (app/verify-email/use): moves the account to that address, and
 * tells the old one. Like the link used to, it works whether or not they're logged in on this device, and the result
 * shows on /verify-email.
 */
export async function confirmNewEmail(token: string, _prev: ConfirmState): Promise<ConfirmState> {
  const result = await confirmEmail(token);
  if (result.ok && result.changedFrom) {
    const user = (await one<{ email: string; display_name: string }>("SELECT email, display_name FROM users WHERE id = ?", result.userId))!;
    const old = result.changedFrom;
    const confirmed = result.oldConfirmed !== false;
    after(() => sendEmailChangedNotice(old, user.email, user.display_name, confirmed));
  }
  redirect(`/verify-email?status=${result.ok ? (result.changedFrom ? "changed" : "confirmed") : result.reason}`);
}
