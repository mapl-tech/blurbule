import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { one, run, tx, nowIso } from "./db";
import { accountEmailChanged, accountEmailConfirmed } from "./newsletter";
import { sendEmail } from "./email";
import { CONTACT_EMAIL } from "./contact";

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
  const token = await issueToken(user.id, "verify", email, VERIFY_DAYS * 86_400_000);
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
      ? [`Hi ${user.display_name},`, "Follow the link below to start using this address for Blurbule. Until you do, we’ll keep using your old one."]
      : [`Hi ${user.display_name},`, `Welcome to Blurbule. ${why}${newsletter ? " Confirming also starts the newsletter you asked for." : ""}`],
    action: { label: opts.change ? "Use this email address" : "Confirm my email", url: `${origin}/verify-email/${token}` },
    footnote: `The link works for ${VERIFY_DAYS} days. If you didn’t ${opts.change ? "ask for this" : "sign up for Blurbule"}, you can ignore this email.`,
  });
}

export type ConfirmResult = { ok: true; userId: string; changedFrom?: string } | { ok: false; reason: "expired" | "taken" };

/**
 * Follows a confirmation link. For the account's own address it marks the email confirmed; for a new address it
 * becomes the account's email, unless another account has started using it in the meantime.
 */
export async function confirmEmail(token: string): Promise<ConfirmResult> {
  const t = await liveToken(token, "verify");
  if (!t) return { ok: false, reason: "expired" };
  const user = await one<{ email: string }>("SELECT email FROM users WHERE id = ?", t.user_id);
  if (!user) return { ok: false, reason: "expired" };
  const change = user.email.toLowerCase() !== t.email.toLowerCase();
  if (change && await one("SELECT 1 FROM users WHERE email = ? AND id != ?", t.email, t.user_id)) return { ok: false, reason: "taken" };
  const done = await tx(async () => {
    if (!await spendToken(t.token_hash)) return false;
    if (change) await run("UPDATE users SET email = ?, email_verified_at = ? WHERE id = ?", t.email, nowIso(), t.user_id);
    else await run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?", nowIso(), t.user_id);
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
  return { ok: true, userId: t.user_id, changedFrom: change ? user.email : undefined };
}

/** Tells the old address that the account moved, so a change someone else made doesn't go unnoticed. */
export function sendEmailChangedNotice(oldEmail: string, newEmail: string, name: string) {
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
 * Sends the link for choosing a new password, or a first one for someone who signed up with Google and has none yet
 * (password_hash 'none', lib/auth.ts): then they can log in with their email address too.
 */
export async function sendPasswordReset(user: Person & { email: string }, origin: string) {
  const token = await issueToken(user.id, "reset", user.email, RESET_MINUTES * 60_000);
  const stored = (await one<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", user.id))?.password_hash;
  if (!stored?.startsWith("scrypt:")) {
    return sendEmail({
      to: user.email,
      subject: "Choose a password for Blurbule",
      paragraphs: [
        `Hi ${user.display_name},`,
        "You log in to Blurbule with Google. To log in with your email address and a password too, choose one with the link below.",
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

/** Uses a reset link: the new password is saved and the account is logged out everywhere. Null if the link no longer works. */
export async function spendResetToken(token: string, passwordHash: string): Promise<{ userId: string } | null> {
  const t = await liveToken(token, "reset");
  if (!t) return null;
  const done = await tx(async () => {
    if (!await spendToken(t.token_hash)) return null;
    await run("UPDATE users SET password_hash = ? WHERE id = ?", passwordHash, t.user_id);
    // The link went to their inbox, so following it also confirms the address.
    await run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ? AND email = ?", nowIso(), t.user_id, t.email);
    await run("DELETE FROM sessions WHERE user_id = ?", t.user_id);
    return { userId: t.user_id };
  });
  if (done) await accountEmailConfirmed(done.userId).catch((err) => console.error(`[account] Couldn't start the newsletter for account ${done.userId}.`, err));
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

