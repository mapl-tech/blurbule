import "server-only";
import { z } from "zod";
import { one, run, newId, nowIso, tx } from "./db";
import { hashPassword, type Role } from "./auth";
import { newPasswordProblem } from "./pwned";
import { isSampleEmail, sampleAccountsLocked, SAMPLE_EMAIL_ERROR } from "./site-url";
import type { Side } from "./sides";
import { NAME_MAX, joinName } from "./names";
import { withoutPromotion } from "./self-promotion";
import { subscribeAccount } from "./newsletter";
import { parseShades, shadesQuery } from "./face";
import { sitePathOrNull } from "./paths";

// Making an account, the same way whichever way someone signs up: the sign-up form, the face wizard's form, Continue
// with Google (lib/google.ts), or the iPhone app (api/app/signup). Kept out of app/actions/auth.ts, so only these pages'
// actions and the app's routes can call it.

/** First and last name, asked separately; other people only ever see the first name (lib/names.ts). */
export const nameRules = {
  firstName: z.string().trim().min(1, "Enter your first name.").max(NAME_MAX, `Keep it to ${NAME_MAX} characters.`).refine(...withoutPromotion("about")),
  lastName: z.string().trim().min(1, "Enter your last name.").max(NAME_MAX, `Keep it to ${NAME_MAX} characters.`).refine(...withoutPromotion("about")),
};

/** The sign-up form: names, email address and the device's time zone. The password and the sides are checked apart. */
export const signupSchema = z.object({
  // Asked separately; other people only ever see the first name (lib/names.ts).
  ...nameRules,
  email: z.string().trim().toLowerCase().email("Enter a full email address, like name@example.com.").max(254),
  timezone: z.string().max(64).optional(),
});

/** Finishing a sign-up with Google: the name, and the time zone. */
export const googleSignupSchema = signupSchema.pick({ firstName: true, lastName: true, timezone: true });

/** What someone typed, as text: anything else counts as left empty. */
const typed = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Makes an account with an email address and a password: to learn, to teach or both. Every problem is reported at once,
 * the password's included: the rules, then whether it has leaked in a data breach. The caller signs them in its own way
 * (a cookie on the site, a key in the app) and sends the link to confirm the address.
 */
export async function createPasswordAccount(input: {
  firstName: unknown;
  lastName: unknown;
  email: unknown;
  password: unknown;
  sides: readonly unknown[];
  timezone?: unknown;
  newsletter: boolean;
}): Promise<{ fieldErrors: Record<string, string> } | { id: string; role: Role; learns: boolean; firstName: string; email: string; sides: Side[] }> {
  const parsed = signupSchema.safeParse({
    firstName: typed(input.firstName),
    lastName: typed(input.lastName),
    email: typed(input.email),
    timezone: typeof input.timezone === "string" ? input.timezone : undefined,
  });
  const fieldErrors: Record<string, string> = {};
  if (!parsed.success) for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
  const sides = (["learner", "artist"] as const).filter((s) => input.sides.includes(s));
  if (!sides.length) fieldErrors.side = "Choose learn, teach or both.";
  const password = typed(input.password);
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
    sides: [...sides],
    timezone,
    newsletter: input.newsletter,
  });
  return { id, role, learns, firstName, email, sides: [...sides] };
}

/** A time zone the browser gave, or UTC, which the time zone pickers never assume (components/ZoneFirst.tsx). */
export function validTimezone(tz?: string | null) {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/**
 * Adds an account: to learn, to teach or both. Creating it agrees to the Terms of Service (the note by the button says
 * so), so when is kept. Signed up with Google or Apple, the address is already confirmed and there's no password yet
 * (NO_PASSWORD), and the Google account or Apple Account is connected in the same step (with Apple's refresh token,
 * sealed, and the client it came from, when there is one: lib/apple.ts). `newsletter`: they ticked the newsletter box, so they're subscribed once the
 * address is confirmed (lib/newsletter.ts, subscribeAccount).
 */
export async function insertAccount(a: {
  email: string;
  passwordHash: string;
  firstName: string;
  lastName: string;
  sides: Side[];
  timezone?: string | null;
  google?: { sub: string; email: string };
  apple?: { sub: string; email: string; refreshToken?: string | null; refreshClient?: string | null };
  newsletter?: boolean;
}) {
  const confirmed = !!(a.google || a.apple);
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
      learns ? now : null, teaches ? now : null, confirmed ? now : null,
    );
    if (teaches) await run("INSERT INTO expert_profiles (user_id) VALUES (?)", id);
    if (a.google) {
      await run("INSERT INTO sign_in_links (provider, subject, user_id, email, last_used_at) VALUES ('google', ?, ?, ?, ?)", a.google.sub, id, a.google.email, now);
    }
    if (a.apple) {
      await run(
        "INSERT INTO sign_in_links (provider, subject, user_id, email, refresh_token, refresh_client, last_used_at) VALUES ('apple', ?, ?, ?, ?, ?, ?)",
        a.apple.sub, id, a.apple.email, a.apple.refreshToken ?? null, a.apple.refreshToken ? (a.apple.refreshClient ?? null) : null, now,
      );
    }
  });
  // Apart from the account: if the newsletter can't be saved, the account still stands.
  if (a.newsletter) {
    await subscribeAccount(a.email, "signup", confirmed).catch((err) => console.error(`[signup] Couldn't save the newsletter box for account ${id}.`, err));
  }
  return { id, role, learns };
}

/**
 * Where a new account goes first. A learner sent to log in partway through something, who signed up instead, goes
 * straight back to it (pages that need a face profile send them on to take their photo). A new artist always starts with
 * their own setup. Someone on both takes one photo, on /start, for both profiles, then goes straight on to their artist
 * profile. Shades confirmed on the skin tone finder come along, so they're saved with the profile.
 */
export function afterSignup(sides: Side[], next: string | null, shades: number[] | null) {
  if (next && sides.includes("learner") && !/^\/(studio|admin)(\/|\?|$)/.test(next)) return next;
  const query = [sides.length === 2 ? "then=artist" : "", shades ? shadesQuery(shades) : ""].filter(Boolean).join("&");
  return `${sides.includes("learner") ? "/start" : "/studio/onboarding"}${query ? `?${query}` : ""}`;
}

/**
 * Where someone new from Google goes first. Every account made with Google starts as a learner (the user, 2026-12-18:
 * "Learner by default then they can choose to become an artist from the profile page"), so it's the learner's first step,
 * except for someone who pressed Continue with Google on the artist sign-up page: they go to the page the portal's
 * "Teach on Blurbule" button opens (/teach), where teaching is added to the account.
 */
export function firstStepAfterGoogle(t: { sides: string | null; next: string | null; shades: string | null }) {
  if (t.sides === "artist") return "/teach";
  return afterSignup(["learner"], sitePathOrNull(t.next), parseShades(new URLSearchParams(t.shades ?? "").getAll("depth")));
}

/** A full name the sign-up form would take, for checking the one Google gives. */
export const fullName = z.object(nameRules);
