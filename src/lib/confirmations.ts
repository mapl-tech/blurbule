import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { one, run, tx, nowIso } from "./db";
import { sendEmail } from "./email";
import { CONTACT_EMAIL } from "./contact";
import { seal, unseal } from "./sealed";
import { accountWords, inSentence, type StoredAccount } from "./payout-account";
import type { DeleteChoice } from "./profile-delete";

// Big changes wait for a link emailed to the account's own address (the user, 2026-12-13: "if someone wants to make a
// big change like delete their account and it is authorized, they have to do an authentication on their email"):
// deleting the account or a profile, saving payout details, deleting face data, and moving to a new email address,
// which the current address approves before the new one gets its own link. Each is checked as usual first (password,
// the tick, nothing unsettled), then waits here. The link works once, for CONFIRM_LINK_MINUTES, and opens a page with
// one last button (app/confirm): opening it changes nothing, as mail programs open links by themselves. Asking again
// stops the earlier link working.

export const CONFIRM_LINK_MINUTES = 30;

/**
 * What deleting someone's face data deletes, on their face profile page and the page its link opens: the one photo both
 * their profiles share (2026-12-14), so a learner sees no matches, and an artist isn't found, until they take a new one.
 * `many`: they still have side photos from before the one-photo set-up.
 */
export function faceDeleteDetail(p: { learns: boolean; teaches: boolean }, many = false) {
  const what = `your ${many ? "photos" : "photo"}, measurements, features, skin tone, undertone and skin type`;
  if (p.learns && p.teaches) {
    return `Permanently deletes ${what}, from both your profiles. You won’t see matches, and learners won’t find you, until you take a new one. Tutorials you’ve made or bought and your sessions stay in your account.`;
  }
  if (p.teaches) return `Permanently deletes ${what}. Learners won’t find you until you take a new one. Your tutorials and sessions stay in your account.`;
  return `Permanently deletes ${what}. Tutorials you’ve bought and your sessions stay in your account.`;
}

export type ChangeDetails =
  /** giveUp: earnings too small for Wise to send, which they ticked to give up (lib/profile-delete.ts Blocker). */
  | { kind: "delete"; choice: DeleteChoice; giveUp?: number }
  // `replacing`: the account payouts go to now, when it works. `held`: theirs sent a payout back, or Wise refused it, so
  // nothing goes anywhere until the new one is saved.
  | { kind: "payout"; account: StoredAccount; replacing: string | null; held?: boolean }
  | { kind: "face"; side: "learner" | "artist" }
  | { kind: "email"; newEmail: string };
export type ChangeKind = ChangeDetails["kind"];

export type PendingChange = { tokenHash: string; userId: string; email: string; expiresAt: string; details: ChangeDetails };

type Person = { id: string; email: string; display_name: string };

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** "Checking account ending 6789" or "Canadian dollar account ending 6789", for a payout account waiting to be confirmed. */
export const storedAccountWords = (a: StoredAccount) =>
  accountWords({ method: a.method, account_type: a.accountType, account_last4: a.last4, currency: a.currency });

/** What each change is called, and the last button that makes it (the email and the confirm page say the same). */
export function changeWords(d: ChangeDetails, currentEmail: string) {
  switch (d.kind) {
    case "delete": {
      const what = d.choice === "account" ? "your account" : d.choice === "learner" ? "your learner profile" : "your artist profile";
      return {
        subject: d.choice === "account" ? "Confirm deleting your Blurbule account" : `Confirm deleting ${what}`,
        asked: `You asked to delete ${what} on Blurbule.`,
        title: d.choice === "account" ? "Delete your account?" : d.choice === "learner" ? "Delete your learner profile?" : "Delete your artist profile?",
        button: d.choice === "account" ? "Delete my account" : d.choice === "learner" ? "Delete my learner profile" : "Delete my artist profile",
        until: "Until then, nothing is deleted.",
      };
    }
    case "payout": {
      const next = inSentence(storedAccountWords(d.account));
      return {
        subject: "Confirm your new payout details",
        asked: `You asked us to send your Blurbule payouts to your ${next}.`,
        title: "Save your new payout details?",
        button: "Save payout details",
        until: d.replacing
          ? `Until then, your payouts keep going to your ${inSentence(d.replacing)}.`
          : d.held
            ? "Until then, nothing is sent."
            : "Until then, nothing is saved.",
      };
    }
    case "face":
      return {
        subject: "Confirm deleting your face data",
        asked: "You asked to delete your face photo and face data on Blurbule: your photo, measurements, features, skin tone, undertone and skin type.",
        title: "Delete your face data?",
        button: "Delete my face data",
        until: "Until then, nothing is deleted.",
      };
    case "email":
      return {
        subject: "Approve your new email address",
        asked: `You asked to change your Blurbule email address from ${currentEmail} to ${d.newEmail}.`,
        title: "Change your email address?",
        button: "Approve the change",
        until: `Once you approve, we’ll send a link to ${d.newEmail} to finish. Until then, we keep using this address.`,
      };
  }
}

/**
 * Starts a big change: emails the link that finishes it to the account's address. False when the email didn't go
 * through, and nothing is left waiting then.
 */
export async function askToConfirm(user: Person, details: ChangeDetails, origin: string): Promise<boolean> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  await tx(async () => {
    await run("DELETE FROM confirmations WHERE user_id = ? AND kind = ? AND used_at IS NULL", user.id, details.kind);
    await run(
      "INSERT INTO confirmations (token_hash, user_id, kind, details, email, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      tokenHash, user.id, details.kind, seal(JSON.stringify(details)), user.email, new Date(Date.now() + CONFIRM_LINK_MINUTES * 60_000).toISOString(),
    );
  });
  const w = changeWords(details, user.email);
  const sent = await sendEmail({
    to: user.email,
    subject: w.subject,
    paragraphs: [`Hi ${user.display_name},`, w.asked, `To make sure it’s you, open the link below and press “${w.button}”. ${w.until}`],
    action: { label: details.kind === "email" ? "Approve the change" : "Confirm it’s me", url: `${origin}/confirm?token=${token}` },
    footnote: `The link works once, for ${CONFIRM_LINK_MINUTES} minutes. If you didn’t ask for this, don’t open the link: nothing changes without it. But someone may have logged in to your account, so change your password and write to us at ${CONTACT_EMAIL}.`,
    replyTo: CONTACT_EMAIL,
  });
  if (!sent) await run("DELETE FROM confirmations WHERE token_hash = ?", tokenHash);
  return sent;
}

type Row = { token_hash: string; user_id: string; email: string; expires_at: string; details: string };

function toChange(r: Row | undefined): PendingChange | undefined {
  if (!r) return undefined;
  try {
    return { tokenHash: r.token_hash, userId: r.user_id, email: r.email, expiresAt: r.expires_at, details: JSON.parse(unseal(r.details)) as ChangeDetails };
  } catch {
    // Sealed with a key this server doesn't have: as good as expired.
    return undefined;
  }
}

/** A link's change while it still works: not used, not expired. */
export async function pendingChange(token: string): Promise<PendingChange | undefined> {
  if (!token || token.length > 100) return undefined;
  return toChange(
    await one<Row>(
      "SELECT token_hash, user_id, email, expires_at, details FROM confirmations WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?",
      hashToken(token), nowIso(),
    ),
  );
}

/** Someone's change of one kind still waiting for its link, if there is one (the Account page shows a move to a new address). */
export async function waitingChange(userId: string, kind: ChangeKind): Promise<PendingChange | undefined> {
  return toChange(
    await one<Row>(
      `SELECT token_hash, user_id, email, expires_at, details FROM confirmations
        WHERE user_id = ? AND kind = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1`,
      userId, kind, nowIso(),
    ),
  );
}

/** Marks a link used and wipes what it held. False if it was used already, so two presses can't both go through. */
export async function spendChange(tokenHash: string): Promise<boolean> {
  return (await run("UPDATE confirmations SET used_at = ?, details = '' WHERE token_hash = ? AND used_at IS NULL", nowIso(), tokenHash)).changes === 1;
}

/** Puts a used link back, when what it confirms couldn't be finished just then, so the button can be pressed again. */
export async function restoreChange(tokenHash: string, details: ChangeDetails) {
  await run("UPDATE confirmations SET used_at = NULL, details = ? WHERE token_hash = ?", seal(JSON.stringify(details)), tokenHash);
}
