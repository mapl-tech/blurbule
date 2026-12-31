"use server";

import { redirect } from "next/navigation";
import { sitePathOrNull } from "@/lib/paths";
import { startSession, endSession, getCurrentUser, homeFor } from "@/lib/auth";
import type { Side } from "@/lib/sides";
import { sendVerification } from "@/lib/account";
import { siteOrigin } from "@/lib/site";
import { parseShades } from "@/lib/face";
import { noMatchText, passwordLogin } from "@/lib/login";
import { dropPendingSignup, finishPendingSignup, googleConfigured, pendingSignup } from "@/lib/google";
import { appleWebConfigured } from "@/lib/apple";
import { dropPendingAppleSignup, pendingAppleSignup } from "@/lib/apple-web";
import { afterSignup, createPasswordAccount, firstStepAfterGoogle, googleSignupSchema } from "@/lib/new-account";
import { saveHeardAbout } from "@/lib/heard-about-save";

export type AuthState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; locked?: boolean } | undefined;

/**
 * Makes the account: to learn, to teach or both (the sign-up page's boxes; the face wizard's form is for learning), with
 * the rules and answers the iPhone app's sign-up shares (lib/new-account.ts), then signs them in here.
 */
async function createAccount(formData: FormData): Promise<AuthState & { sides?: Side[] }> {
  const made = await createPasswordAccount({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    email: formData.get("email"),
    password: formData.get("password"),
    sides: formData.getAll("side"),
    timezone: formData.get("timezone") ?? undefined,
    newsletter: formData.get("newsletter") === "yes",
  });
  if ("fieldErrors" in made) return { fieldErrors: made.fieldErrors };
  // "How did you hear about us?", when they answered (optional, lib/heard-about.ts).
  await saveHeardAbout(made.id, formData.get("heardAbout"), formData.get("heardAboutOther"));
  await startSession(made.id);
  // The link to confirm their email is sent before the page answers (the user, 2026-12-31: "make sure any emails sent
  // to someone's email that they actually receive it when on the live site"): Next's after() is best-effort on a host
  // like Netlify, and may stop before the email is handed over. A failed email never fails the sign-up.
  const origin = await siteOrigin();
  const person = { id: made.id, display_name: made.firstName, role: made.role, learns: made.learns };
  await sendVerification(person, made.email, origin).catch((err) => console.error("[email] Couldn't send the sign-up link.", err));
  return { ok: true, sides: made.sides };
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

/**
 * Finishes signing up with Google, for someone Google didn't give a full name (or gave one the sign-up form wouldn't
 * take): /signup/google asks for it. Everyone else is signed up the moment they come back from Google (lib/google.ts).
 * Like every account made with Google, it starts as a learner (lib/new-account.ts, firstStepAfterGoogle). The email
 * address is the one Google confirmed, so it's confirmed here too, and there's no password until they choose one.
 */
export async function finishGoogleSignup(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const pending = await pendingSignup();
  if (!pending) return { error: "This sign-up has expired. Start again with Continue with Google.", locked: true };
  const parsed = googleSignupSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
    return { fieldErrors };
  }
  // Made in the meantime, in another tab: logging in with Google opens it.
  const id = await finishPendingSignup(pending, { ...parsed.data, newsletter: formData.get("newsletter") === "yes" });
  await dropPendingSignup(pending.token_hash);
  if (!id) return { error: "There’s already an account with this email address. Log in with Google to open it.", locked: true };
  await saveHeardAbout(id, formData.get("heardAbout"), formData.get("heardAboutOther"));
  await startSession(id);
  redirect(firstStepAfterGoogle(pending));
}

/**
 * Finishes signing up with Apple on the website, for someone Apple didn't give a full name (Apple gives it only the first
 * time, and people can choose not to share it): /signup/apple asks for it (lib/apple-web.ts). Everything else as
 * finishing with Google, above: a learner, with the address Apple confirmed (or Apple's own forwarding address, with
 * Hide My Email), and no password until they choose one.
 */
export async function finishAppleSignup(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const pending = await pendingAppleSignup();
  if (!pending) return { error: "This sign-up has expired. Start again with Continue with Apple.", locked: true };
  const parsed = googleSignupSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
    return { fieldErrors };
  }
  // Made in the meantime, in another tab: continuing with Apple opens it.
  const id = await finishPendingSignup({ ...pending, provider: "apple" }, { ...parsed.data, newsletter: formData.get("newsletter") === "yes" });
  await dropPendingAppleSignup(pending.token_hash);
  if (!id) return { error: "There’s already an account with this email address. Continue with Apple to open it.", locked: true };
  await saveHeardAbout(id, formData.get("heardAbout"), formData.get("heardAboutOther"));
  await startSession(id);
  redirect(firstStepAfterGoogle(pending));
}

/** Used inside the face-scan flow, which saves the profile itself straight after. */
export async function signupInline(_prev: AuthState, formData: FormData): Promise<AuthState> {
  return createAccount(formData);
}

/** The login form: the password is checked as the iPhone app's is (lib/login.ts), then they're signed in and sent on. */
export async function login(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const noMatch = noMatchText({ apple: appleWebConfigured(), google: googleConfigured() });
  const result = await passwordLogin(String(formData.get("email") ?? ""), String(formData.get("password") ?? ""), noMatch);
  if (!result.ok) return { error: result.error, ...(result.locked ? { locked: true } : {}) };
  await startSession(result.user.id);
  redirect(sitePath(formData.get("next")) ?? (await homeFor(result.user)));
}

export async function logout() {
  await endSession();
  redirect("/");
}

export async function currentUserId() {
  return (await getCurrentUser())?.id ?? null;
}
