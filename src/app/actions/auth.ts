"use server";

import { redirect } from "next/navigation";
import { sitePathOrNull } from "@/lib/paths";
import { after } from "next/server";
import { z } from "zod";
import { withoutPromotion } from "@/lib/self-promotion";
import { one, run, newId, nowIso, tx } from "@/lib/db";
import { NO_PASSWORD, hashPassword, verifyPassword, startSession, endSession, getCurrentUser, homeFor, type Role } from "@/lib/auth";
import { newPasswordProblem } from "@/lib/pwned";
import type { Side } from "@/lib/sides";
import { sendVerification } from "@/lib/account";
import { clearAttempts, noteAttempt, recentAttempts } from "@/lib/limits";
import { clientIp, siteOrigin } from "@/lib/site";
import { parseShades, shadesQuery } from "@/lib/face";
import { NAME_MAX, joinName } from "@/lib/names";
import { isSampleEmail, sampleAccountsLocked, SAMPLE_EMAIL_ERROR } from "@/lib/site-url";
import { dropPendingSignup, googleConfigured, googleUserOf, pendingSignup } from "@/lib/google";
import { subscribeAccount } from "@/lib/newsletter";

export type AuthState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; locked?: boolean } | undefined;

const signupSchema = z.object({
  // Asked separately; other people only ever see the first name (lib/names.ts).
  firstName: z.string().trim().min(1, "Enter your first name.").max(NAME_MAX, `Keep it to ${NAME_MAX} characters.`).refine(...withoutPromotion("about")),
  lastName: z.string().trim().min(1, "Enter your last name.").max(NAME_MAX, `Keep it to ${NAME_MAX} characters.`).refine(...withoutPromotion("about")),
  email: z.string().trim().toLowerCase().email("Enter a full email address, like name@example.com.").max(254),
  timezone: z.string().max(64).optional(),
});

function validTimezone(tz?: string) {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/**
 * Adds an account: to learn, to teach or both. Creating it agrees to the Terms of Service (the note above the button
 * says so), so when is kept. Signed up with Google, the address is already confirmed and there's no password yet
 * (NO_PASSWORD), and the Google account is connected in the same step. `newsletter`: they ticked the newsletter box,
 * so they're subscribed once the address is confirmed (lib/newsletter.ts, subscribeAccount).
 */
async function insertAccount(a: {
  email: string;
  passwordHash: string;
  firstName: string;
  lastName: string;
  sides: Side[];
  timezone?: string;
  google?: { sub: string; email: string };
  newsletter?: boolean;
}) {
  const learns = a.sides.includes("learner");
  const teaches = a.sides.includes("artist");
  // The side they signed up on; someone on both starts by learning (their photos first, then their artist profile).
  const role: Role = learns ? "learner" : "expert";
  const id = newId();
  const now = nowIso();
  await tx(async () => {
    await run(
      `INSERT INTO users (id, email, password_hash, name, first_name, last_name, display_name, role, timezone, terms_accepted_at, learner_since, artist_since, email_verified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, a.email, a.passwordHash, joinName(a.firstName, a.lastName), a.firstName, a.lastName, a.firstName, role, validTimezone(a.timezone), now,
      learns ? now : null, teaches ? now : null, a.google ? now : null,
    );
    if (teaches) await run("INSERT INTO expert_profiles (user_id) VALUES (?)", id);
    if (a.google) {
      await run("INSERT INTO sign_in_links (provider, subject, user_id, email, last_used_at) VALUES ('google', ?, ?, ?, ?)", a.google.sub, id, a.google.email, now);
    }
  });
  // Apart from the account: if the newsletter can't be saved, the account still stands.
  if (a.newsletter) {
    await subscribeAccount(a.email, "signup", !!a.google).catch((err) => console.error(`[signup] Couldn't save the newsletter box for account ${id}.`, err));
  }
  return { id, role, learns };
}

/**
 * Makes the account: to learn, to teach or both (the sign-up page's boxes; the face wizard's form is for learning). Every
 * problem is reported at once, the password's included: the rules, then whether it has leaked in a data breach.
 */
async function createAccount(formData: FormData): Promise<AuthState & { sides?: Side[] }> {
  const parsed = signupSchema.safeParse(Object.fromEntries(formData));
  const fieldErrors: Record<string, string> = {};
  if (!parsed.success) for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
  const chosen = formData.getAll("side");
  const sides = (["learner", "artist"] as const).filter((s) => chosen.includes(s));
  if (!sides.length) fieldErrors.side = "Choose learn, teach or both.";
  const password = String(formData.get("password") ?? "");
  const weak = await newPasswordProblem(password);
  if (weak) fieldErrors.password = weak;
  if (parsed.success) {
    const { email } = parsed.data;
    if (isSampleEmail(email) && sampleAccountsLocked()) fieldErrors.email = SAMPLE_EMAIL_ERROR;
    // One account can learn and teach, so the way on is logging in to it, whichever side it's on now.
    else if (await one("SELECT 1 FROM users WHERE email = ?", email))
      fieldErrors.email = `There’s already an account with this email. Log in, and you can ${sides.length === 2 ? "learn and teach" : sides[0] === "artist" ? "teach" : "learn"} with the same account.`;
  }
  if (!parsed.success || Object.keys(fieldErrors).length) return { fieldErrors };
  const { firstName, lastName, email, timezone } = parsed.data;
  const { id, role, learns } = await insertAccount({
    email,
    passwordHash: hashPassword(password),
    firstName,
    lastName,
    sides,
    timezone,
    newsletter: formData.get("newsletter") === "yes",
  });
  await startSession(id);
  // The link to confirm their email goes out once the page has answered, so signing up doesn't wait on the email.
  const origin = await siteOrigin();
  const person = { id, display_name: firstName, role, learns };
  after(() => sendVerification(person, email, origin));
  return { ok: true, sides: [...sides] };
}

/** Where to go once logged in or signed up (?next), but only a path on this site (lib/paths.ts). */
const sitePath = (value: FormDataEntryValue | null) => sitePathOrNull(value);

/**
 * Signup page: creates the account, then sends people to their first step, setting up their face profile. Shades
 * confirmed on the skin tone finder come along, so they're saved with the profile. A learner sent to log in partway
 * through something, who signed up instead, goes straight back to it (pages that need a face profile send them on to
 * take their photo). A new artist always starts with their own setup. Someone on both takes one photo, on /start, for
 * both profiles, then goes straight on to their artist profile.
 */
export async function signup(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const result = await createAccount(formData);
  if (!result?.ok) return result;
  redirect(afterSignup(result.sides ?? [], sitePath(formData.get("next")), parseShades(formData.getAll("depth"))));
}

/** Where a new account goes first (see signup), whichever way it was made. */
function afterSignup(sides: Side[], next: string | null, shades: number[] | null) {
  if (next && sides.includes("learner") && !/^\/(studio|admin)(\/|\?|$)/.test(next)) return next;
  const query = [sides.length === 2 ? "then=artist" : "", shades ? shadesQuery(shades) : ""].filter(Boolean).join("&");
  return `${sides.includes("learner") ? "/start" : "/studio/onboarding"}${query ? `?${query}` : ""}`;
}

const googleSignupSchema = signupSchema.pick({ firstName: true, lastName: true, timezone: true });

/**
 * Finishes signing up with Google (/signup/google): their names, as Google gave them or corrected, and whether they're
 * here to learn, teach or both. The email address is the one Google confirmed, so it's confirmed here too, and there's
 * no password until they choose one. Then on, as from the sign-up form.
 */
export async function finishGoogleSignup(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const pending = await pendingSignup();
  if (!pending) return { error: "This sign-up has expired. Start again with Continue with Google.", locked: true };
  const parsed = googleSignupSchema.safeParse(Object.fromEntries(formData));
  const fieldErrors: Record<string, string> = {};
  if (!parsed.success) for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
  const chosen = formData.getAll("side");
  const sides = (["learner", "artist"] as const).filter((s) => chosen.includes(s));
  if (!sides.length) fieldErrors.side = "Choose learn, teach or both.";
  if (!parsed.success || Object.keys(fieldErrors).length) return { fieldErrors };
  // Made in the meantime, in another tab: logging in with Google opens it.
  if (await one("SELECT 1 FROM users WHERE email = ?", pending.email) || await googleUserOf(pending.subject)) {
    await dropPendingSignup(pending.token_hash);
    return { error: "There’s already an account with this email address. Log in with Google to open it.", locked: true };
  }
  const { firstName, lastName, timezone } = parsed.data;
  const { id } = await insertAccount({
    email: pending.email,
    passwordHash: NO_PASSWORD,
    firstName,
    lastName,
    sides: [...sides],
    timezone,
    google: { sub: pending.subject, email: pending.email },
    newsletter: formData.get("newsletter") === "yes",
  });
  await dropPendingSignup(pending.token_hash);
  await startSession(id);
  redirect(afterSignup([...sides], sitePath(pending.next), parseShades(new URLSearchParams(pending.shades ?? "").getAll("depth"))));
}

/** Used inside the face-scan flow, which saves the profile itself straight after. */
export async function signupInline(_prev: AuthState, formData: FormData): Promise<AuthState> {
  return createAccount(formData);
}

/** Wrong passwords allowed before logging in is paused for 15 minutes: per email address, and per connection. */
const LOGIN_TRIES = { email: 5, ip: 30, minutes: 15 };

export async function login(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase().slice(0, 254);
  const password = String(formData.get("password") ?? "").slice(0, 200);
  if (!email || !password) return { error: "Enter your email and password." };
  const emailKey = `login:${email}`;
  const ipKey = `login-ip:${await clientIp()}`;
  if (await recentAttempts(emailKey, LOGIN_TRIES.minutes) >= LOGIN_TRIES.email || await recentAttempts(ipKey, LOGIN_TRIES.minutes) >= LOGIN_TRIES.ip) {
    return { error: "Too many tries. Wait 15 minutes and try again, or reset your password.", locked: true };
  }
  const user = await one<{ id: string; password_hash: string; role: Role; learns: number; teaches: number }>(
    "SELECT id, password_hash, role, learner_since IS NOT NULL AS learns, artist_since IS NOT NULL AS teaches FROM users WHERE email = ?",
    email,
  );
  if (!user || !verifyPassword(password, user.password_hash)) {
    await noteAttempt(emailKey);
    await noteAttempt(ipKey);
    // The same answer whatever went wrong, so the form can't be used to find out who has an account, or how they log in.
    return {
      error: `That email and password don’t match an account.${googleConfigured() ? " Signed up with Google? Use Continue with Google above." : ""}`,
    };
  }
  // The sample accounts' shared password is public, so on a live site they stay out (src/lib/site-url.ts).
  if (isSampleEmail(email) && sampleAccountsLocked()) return { error: "Sample accounts can’t log in on the live site." };
  await clearAttempts(emailKey);
  await startSession(user.id);
  redirect(sitePath(formData.get("next")) ?? (await homeFor({ role: user.role, learns: !!user.learns, teaches: !!user.teaches })));
}

export async function logout() {
  await endSession();
  redirect("/");
}

export async function currentUserId() {
  return (await getCurrentUser())?.id ?? null;
}
