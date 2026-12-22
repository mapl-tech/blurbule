import "server-only";
import { z } from "zod";
import { run, newId, nowIso, tx } from "./db";
import type { Role } from "./auth";
import type { Side } from "./sides";
import { NAME_MAX, joinName } from "./names";
import { withoutPromotion } from "./self-promotion";
import { subscribeAccount } from "./newsletter";
import { parseShades, shadesQuery } from "./face";
import { sitePathOrNull } from "./paths";

// Making an account, the same way whichever way someone signs up: the sign-up form, the face wizard's form, or Continue
// with Google (lib/google.ts). Kept out of app/actions/auth.ts, so only these pages' actions can call it.

/** First and last name, asked separately; other people only ever see the first name (lib/names.ts). */
export const nameRules = {
  firstName: z.string().trim().min(1, "Enter your first name.").max(NAME_MAX, `Keep it to ${NAME_MAX} characters.`).refine(...withoutPromotion("about")),
  lastName: z.string().trim().min(1, "Enter your last name.").max(NAME_MAX, `Keep it to ${NAME_MAX} characters.`).refine(...withoutPromotion("about")),
};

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
 * so), so when is kept. Signed up with Google, the address is already confirmed and there's no password yet
 * (NO_PASSWORD), and the Google account is connected in the same step. `newsletter`: they ticked the newsletter box,
 * so they're subscribed once the address is confirmed (lib/newsletter.ts, subscribeAccount).
 */
export async function insertAccount(a: {
  email: string;
  passwordHash: string;
  firstName: string;
  lastName: string;
  sides: Side[];
  timezone?: string | null;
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
