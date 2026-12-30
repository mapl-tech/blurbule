import "server-only";
import { one } from "./db";
import { verifyPassword, type Role } from "./auth";
import { clearAttempts, noteAttempt, recentAttempts } from "./limits";
import { clientIp } from "./site";
import { isSampleEmail, sampleAccountsLocked } from "./site-url";

/** How many wrong passwords, in how many minutes, before logging in waits: per address, and per network address. */
const LOGIN_TRIES = { email: 5, ip: 30, minutes: 15 };

/**
 * What a wrong email or password is told, with the other ways in the page offers (the site's, or the iPhone app's
 * login): someone who signed up with Apple or Google has no password until they choose one.
 */
export function noMatchText(ways: { apple: boolean; google: boolean }) {
  const base = "That email and password don’t match an account.";
  if (ways.apple && ways.google) return `${base} Signed up with Apple or Google? Use that button above.`;
  if (ways.apple) return `${base} Signed up with Apple? Use Continue with Apple above.`;
  if (ways.google) return `${base} Signed up with Google? Use Continue with Google above.`;
  return base;
}

export type LoginResult =
  | { ok: true; user: { id: string; role: Role; learns: boolean; teaches: boolean } }
  | { ok: false; error: string; locked?: boolean };

/**
 * Checks an email and password, for the site's login form (actions/auth.ts) and the iPhone app's (api/app/session) alike,
 * so both keep the same limits and answers. `noMatch` is what a wrong address or password is told: each says where else
 * someone who signed up with Apple or Google can log in (noMatchText).
 */
export async function passwordLogin(rawEmail: string, rawPassword: string, noMatch: string): Promise<LoginResult> {
  const email = rawEmail.trim().toLowerCase().slice(0, 254);
  const password = rawPassword.slice(0, 200);
  if (!email || !password) return { ok: false, error: "Enter your email and password." };
  const emailKey = `login:${email}`;
  const ipKey = `login-ip:${await clientIp()}`;
  if (await recentAttempts(emailKey, LOGIN_TRIES.minutes) >= LOGIN_TRIES.email || await recentAttempts(ipKey, LOGIN_TRIES.minutes) >= LOGIN_TRIES.ip) {
    return { ok: false, error: "Too many tries. Wait 15 minutes and try again, or reset your password.", locked: true };
  }
  const user = await one<{ id: string; password_hash: string; role: Role; learns: number; teaches: number }>(
    "SELECT id, password_hash, role, learner_since IS NOT NULL AS learns, artist_since IS NOT NULL AS teaches FROM users WHERE email = ?",
    email,
  );
  if (!user || !verifyPassword(password, user.password_hash)) {
    await noteAttempt(emailKey);
    await noteAttempt(ipKey);
    // The same answer whatever went wrong, so the form can't be used to find out who has an account, or how they log in.
    return { ok: false, error: noMatch };
  }
  // The sample accounts' shared password is public, so on a live site they stay out (src/lib/site-url.ts).
  if (isSampleEmail(email) && sampleAccountsLocked()) return { ok: false, error: "Sample accounts can’t log in on the live site." };
  await clearAttempts(emailKey);
  return { ok: true, user: { id: user.id, role: user.role, learns: !!user.learns, teaches: !!user.teaches } };
}
