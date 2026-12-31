import "server-only";
import { run } from "./db";
import { parseHeardAbout } from "./heard-about";

/** Keeps the answer on a new account. Never fails the sign-up: a problem is only logged. */
export async function saveHeardAbout(userId: string, choice: unknown, other: unknown) {
  const { heard, other: text } = parseHeardAbout(choice, other);
  if (!heard) return;
  await run("UPDATE users SET heard_about = ?, heard_about_other = ? WHERE id = ?", heard, text, userId).catch((err) =>
    console.error(`[signup] Couldn't save how account ${userId} heard about us.`, err),
  );
}

/**
 * Someone who signed up with Google (or Apple, when Apple shared their name) never saw the sign-up form, so they're asked
 * once after signing up (the user, 2026-12-30): on a page of the site (components/HeardAsk.tsx) or by the iPhone app's
 * one-time card (api/app/heard), whichever they see first. Never fails the sign-up: a problem is only logged, and the
 * question simply isn't asked.
 */
export async function markHeardAsk(userId: string) {
  await run("UPDATE users SET heard_prompt = 'due' WHERE id = ? AND heard_about IS NULL AND heard_prompt IS NULL", userId).catch(
    (err) => console.error(`[signup] Couldn't mark account ${userId} to be asked how they heard about us.`, err),
  );
}
