"use server";

import { redirect } from "next/navigation";
import { refresh } from "@/lib/refresh";
import { after } from "next/server";
import { z } from "zod";
import { withoutPromotion } from "@/lib/self-promotion";
import { endOtherSessions, hasPassword, hashPassword, homeFor, requireUser, startSession, verifyPassword, type Role } from "@/lib/auth";
import { confirmedWithGoogle, googleLinkOf, spendConfirmation, unlinkGoogle } from "@/lib/google";
import { appleLinkOf, revokeApple, unlinkApple } from "@/lib/apple";
import { confirmedWithApple, spendAppleConfirmation } from "@/lib/apple-web";
import { signInWith } from "@/lib/sign-in-words";
import { one, run } from "@/lib/db";
import { newPasswordProblem } from "@/lib/pwned";
import { NAME_MAX, joinName } from "@/lib/names";
import { clientIp, siteOrigin } from "@/lib/site";
import { isSampleEmail, sampleAccountsLocked, SAMPLE_EMAIL_ERROR } from "@/lib/site-url";
import { clearAttempts, noteAttempt, recentAttempts } from "@/lib/limits";
import { blockersFor, deleteChoices, type DeleteChoice } from "@/lib/profile-delete";
import { createSettlement } from "@/lib/payments";
import { askToConfirm, changeWords, CONFIRM_LINK_MINUTES, type ChangeDetails } from "@/lib/confirmations";
import { CONTACT_EMAIL } from "@/lib/contact";
import {
  pendingEmail,
  resetIsFirstProof,
  sendPasswordChangedNotice,
  sendPasswordReset,
  sendVerification,
  spendResetToken,
} from "@/lib/account";

export type AccountState = { error?: string; fieldErrors?: Record<string, string>; ok?: string } | undefined;


const emailSchema = z.string().trim().toLowerCase().email("Enter a full email address, like name@example.com.").max(254);

/** Checks someone's current password before a change that needs it, allowing 5 wrong tries in 15 minutes. */
async function checkPassword(userId: string, password: string): Promise<string | null> {
  const key = `password:${userId}`;
  if (await recentAttempts(key, 15) >= 5) return "Too many wrong passwords. Wait 15 minutes, then try again.";
  const row = await one<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", userId);
  if (row && verifyPassword(password, row.password_hash)) return null;
  await noteAttempt(key);
  return "That isn’t your current password.";
}

/**
 * Checks it's them before a change: their current password, or for someone with no password (they signed up with
 * Apple or Google), a check with Apple or Google on this device in the last few minutes (lib/apple-web.ts,
 * lib/google.ts).
 */
async function checkIdentity(userId: string, password: string): Promise<string | null> {
  if (await hasPassword(userId)) return await checkPassword(userId, password);
  if ((await confirmedWithGoogle(userId)) || (await confirmedWithApple(userId))) return null;
  // The check ran out while the form was open: the page shows the Apple or Google button again.
  refresh();
  const ways = { apple: !!(await appleLinkOf(userId)), google: !!(await googleLinkOf(userId)) };
  return `Confirm it’s you with ${ways.apple && ways.google ? "Apple or Google" : signInWith(ways)} again first. A check counts for 10 minutes.`;
}

/** Uses up a check with Apple or Google, once the change it was for is made: the next change asks again. */
async function spendChecks(userId: string) {
  await spendConfirmation(userId);
  await spendAppleConfirmation(userId);
}

/** Sends the confirmation link again: to the new address someone is moving to, or else to their own. 3 an hour. */
export async function resendVerification(_prev: AccountState): Promise<AccountState> {
  const user = await requireUser();
  const to = await pendingEmail(user.id) ?? (user.email_verified_at ? null : user.email);
  if (!to) return { ok: "Your email is already confirmed." };
  const key = `verify-send:${user.id}`;
  if ((await recentAttempts(key, 60)) >= 3) return { error: "We’ve sent you three links in the last hour. Check your spam folder, or try again later." };
  await noteAttempt(key);
  const sent = await sendVerification(user, to, await siteOrigin(), { change: to !== user.email });
  return sent ? { ok: `Sent. Check ${to} for the link.` } : { error: "The email didn’t go through just now. Try again in a few minutes." };
}

export type ResetRequestState = { error?: string; fieldErrors?: Record<string, string>; sent?: string } | undefined;

/**
 * Forgot password: emails a reset link if there's an account for the address. The answer is the same either way, and
 * the email is sent after it, so the form can't be used to find out who has an account.
 */
export async function requestPasswordReset(_prev: ResetRequestState, formData: FormData): Promise<ResetRequestState> {
  const parsed = emailSchema.safeParse(formData.get("email") ?? "");
  if (!parsed.success) return { fieldErrors: { email: parsed.error.issues[0].message } };
  const email = parsed.data;
  const ipKey = `reset-ip:${await clientIp()}`;
  if (await recentAttempts(ipKey, 60) >= 10) return { error: "Too many requests from this connection. Try again in an hour." };
  await noteAttempt(ipKey);
  const user = await one<{ id: string; email: string; display_name: string; role: string }>(
    "SELECT id, email, display_name, role FROM users WHERE email = ? AND password_hash != 'deleted'",
    email,
  );
  if (user && await recentAttempts(`reset:${user.id}`, 60) < 3) {
    await noteAttempt(`reset:${user.id}`);
    const origin = await siteOrigin();
    after(() => sendPasswordReset(user, origin));
  }
  return { sent: email };
}

/** `askNames`: the link turned out to be the first proof of the address (lib/account.ts, resetIsFirstProof). */
export type ResetState = { error?: string; fieldErrors?: Record<string, string>; expired?: boolean; askNames?: boolean } | undefined;

/**
 * Saves the new password from a reset link, logs out every device, signs this one in, and takes them home, where a
 * notice says it's done. (Staying on the page wouldn't work: the link is used now, so the page would say it expired.)
 */
export async function resetPassword(token: string, _prev: ResetState, formData: FormData): Promise<ResetState> {
  const password = String(formData.get("password") ?? "");
  const fieldErrors: Record<string, string> = {};
  // A link that's the first proof of the account's address asks for their name too: the account starts fresh, without
  // the name and face photo of whoever made it (lib/account.ts, startFresh).
  const askNames = await resetIsFirstProof(token);
  let names: { firstName: string; lastName: string } | undefined;
  if (askNames) {
    const parsed = namesSchema.safeParse({ firstName: formData.get("firstName") ?? "", lastName: formData.get("lastName") ?? "" });
    if (parsed.success) names = parsed.data;
    else for (const i of parsed.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
  }
  // The same rules as signing up (lib/password-rules.ts), and not a password leaked in a data breach.
  const problem = await newPasswordProblem(password);
  if (problem) fieldErrors.password = problem;
  if (Object.keys(fieldErrors).length) return { fieldErrors, askNames };
  const result = await spendResetToken(token, hashPassword(password), names);
  if (result === "names") return { fieldErrors: { firstName: "Enter your first name.", lastName: "Enter your last name." }, askNames: true };
  if (!result) return { expired: true };
  const user = (await one<{ email: string; display_name: string; role: Role; learns: number; teaches: number; face: number }>(
    `SELECT email, display_name, role, learner_since IS NOT NULL AS learns, artist_since IS NOT NULL AS teaches,
            EXISTS (SELECT 1 FROM face_profiles WHERE user_id = users.id AND side = 'learner') AS face
       FROM users WHERE id = ?`,
    result.userId,
  ))!;
  await clearAttempts(`login:${user.email}`);
  await startSession(result.userId);
  const origin = await siteOrigin();
  after(() => sendPasswordChangedNotice(user, origin));
  // Back to the portal they use: a learner's matches, or their first photos if they haven't any yet.
  const portal = await homeFor({ role: user.role, learns: !!user.learns, teaches: !!user.teaches });
  const home = portal === "/portal" ? (user.face ? "/matches" : "/start") : portal;
  redirect(`${home}?${result.fresh ? "fresh" : "reset"}=1`);
}

const namesSchema = z.object({
  firstName: z.string().trim().min(1, "Enter your first name.").max(NAME_MAX, `Keep it to ${NAME_MAX} characters.`).refine(...withoutPromotion("about")),
  lastName: z.string().trim().min(1, "Enter your last name.").max(NAME_MAX, `Keep it to ${NAME_MAX} characters.`).refine(...withoutPromotion("about")),
});

export async function saveNames(_prev: AccountState, formData: FormData): Promise<AccountState> {
  const user = await requireUser();
  const parsed = namesSchema.safeParse({ firstName: formData.get("firstName") ?? "", lastName: formData.get("lastName") ?? "" });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of parsed.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
    return { fieldErrors };
  }
  const { firstName, lastName } = parsed.data;
  // Other people see the first name only, so it's what display_name holds (lib/names.ts).
  await run(
    "UPDATE users SET name = ?, first_name = ?, last_name = ?, display_name = ? WHERE id = ?",
    joinName(firstName, lastName), firstName, lastName, firstName, user.id,
  );
  refresh();
  return { ok: "Saved." };
}

/**
 * Big changes wait for a link emailed to the account's address (lib/confirmations.ts), 3 links an hour of each kind.
 * The answer for the form: where the link went, and what pressing it does.
 */
async function emailTheLink(user: { id: string; email: string; display_name: string }, details: ChangeDetails): Promise<AccountState> {
  const key = `confirm-send:${details.kind}:${user.id}`;
  if ((await recentAttempts(key, 60)) >= 3) return { error: "We’ve sent you three links in the last hour. Check your spam folder, or try again later." };
  await noteAttempt(key);
  const sent = await askToConfirm(user, details, await siteOrigin());
  if (!sent) return { error: `The email didn’t go through just now, so nothing has changed. Try again in a few minutes, or write to us at ${CONTACT_EMAIL} if it keeps happening.` };
  // A check with Apple or Google counts once: the next change asks again.
  if (!(await hasPassword(user.id))) await spendChecks(user.id);
  const w = changeWords(details, user.email);
  return {
    ok:
      details.kind === "email"
        ? `Almost done: approve it with the link we sent to ${user.email}. Then we’ll send a link to ${details.newEmail} to finish. Until then, we’ll keep using ${user.email}.`
        : `Almost done: open the link we sent to ${user.email} within ${CONFIRM_LINK_MINUTES} minutes and press “${w.button}”. ${w.until}`,
  };
}

/**
 * Starts moving the account to a new address: the current address approves it first (lib/confirmations.ts), unless it
 * was never confirmed (addressApproves), then the new one gets a link, and it's used once the button on the page that
 * link opens is pressed (app/verify-email/use).
 */
export async function changeEmail(_prev: AccountState, formData: FormData): Promise<AccountState> {
  const user = await requireUser();
  const parsed = emailSchema.safeParse(formData.get("email") ?? "");
  if (!parsed.success) return { fieldErrors: { email: parsed.error.issues[0].message } };
  const email = parsed.data;
  if (email === user.email.toLowerCase()) return { fieldErrors: { email: "That’s already your email address." } };
  if (isSampleEmail(email) && sampleAccountsLocked()) return { fieldErrors: { email: SAMPLE_EMAIL_ERROR } };
  const wrong = await checkIdentity(user.id, String(formData.get("password") ?? ""));
  if (wrong) return (await hasPassword(user.id)) ? { fieldErrors: { password: wrong } } : { error: wrong };
  if (await one("SELECT 1 FROM users WHERE email = ?", email)) return { fieldErrors: { email: "There’s already an account with this email address." } };
  if (!(await addressApproves(user))) {
    // Straight to the new address's link: the page it opens has the button that makes the move (app/verify-email/use).
    const key = `confirm-send:email:${user.id}`;
    if ((await recentAttempts(key, 60)) >= 3) return { error: "We’ve sent you three links in the last hour. Check your spam folder, or try again later." };
    await noteAttempt(key);
    const sent = await sendVerification(user, email, await siteOrigin(), { change: true });
    if (!sent) return { error: `The email didn’t go through just now, so nothing has changed. Try again in a few minutes, or write to us at ${CONTACT_EMAIL} if it keeps happening.` };
    if (!(await hasPassword(user.id))) await spendChecks(user.id);
    refresh();
    return { ok: `Almost done: open the link we sent to ${email} within ${CONFIRM_LINK_MINUTES} minutes and press “Use this email address”. Until then, we’ll keep using ${user.email}.` };
  }
  const answer = await emailTheLink(user, { kind: "email", newEmail: email });
  refresh();
  return answer;
}

/**
 * Whether the account's current address has to approve a move to a new one (the user, 2026-12-13: "the OLD address
 * approves first"). An address that was never confirmed proves nothing, and may not be theirs at all: someone who
 * mistyped it when signing up could otherwise never move to their real one, as the approval would go to a stranger's
 * inbox (logic audit, 2026-12-18). So it approves only once confirmed, or when the account has money at stake (sales
 * or a payout account): then a password alone mustn't be enough to take it over. Either way the password (or a fresh
 * check with Google) is needed, and the new address's own link finishes the move.
 */
async function addressApproves(user: { id: string; email_verified_at: string | null }) {
  if (user.email_verified_at) return true;
  if (await one("SELECT 1 FROM payout_accounts WHERE expert_id = ?", user.id)) return true;
  return !!(await one("SELECT 1 FROM payments WHERE expert_id = ? AND status IN ('paid','authorized') LIMIT 1", user.id));
}

export async function changePassword(_prev: AccountState, formData: FormData): Promise<AccountState> {
  const user = await requireUser();
  if (!await hasPassword(user.id)) return { error: "You don’t have a password yet. Use the button below to choose one." };
  const wrong = await checkPassword(user.id, String(formData.get("current") ?? ""));
  if (wrong) return { fieldErrors: { current: wrong } };
  const next = String(formData.get("password") ?? "");
  const problem = await newPasswordProblem(next);
  if (problem) return { fieldErrors: { password: problem } };
  await run("UPDATE users SET password_hash = ? WHERE id = ?", hashPassword(next), user.id);
  await endOtherSessions(user.id);
  const origin = await siteOrigin();
  after(() => sendPasswordChangedNotice(user, origin));
  return { ok: "Password changed. You’re still logged in here, and logged out everywhere else." };
}

/**
 * Deletes a profile, or the whole account (lib/profile-delete.ts, the user's rules of 2026-12-12): someone who learns and
 * teaches chooses which, someone with one profile deletes the account. Needs their password (or a fresh check with
 * Apple or Google) and the "can't be undone" box, and nothing unsettled on the side that's going: sessions booked or asked for,
 * money Blurbule owes them, or money they owe. Then it waits for the link emailed to them (app/actions/confirm.ts
 * deletes it, checking all that again).
 */
export async function deleteAccount(_prev: AccountState, formData: FormData): Promise<AccountState> {
  const user = await requireUser();
  const choices = deleteChoices(user);
  if (!choices.length) return { error: "Staff accounts can’t be deleted here." };
  const choice = (choices.length === 1 ? choices[0] : String(formData.get("what") ?? "")) as DeleteChoice;
  if (!choices.includes(choice)) return { fieldErrors: { what: "Choose what to delete." } };
  if (formData.get("confirm") !== "yes") return { fieldErrors: { confirm: "Tick the box to confirm." } };
  const wrong = await checkIdentity(user.id, String(formData.get("password") ?? ""));
  if (wrong) return await hasPassword(user.id) ? { fieldErrors: { password: wrong } } : { error: wrong };
  const blockers = await blockersFor(user, choice);
  // Earnings too small to send can be given up with a tick (the user, 2026-12-18); anything else is sorted out first.
  const hard = blockers.filter((b) => !b.giveUp);
  if (hard.length) {
    return { error: hard.length === 1 ? hard[0].text : "Not yet: the things listed above need sorting out first." };
  }
  const giveUp = blockers.find((b) => b.giveUp)?.giveUp;
  if (giveUp && formData.get("giveUp") !== "yes") return { fieldErrors: { giveUp: "Tick the box to give it up, or keep your profile until a later sale sends it." } };
  return emailTheLink(user, { kind: "delete", choice, ...(giveUp ? { giveUp: giveUp.cents } : {}) });
}

/** An artist pays what they owe Blurbule by card, Stripe's fee added, so they can delete their artist profile. */
export async function settleUp() {
  const user = await requireUser(["expert"], "/account#delete");
  const p = await createSettlement(user.id);
  redirect(p ? `/checkout/${p.id}` : "/account#delete");
}

/**
 * Emails someone who signed up with Apple or Google the link to choose a password, so they can log in with their email
 * address too. The same link as a reset (lib/account.ts words it for them), and the same limit: 3 an hour.
 */
export async function sendPasswordSetupLink(_prev: AccountState): Promise<AccountState> {
  const user = await requireUser();
  const key = `reset:${user.id}`;
  if ((await recentAttempts(key, 60)) >= 3) return { error: "We’ve sent you three links in the last hour. Check your spam folder, or try again later." };
  await noteAttempt(key);
  const sent = await sendPasswordReset(user, await siteOrigin());
  return sent ? { ok: `Sent. Follow the link we sent to ${user.email} to choose your password.` } : { error: "The email didn’t go through just now. Try again in a few minutes." };
}

/**
 * Disconnects Google, for someone who has a password to log in with instead. Asks for it, as a change to signing in.
 * Then back to the Account page, which says it's disconnected (the form it was sent from is gone from the page by then).
 */
export async function disconnectGoogle(_prev: AccountState, formData: FormData): Promise<AccountState> {
  const user = await requireUser();
  if (!await googleLinkOf(user.id)) redirect("/account?google=disconnected#sign-in");
  if (!await hasPassword(user.id)) return { error: "Choose a password first, so you can still log in once Google is disconnected." };
  const wrong = await checkPassword(user.id, String(formData.get("current") ?? ""));
  if (wrong) return { fieldErrors: { current: wrong } };
  await unlinkGoogle(user.id);
  redirect("/account?google=disconnected#sign-in");
}

/**
 * Disconnects Apple, for someone who has a password to log in with instead, as Google is (above), and ends the
 * connection at Apple too, as Apple asks, when there's a token to end it with (lib/apple.ts).
 */
export async function disconnectApple(_prev: AccountState, formData: FormData): Promise<AccountState> {
  const user = await requireUser();
  const link = await appleLinkOf(user.id);
  if (!link) redirect("/account?apple=disconnected#sign-in");
  if (!await hasPassword(user.id)) return { error: "Choose a password first, so you can still log in once Apple is disconnected." };
  const wrong = await checkPassword(user.id, String(formData.get("current") ?? ""));
  if (wrong) return { fieldErrors: { current: wrong } };
  await unlinkApple(user.id);
  after(() => revokeApple(link.refresh_token, user.id, link.refresh_client));
  redirect("/account?apple=disconnected#sign-in");
}
