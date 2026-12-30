import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { one, run, tx, nowIso } from "./db";
import { accountEmailChanged, accountEmailConfirmed, dropPendingSignup } from "./newsletter";
import { deleteFace } from "./queries";
import { joinName } from "./names";
import { sendEmail } from "./email";
import { CONTACT_EMAIL } from "./contact";
import { CONFIRM_LINK_MINUTES } from "./confirmations";

// Links sent by email: confirming an address, and resetting a password. Each works once, until it expires, and asking
// for a new one stops the older ones working.

export const VERIFY_DAYS = 3;
export const RESET_MINUTES = 60;

type Purpose = "verify" | "reset";
type TokenRow = { token_hash: string; user_id: string; email: string };

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

async function issueToken(userId: string, purpose: Purpose, email: string, lifetimeMs: number) {
  const token = randomBytes(32).toString("base64url");
  await tx(async () => {
    await run("DELETE FROM email_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL", userId, purpose);
    await run(
      "INSERT INTO email_tokens (token_hash, user_id, purpose, email, expires_at) VALUES (?, ?, ?, ?, ?)",
      hashToken(token), userId, purpose, email, new Date(Date.now() + lifetimeMs).toISOString(),
    );
  });
  return token;
}

/** The link's details while it still works: not used, not expired. */
export async function liveToken(token: string, purpose: Purpose) {
  if (!token || token.length > 100) return undefined;
  return await one<TokenRow>(
    "SELECT token_hash, user_id, email FROM email_tokens WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?",
    hashToken(token), purpose, nowIso(),
  );
}

/** Marks a link used. False if it had already been used, so two clicks at once can't both go through. */
async function spendToken(tokenHash: string) {
  return (await run("UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL", nowIso(), tokenHash)).changes === 1;
}

/** An address waiting to be confirmed for this account (a new one they're moving to, or their first), if there is one. */
export async function pendingEmail(userId: string) {
  return (await one<{ email: string }>(
    "SELECT email FROM email_tokens WHERE user_id = ? AND purpose = 'verify' AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1",
    userId, nowIso(),
  ))?.email;
}

/** `learns`: whether they're on the learning side (one account can learn and teach); else judged by the side they signed up on. */
type Person = { id: string; display_name: string; role: string; learns?: boolean };

/** Sends the link that confirms an address: the account's own, or a new one it's moving to. */
export async function sendVerification(user: Person, email: string, origin: string, opts: { change?: boolean } = {}) {
  // A move to a new address is a big change, so its link lasts as long as the others (the terms: "The link works once,
  // for 30 minutes"; logic audit 2026-12-18, #39). Confirming the address an account signed up with keeps VERIFY_DAYS.
  const token = await issueToken(user.id, "verify", email, opts.change ? CONFIRM_LINK_MINUTES * 60_000 : VERIFY_DAYS * 86_400_000);
  // They ticked the newsletter box when signing up: it starts once this is confirmed (lib/newsletter.ts).
  const newsletter =
    !opts.change &&
    !!(await one("SELECT 1 FROM newsletter_subscribers WHERE lower(email) = lower(?) AND status = 'pending' AND source IN ('signup','checkout')", email));
  const why =
    (user.learns ?? user.role === "learner")
      ? "Confirm your email address so we know it’s yours. You’ll need to before you unlock a tutorial or book a live session."
      : "Confirm your email address so we know it’s yours. It’s where we send your bookings and anything about your payouts.";
  return sendEmail({
    to: email,
    subject: opts.change ? "Confirm your new email address" : "Confirm your email for Blurbule",
    paragraphs: opts.change
      ? [`Hi ${user.display_name},`, "Open the link below and press “Use this email address” to start using this address for Blurbule. Until you do, we’ll keep using your old one."]
      : [`Hi ${user.display_name},`, `Welcome to Blurbule. ${why}${newsletter ? " Confirming also starts the newsletter you asked for." : ""}`],
    // A move opens a page with the button that makes it (app/verify-email/use), as it changes how they log in.
    action: {
      label: opts.change ? "Use this email address" : "Confirm my email",
      url: opts.change ? `${origin}/verify-email/use?token=${token}` : `${origin}/verify-email/${token}`,
    },
    footnote: opts.change
      ? `The link works once, for ${CONFIRM_LINK_MINUTES} minutes. If you didn’t ask for this, you can ignore this email.`
      : `The link works for ${VERIFY_DAYS} days. If you didn’t sign up for Blurbule, you can ignore this email.`,
  });
}

/**
 * A link that moves an account to a new address, while it still works: where from and where to. Following it doesn't
 * make the move, as mail programs open links by themselves; the button on the page it opens does (the user, 2026-12-13:
 * "nothing happens on just opening it"). Undefined for any other link, or one that no longer works.
 */
export async function newAddressLink(token: string) {
  const t = await liveToken(token, "verify");
  if (!t) return undefined;
  const user = await one<{ email: string }>("SELECT email FROM users WHERE id = ? AND password_hash != 'deleted'", t.user_id);
  if (!user || user.email.toLowerCase() === t.email.toLowerCase()) return undefined;
  return { from: user.email, to: t.email };
}

/** `oldConfirmed`: whether the address it moved from had ever been confirmed (sendEmailChangedNotice). */
export type ConfirmResult = { ok: true; userId: string; changedFrom?: string; oldConfirmed?: boolean } | { ok: false; reason: "expired" | "taken" };

/**
 * Follows a confirmation link. For the account's own address it marks the email confirmed; for a new address it
 * becomes the account's email, unless another account has started using it in the meantime.
 */
export async function confirmEmail(token: string): Promise<ConfirmResult> {
  const t = await liveToken(token, "verify");
  if (!t) return { ok: false, reason: "expired" };
  const user = await one<{ email: string; email_verified_at: string | null }>("SELECT email, email_verified_at FROM users WHERE id = ?", t.user_id);
  if (!user) return { ok: false, reason: "expired" };
  const change = user.email.toLowerCase() !== t.email.toLowerCase();
  if (change && await one("SELECT 1 FROM users WHERE email = ? AND id != ?", t.email, t.user_id)) return { ok: false, reason: "taken" };
  const done = await tx(async () => {
    if (!await spendToken(t.token_hash)) return false;
    if (change) {
      await run("UPDATE users SET email = ?, email_verified_at = ? WHERE id = ?", t.email, nowIso(), t.user_id);
      // Links already sent to the old address (a password reset, a big change waiting for approval) stop working: that
      // inbox isn't theirs to use any more, and may never have been (an address that was never confirmed).
      await run("DELETE FROM email_tokens WHERE user_id = ? AND used_at IS NULL AND lower(email) != lower(?)", t.user_id, t.email);
      await run("DELETE FROM confirmations WHERE user_id = ? AND used_at IS NULL AND lower(email) != lower(?)", t.user_id, t.email);
    } else {
      await run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?", nowIso(), t.user_id);
    }
    return true;
  });
  if (!done) return { ok: false, reason: "expired" };
  // Their newsletter moves with the address, and one asked for when signing up starts now it's confirmed.
  try {
    if (change) await accountEmailChanged(user.email, t.email);
    await accountEmailConfirmed(t.user_id);
  } catch (err) {
    console.error(`[account] Couldn't bring the newsletter up to date for account ${t.user_id}.`, err);
  }
  return { ok: true, userId: t.user_id, changedFrom: change ? user.email : undefined, oldConfirmed: change ? !!user.email_verified_at : undefined };
}

/** Tells the old address that the account moved, so a change someone else made doesn't go unnoticed. */
export function sendEmailChangedNotice(oldEmail: string, newEmail: string, name: string, oldConfirmed = true) {
  // An address that was never confirmed may not be theirs at all (a typo when signing up: actions/account.ts,
  // addressApproves), so it isn't told their name or where the account went.
  if (!oldConfirmed) {
    return sendEmail({
      to: oldEmail,
      subject: "A Blurbule account moved away from this email address",
      paragraphs: [
        "Hi,",
        "A Blurbule account that used this email address now uses a different one, so we won’t email you here about it again.",
        `If that account is yours and you didn’t make this change, write to us at ${CONTACT_EMAIL} straight away.`,
      ],
      replyTo: CONTACT_EMAIL,
    });
  }
  return sendEmail({
    to: oldEmail,
    subject: "Your Blurbule email address was changed",
    paragraphs: [
      `Hi ${name},`,
      `Your Blurbule account now uses ${newEmail}, and we’ll send everything there from now on.`,
      `If you didn’t make this change, write to us at ${CONTACT_EMAIL} straight away.`,
    ],
    replyTo: CONTACT_EMAIL,
  });
}

/**
 * Sends the link for choosing a new password, or a first one for someone who signed up with Apple or Google and has none
 * yet (password_hash 'none', lib/auth.ts): then they can log in with their email address too.
 */
export async function sendPasswordReset(user: Person & { email: string }, origin: string) {
  const token = await issueToken(user.id, "reset", user.email, RESET_MINUTES * 60_000);
  const stored = (await one<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", user.id))?.password_hash;
  if (!stored?.startsWith("scrypt:")) {
    const ways = await one<{ apple: number; google: number }>(
      `SELECT COUNT(*) FILTER (WHERE provider = 'apple') AS apple, COUNT(*) FILTER (WHERE provider = 'google') AS google
         FROM sign_in_links WHERE user_id = ?`,
      user.id,
    );
    const by = ways && Number(ways.apple) > 0 && !(Number(ways.google) > 0) ? "Apple" : ways && Number(ways.apple) > 0 ? "Apple and Google" : "Google";
    return sendEmail({
      to: user.email,
      subject: "Choose a password for Blurbule",
      paragraphs: [
        `Hi ${user.display_name},`,
        `You log in to Blurbule with ${by}. To log in with your email address and a password too, choose one with the link below.`,
      ],
      action: { label: "Choose a password", url: `${origin}/reset-password/${token}` },
      footnote: "The link works once, for 1 hour. If you didn’t ask for this, you can ignore this email: nothing has changed.",
    });
  }
  return sendEmail({
    to: user.email,
    subject: "Reset your Blurbule password",
    paragraphs: [`Hi ${user.display_name},`, "We got a request to reset the password for your Blurbule account. If it was you, choose a new password with the link below."],
    action: { label: "Choose a new password", url: `${origin}/reset-password/${token}` },
    footnote: "The link works once, for 1 hour. If you didn’t ask for this, you can ignore this email: your password hasn’t changed.",
  });
}

/** SQL: the account, when nobody has confirmed its address yet, and that address is this one. */
const UNPROVEN = "SELECT 1 AS x FROM users WHERE id = ? AND email_verified_at IS NULL AND lower(email) = lower(?) AND password_hash != 'deleted'";

/**
 * Whether a reset link is the first proof of its account's address: nobody had confirmed it, so whoever made the account
 * may have mistyped their own, and the link went to someone else (startFresh). Then the form asks for their name too.
 */
export async function resetIsFirstProof(token: string) {
  const t = await liveToken(token, "reset");
  return !!t && !!(await one(UNPROVEN, t.user_id, t.email));
}

/** Saves the names someone gives: other people see the first only, so it's what display_name holds (lib/names.ts). */
export async function setNames(userId: string, firstName: string, lastName: string) {
  await run(
    "UPDATE users SET name = ?, first_name = ?, last_name = ?, display_name = ? WHERE id = ?",
    joinName(firstName, lastName), firstName, lastName, firstName, userId,
  );
}

/**
 * Someone has just proved an address nobody had confirmed, with a reset link or with Google. Whoever made the account
 * may have mistyped their own address, so it now belongs to a stranger (the user, 2026-12-18, asked whether the
 * stranger's way in should clear the face photo and names: "yes"). The names were replaced already (the reset form asks
 * for them; Google gives them); the face photo, and everything worked out from it, goes here, and a newsletter sign-up
 * made with the address isn't started, as its owner never asked for it. Nothing paid for can be on the account: paying
 * needs a confirmed address (app/actions/commerce.ts). If it was the same person after all, they take a new photo.
 */
export async function startFresh(userId: string, email: string) {
  await dropPendingSignup(email).catch((err) => console.error(`[account] Couldn't drop the newsletter sign-up for account ${userId}.`, err));
  await deleteFace(userId);
}

/**
 * Uses a reset link: the new password is saved and the account is logged out everywhere. Null if the link no longer
 * works; "names" when the link is the first proof of the address (resetIsFirstProof) and no names came with it.
 * `fresh`: it was, so the account started fresh (startFresh).
 */
export async function spendResetToken(
  token: string,
  passwordHash: string,
  names?: { firstName: string; lastName: string },
): Promise<{ userId: string; fresh: boolean } | "names" | null> {
  const t = await liveToken(token, "reset");
  if (!t) return null;
  const done = await tx(async () => {
    const fresh = !!(await one(UNPROVEN, t.user_id, t.email));
    if (fresh && !names) return "names" as const;
    if (!await spendToken(t.token_hash)) return null;
    await run("UPDATE users SET password_hash = ? WHERE id = ?", passwordHash, t.user_id);
    if (fresh && names) await setNames(t.user_id, names.firstName, names.lastName);
    // The link went to their inbox, so following it also confirms the address.
    await run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ? AND email = ?", nowIso(), t.user_id, t.email);
    await run("DELETE FROM sessions WHERE user_id = ?", t.user_id);
    return { userId: t.user_id, fresh };
  });
  if (done === "names" || !done) return done;
  if (done.fresh) await startFresh(done.userId, t.email);
  else await accountEmailConfirmed(done.userId).catch((err) => console.error(`[account] Couldn't start the newsletter for account ${done.userId}.`, err));
  return done;
}

/** Tells someone their password changed, with the way back in if it wasn't them. */
export function sendPasswordChangedNotice(user: { email: string; display_name: string }, origin: string) {
  return sendEmail({
    to: user.email,
    subject: "Your Blurbule password was changed",
    paragraphs: [
      `Hi ${user.display_name},`,
      "The password for your Blurbule account was just changed, and every other device was logged out.",
      `If this wasn’t you, reset your password now and write to us at ${CONTACT_EMAIL}.`,
    ],
    action: { label: "Reset my password", url: `${origin}/forgot-password` },
    replyTo: CONTACT_EMAIL,
  });
}

