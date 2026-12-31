import "server-only";
import { cookies } from "next/headers";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { one, run, tx, nowIso } from "./db";
import { accountEmailConfirmed } from "./newsletter";
import { NO_PASSWORD, currentSessionKey, getCurrentUser, homeFor, startSession, type Role } from "./auth";
import { clearAttempts, noteAttempt, recentAttempts } from "./limits";
import { isSampleEmail, sampleAccountsLocked } from "./site-url";
import { NAME_MAX } from "./names";
import { sitePathOrNull, withFlash } from "./paths";
import { setNames, startFresh } from "./account";
import { firstStepAfterGoogle, fullName, insertAccount, validTimezone } from "./new-account";
import { markHeardAsk } from "./heard-about-save";

// Signing in with Google (the user, 2026-12-11: Google beside email and password). The person goes to Google and comes
// back to /api/auth/google/callback with a one-time code, which the server swaps for Google's answer about who they are.
// That answer comes straight from Google over HTTPS, so checking what it says is enough (OpenID Connect Core 3.1.3.7).
// Three things can happen with it: signing in (or signing up), connecting Google to the account someone is logged in to,
// and confirming it's them before a change that would otherwise ask for a password. Someone new is signed up there and
// then, as a learner (the user, 2026-12-18: "If someone logs in with Google without creating a profile, assign them as a
// Learner by default", and "then they can choose to become an artist from the profile page").
//
// The iPhone app signs in the same way, through iOS's sign-in sheet (ASWebAuthenticationSession), and is handed a
// one-time code at the end instead of a cookie ("The iPhone app", below).
//
// Setting up: a Google Cloud OAuth client of type "Web application", with SITE_URL + /api/auth/google/callback as an
// authorised redirect URI, then GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the environment. Without both, the Google
// button doesn't show.

export const googleConfigured = () => !!(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());

/** The cookie holding a trip's random state while they're at Google, sent back only to /api/auth/google/... */
export const GOOGLE_STATE_COOKIE = "mmu_google";
export const GOOGLE_STATE_PATH = "/api/auth/google";
/** The cookie holding someone new's place while they finish signing up on /signup/google. */
export const GOOGLE_SIGNUP_COOKIE = "mmu_google_signup";
/** The cookie holding the device's time zone while they're at Google, so an account made with Google starts in it. */
const GOOGLE_ZONE_COOKIE = "mmu_google_zone";
const STATE_MINUTES = 10;
const SIGNUP_MINUTES = 30;
/** How long a check with Google counts for, before changing the email address or deleting an account without a password. */
export const CONFIRM_MINUTES = 10;

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

export type Intent = "signin" | "link" | "confirm";
export type FromPage = "login" | "signup" | "account";
export type GoogleProblem =
  | "cancelled" // they turned back at Google
  | "expired" // the trip took too long, or started in another tab or browser
  | "failed" // Google's answer didn't arrive or didn't check out
  | "unverified" // Google hasn't confirmed the Google account's email address
  | "off" // Google sign-in isn't set up on this site
  | "sample" // a sample account on the live site
  | "taken" // that Google account is connected to another Blurbule account
  | "other-email" // connecting: the Google account's address isn't the account's
  | "other-google" // the account is already connected to a different Google account
  | "wrong-account" // confirming: not the Google account connected to this one
  | "log-in-first"; // an account already has that address, and Google doesn't run it, so it's connected after logging in

/**
 * `authoritative`: Google runs the address, so it knows who owns it today: Gmail, and Google Workspace (the hd claim).
 * Any other address was checked when the Google account was made and may have changed hands since, so Google's advice is
 * not to let it into an existing account on its own word.
 */
export type GoogleProfile = { sub: string; email: string; firstName: string; lastName: string; authoritative: boolean };

type Trip = {
  intent: Intent;
  user_id: string | null;
  code_verifier: string;
  nonce: string;
  redirect_uri: string;
  from_page: FromPage;
  next: string | null;
  sides: string | null;
  shades: string | null;
  /** The device's time zone, from the button (components/GoogleButton.tsx); kept in a cookie, not with the trip. */
  timezone?: string | null;
  /** A trip the iPhone app started: its challenge, the SHA-256 of a secret only the app holds (appSignIn, below). */
  app_challenge: string | null;
};

const token = (bytes = 32) => randomBytes(bytes).toString("base64url");
const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const secure = () => process.env.NODE_ENV === "production";

/** A path on this site, or null (lib/paths.ts). */
export { sitePathOrNull };

/** The address of the button that starts a trip to Google, carrying where to go after and what they're signing up for. */
export function googleStartHref(o: {
  intent?: "link" | "confirm";
  from?: "login" | "signup";
  next?: string | null;
  side?: "learner" | "artist" | null;
  shades?: number[] | null;
  section?: "email" | "delete";
}) {
  const q = new URLSearchParams();
  if (o.intent) q.set("intent", o.intent);
  if (o.from) q.set("from", o.from);
  const next = sitePathOrNull(o.next);
  if (next) q.set("next", next);
  if (o.side) q.set("side", o.side);
  if (o.section) q.set("section", o.section);
  for (const d of o.shades ?? []) q.append("depth", String(d));
  const query = q.toString();
  return `${GOOGLE_STATE_PATH}${query ? `?${query}` : ""}`;
}

/**
 * Starts a trip: remembers it (state, PKCE verifier, nonce and what it's for), sets the cookie that ties it to this
 * browser, and returns Google's sign-in address to send them to.
 */
export async function beginGoogleTrip(t: Omit<Trip, "code_verifier" | "nonce" | "app_challenge"> & { loginHint?: string; app_challenge?: string | null }) {
  const state = token();
  const verifier = token();
  const nonce = token(16);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  // Trips nobody came back from, and sign-ups nobody finished, go as new ones start.
  await run("DELETE FROM oauth_states WHERE expires_at < ?", nowIso());
  await run("DELETE FROM oauth_signups WHERE expires_at < ?", nowIso());
  await run(
    `INSERT INTO oauth_states (state_hash, provider, intent, user_id, code_verifier, nonce, redirect_uri, from_page, next, sides, shades, app_challenge, expires_at)
     VALUES (?, 'google', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    sha256Hex(state), t.intent, t.user_id, verifier, nonce, t.redirect_uri, t.from_page, t.next, t.sides, t.shades, t.app_challenge ?? null, inMinutes(STATE_MINUTES),
  );
  const jar = await cookies();
  const tripCookie = { httpOnly: true, sameSite: "lax" as const, secure: secure(), path: GOOGLE_STATE_PATH, maxAge: STATE_MINUTES * 60 };
  jar.set(GOOGLE_STATE_COOKIE, state, tripCookie);
  const zone = t.timezone && t.timezone.length <= 64 && validTimezone(t.timezone) === t.timezone ? t.timezone : null;
  if (zone) jar.set(GOOGLE_ZONE_COOKIE, zone, tripCookie);
  else jar.set(GOOGLE_ZONE_COOKIE, "", { ...tripCookie, maxAge: 0 });
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
    redirect_uri: t.redirect_uri,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  if (t.loginHint) q.set("login_hint", t.loginHint);
  return `${AUTH_URL}?${q}`;
}

/**
 * The trip this answer belongs to, used up: the state Google sent back has to be the one in this browser's cookie, and
 * a trip still on record. Null if it isn't, or it's over 10 minutes old.
 */
export async function takeGoogleTrip(stateParam: string | null): Promise<Trip | null> {
  const jar = await cookies();
  const cookieState = jar.get(GOOGLE_STATE_COOKIE)?.value ?? "";
  const zone = jar.get(GOOGLE_ZONE_COOKIE)?.value ?? null;
  const spent = { httpOnly: true, sameSite: "lax" as const, secure: secure(), path: GOOGLE_STATE_PATH, maxAge: 0 };
  jar.set(GOOGLE_STATE_COOKIE, "", spent);
  jar.set(GOOGLE_ZONE_COOKIE, "", spent);
  const state = stateParam ?? "";
  if (!state || !cookieState || state.length > 200) return null;
  const a = Buffer.from(state);
  const b = Buffer.from(cookieState);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const hash = sha256Hex(state);
  return await tx(async () => {
    const row = await one<Trip & { expires_at: string }>("SELECT * FROM oauth_states WHERE state_hash = ?", hash);
    if (!row) return null;
    await run("DELETE FROM oauth_states WHERE state_hash = ?", hash);
    return row.expires_at > nowIso() ? { ...row, timezone: zone && validTimezone(zone) === zone ? zone : null } : null;
  });
}

/** What's in an ID token (its middle part), or null when it isn't one. */
export function decodeIdToken(idToken: unknown): Record<string, unknown> | null {
  if (typeof idToken !== "string") return null;
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return claims && typeof claims === "object" && !Array.isArray(claims) ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const cleanName = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, NAME_MAX) : "");

/**
 * Checks Google's answer: from Google, for this site, still current, for this trip (the nonce), and about someone whose
 * email address Google has confirmed. Pure, so it can be tested.
 */
export function checkGoogleClaims(
  c: Record<string, unknown> | null,
  expect: { clientId: string; nonce: string; now?: number },
): { ok: true; profile: GoogleProfile } | { ok: false; reason: GoogleProblem } {
  const now = (expect.now ?? Date.now()) / 1000;
  const fail = { ok: false as const, reason: "failed" as const };
  if (!c) return fail;
  if (typeof c.iss !== "string" || !ISSUERS.includes(c.iss)) return fail;
  if (c.aud !== expect.clientId) return fail;
  if (typeof c.exp !== "number" || c.exp + 60 < now) return fail;
  if (typeof c.iat === "number" && c.iat > now + 300) return fail;
  if (typeof c.nonce !== "string" || c.nonce !== expect.nonce) return fail;
  if (typeof c.sub !== "string" || !c.sub || c.sub.length > 255) return fail;
  if (typeof c.email !== "string" || c.email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(c.email)) return fail;
  if (c.email_verified !== true && c.email_verified !== "true") return { ok: false, reason: "unverified" };
  const email = c.email.trim().toLowerCase();
  const authoritative = /@(gmail|googlemail)\.com$/.test(email) || (typeof c.hd === "string" && c.hd.trim() !== "");
  return { ok: true, profile: { sub: c.sub, email, firstName: cleanName(c.given_name), lastName: cleanName(c.family_name), authoritative } };
}

/** Swaps the one-time code for Google's answer, then checks it. */
export async function googleProfile(code: string, trip: Trip): Promise<{ ok: true; profile: GoogleProfile } | { ok: false; reason: GoogleProblem }> {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() ?? "";
  let body: { id_token?: unknown } | null = null;
  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "",
        redirect_uri: trip.redirect_uri,
        grant_type: "authorization_code",
        code_verifier: trip.code_verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) body = (await res.json()) as { id_token?: unknown };
  } catch {
    body = null;
  }
  if (!body) return { ok: false, reason: "failed" };
  return checkGoogleClaims(decodeIdToken(body.id_token), { clientId, nonce: trip.nonce });
}

/** The account a Google account is connected to. */
export const googleUserOf = async (sub: string) =>
  (await one<{ user_id: string }>("SELECT user_id FROM sign_in_links WHERE provider = 'google' AND subject = ?", sub))?.user_id ?? null;

/** The Google account connected to an account, if there is one. */
export const googleLinkOf = async (userId: string) =>
  await one<{ email: string; subject: string }>("SELECT email, subject FROM sign_in_links WHERE provider = 'google' AND user_id = ?", userId);

export const unlinkGoogle = async (userId: string) => await run("DELETE FROM sign_in_links WHERE provider = 'google' AND user_id = ?", userId);

/**
 * Where a problem is shown: back on the page the trip started from, with a short message (googleProblemText). A trip the
 * iPhone app started goes back to the app, with the message.
 */
export function problemPath(trip: Pick<Trip, "from_page" | "next"> & { app_challenge?: string | null }, reason: GoogleProblem) {
  if (trip.app_challenge) return appProblem(reason);
  if (trip.from_page === "account") return `/account?google=${reason}#sign-in`;
  const next = sitePathOrNull(trip.next);
  return `/${trip.from_page === "signup" ? "signup" : "login"}?google=${reason}${next ? `&next=${encodeURIComponent(next)}` : ""}`;
}

/** What each problem says, in the site's voice. `email`: the account's address, `google`: the connected Google account's. */
export function googleProblemText(
  reason: string | undefined | null,
  ctx: { email?: string; google?: string } = {},
  where: "site" | "app" = "site",
): string | null {
  switch (reason) {
    case "cancelled":
      return "Signing in with Google was cancelled. Try again, or use your email address and password.";
    case "expired":
      // The app has no tabs: its sign-in sheet starts every trip.
      return where === "app" ? "That took too long. Try again." : "That took too long, or started in another tab. Try again.";
    case "failed":
      return "Google didn’t answer just now. Try again in a minute.";
    case "unverified":
      return "Google hasn’t confirmed that Google account’s email address yet, so we can’t use it. Confirm it with Google first, or use your email address and password.";
    case "off":
      return "Signing in with Google isn’t available right now. Use your email address and password.";
    case "sample":
      return "Sample accounts can’t log in on the live site.";
    case "taken":
      return "That Google account is already connected to another Blurbule account.";
    case "other-email":
      return `That Google account uses a different email address. Choose the one that uses ${ctx.email ?? "the same address as your Blurbule account"}.`;
    case "other-google":
      return ctx.google
        ? "Your account is already connected to a Google account. Disconnect it first to connect another."
        : "Your Blurbule account is connected to a different Google account. Log in with that one, or with your email address and password.";
    case "wrong-account":
      return `That isn’t the Google account connected to Blurbule. Choose ${ctx.google ?? "the one you connected"}.`;
    case "log-in-first":
      return where === "app"
        ? "There’s already a Blurbule account with that email address. Log in with your password, then connect Google on your Account page on blurbule.com."
        : "There’s already a Blurbule account with that email address. Log in with your password, then connect Google on your Account page.";
    default:
      return null;
  }
}

/** Notes that someone just confirmed it's them with Google, on this device only, for CONFIRM_MINUTES. */
async function noteConfirmed(userId: string) {
  const key = await currentSessionKey();
  if (key) await noteAttempt(`google-confirmed:${userId}:${key}`);
}

/** Whether someone confirmed it's them with Google on this device in the last CONFIRM_MINUTES. */
export async function confirmedWithGoogle(userId: string) {
  const key = await currentSessionKey();
  return !!key && await recentAttempts(`google-confirmed:${userId}:${key}`, CONFIRM_MINUTES) > 0;
}

/** Uses up a check with Google, once the change it was for is made. */
export async function spendConfirmation(userId: string) {
  const key = await currentSessionKey();
  if (key) await clearAttempts(`google-confirmed:${userId}:${key}`);
}

/**
 * Someone new whose full name Google didn't give (or gave one the sign-up form wouldn't take): keeps who Google says they
 * are while they add it on /signup/google (app/actions/auth.ts, finishGoogleSignup).
 */
async function startSignup(trip: Trip, profile: GoogleProfile) {
  const signup = token();
  await run(
    `INSERT INTO oauth_signups (token_hash, provider, subject, email, first_name, last_name, next, sides, shades, app_challenge, expires_at)
     VALUES (?, 'google', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    sha256Hex(signup), profile.sub, profile.email, profile.firstName, profile.lastName, trip.next, trip.sides, trip.shades, trip.app_challenge, inMinutes(SIGNUP_MINUTES),
  );
  // The app asks for the name on its own screen, and finishes with its secret (appPendingSignup).
  if (trip.app_challenge) return appReturn({ signup, email: profile.email, first: profile.firstName, last: profile.lastName });
  (await cookies()).set(GOOGLE_SIGNUP_COOKIE, signup, { httpOnly: true, sameSite: "lax", secure: secure(), path: "/", maxAge: SIGNUP_MINUTES * 60 });
  return "/signup/google";
}

export type PendingSignup = {
  token_hash: string;
  subject: string;
  email: string;
  first_name: string;
  last_name: string;
  next: string | null;
  sides: string | null;
  shades: string | null;
  /** Google's unless it says otherwise: the iPhone app also signs up with Apple (lib/apple.ts). */
  provider?: "google" | "apple";
  /** Apple's refresh token, sealed, when there is one, and the client it came from: the app or the website (lib/apple.ts). */
  refresh_token?: string | null;
  refresh_client?: string | null;
};

/** The sign-up this browser is finishing, while it's current. */
export async function pendingSignup(): Promise<PendingSignup | undefined> {
  const value = (await cookies()).get(GOOGLE_SIGNUP_COOKIE)?.value;
  if (!value || value.length > 100) return undefined;
  return await one<PendingSignup>(
    "SELECT token_hash, subject, email, first_name, last_name, next, sides, shades FROM oauth_signups WHERE token_hash = ? AND provider = 'google' AND expires_at > ?",
    sha256Hex(value), nowIso(),
  );
}

/** Ends a finished (or abandoned) sign-up. The app's has no cookie to clear. */
export async function dropPendingSignup(tokenHash: string, o: { cookie?: boolean } = {}) {
  await run("DELETE FROM oauth_signups WHERE token_hash = ?", tokenHash);
  if (o.cookie !== false) (await cookies()).delete(GOOGLE_SIGNUP_COOKIE);
}

/**
 * Makes the account a Google sign-up was waiting on, with the name they added (/signup/google, or the app's own screen):
 * a learner, like every account made with Google, with the address Google confirmed and no password until they choose
 * one. A sign-up with Apple in the app finishes here too, with the Apple Account connected (lib/apple.ts). Null when
 * that address, or that Google account or Apple Account, has an account by now (made in another tab, or in the app).
 */
export async function finishPendingSignup(
  pending: PendingSignup,
  a: { firstName: string; lastName: string; timezone?: string | null; newsletter: boolean; fromApp?: boolean },
): Promise<string | null> {
  const provider = pending.provider === "apple" ? "apple" : "google";
  if (await one("SELECT 1 FROM users WHERE email = ?", pending.email)) return null;
  if (await one("SELECT 1 FROM sign_in_links WHERE provider = ? AND subject = ?", provider, pending.subject)) return null;
  try {
    const { id } = await insertAccount({
      email: pending.email,
      passwordHash: NO_PASSWORD,
      firstName: a.firstName,
      lastName: a.lastName,
      sides: a.fromApp && pending.sides === "artist" ? ["learner", "artist"] : ["learner"],
      timezone: a.timezone,
      ...(provider === "apple"
        ? { apple: { sub: pending.subject, email: pending.email, refreshToken: pending.refresh_token ?? null, refreshClient: pending.refresh_client ?? null } }
        : { google: { sub: pending.subject, email: pending.email } }),
      newsletter: a.newsletter,
    });
    return id;
  } catch (err) {
    // The same moment, somewhere else: the address is taken now, so that account is the one to open.
    console.error(`[${provider}] Couldn't finish a sign-up.`, err);
    return null;
  }
}

type Person = { id: string; email: string; role: Role; learns: number; teaches: number; email_verified_at: string | null };
const person = async (id: string) =>
  await one<Person>(
    "SELECT id, email, role, learner_since IS NOT NULL AS learns, artist_since IS NOT NULL AS teaches, email_verified_at FROM users WHERE id = ?",
    id,
  );

/** Signs in with Google: the connected account, or the account with that email address, or else a new sign-up. */
async function signIn(trip: Trip, profile: GoogleProfile): Promise<string> {
  let userId = await googleUserOf(profile.sub);
  // The first proof of an address nobody had confirmed (below).
  let fresh = false;
  if (!userId) {
    const existing = await one<{ id: string; email_verified_at: string | null }>(
      "SELECT id, email_verified_at FROM users WHERE email = ? AND password_hash != 'deleted'",
      profile.email,
    );
    if (!existing) return signUp(trip, profile);
    if (await googleLinkOf(existing.id)) return problemPath(trip, "other-google");
    // An address Google doesn't run may have changed hands since that Google account was made: its owner logs in first,
    // with their password, and connects Google on the Account page (link, below).
    if (!profile.authoritative) return problemPath({ ...trip, from_page: "login" }, "log-in-first");
    fresh = !existing.email_verified_at;
    // An account nobody had confirmed takes the name Google gives (startFresh, below). Without a full name from Google
    // it's left as it is: whoever made it logs in with their password and connects Google then, and the address's owner
    // can choose a password with "Forgot password?", whose form asks for their name.
    const names = fullName.safeParse({ firstName: profile.firstName, lastName: profile.lastName });
    if (fresh && !names.success) return problemPath({ ...trip, from_page: "login" }, "log-in-first");
    await tx(async () => {
      if (fresh && names.success) {
        // Nobody had proved this address was theirs, so the account could have been made by someone else, waiting for
        // its owner. Google has now proved it, so whatever password it had stops working, every device is logged out,
        // and email links not yet used stop working.
        await run("UPDATE users SET password_hash = ? WHERE id = ?", NO_PASSWORD, existing.id);
        await run("DELETE FROM sessions WHERE user_id = ?", existing.id);
        await run("DELETE FROM email_tokens WHERE user_id = ? AND used_at IS NULL", existing.id);
        await setNames(existing.id, names.data.firstName, names.data.lastName);
      }
      await run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?", nowIso(), existing.id);
      await run("INSERT INTO sign_in_links (provider, subject, user_id, email) VALUES ('google', ?, ?, ?)", profile.sub, existing.id, profile.email);
    });
    // Whoever made it may have mistyped their own address: its owner doesn't get their face photo, or a newsletter
    // they signed up for with it (lib/account.ts).
    if (fresh) await startFresh(existing.id, profile.email);
    else await newsletterNow(existing.id);
    userId = existing.id;
  }
  const user = await person(userId);
  if (!user) return problemPath(trip, "failed");
  // The sample accounts' password is public, so on a live site they stay out, however someone tries (lib/site-url.ts).
  if (isSampleEmail(user.email) && sampleAccountsLocked()) return problemPath(trip, "sample");
  await run("UPDATE sign_in_links SET email = ?, last_used_at = ? WHERE provider = 'google' AND subject = ?", profile.email, nowIso(), profile.sub);
  // Google has confirmed this address: when it's the account's own, it's confirmed here too.
  if (!user.email_verified_at && user.email.toLowerCase() === profile.email) {
    await run("UPDATE users SET email_verified_at = ? WHERE id = ?", nowIso(), user.id);
    await newsletterNow(user.id);
  }
  await clearAttempts(`login:${user.email.toLowerCase()}`);
  // The app is told, too, why the face photo is gone (appNoticeText).
  if (trip.app_challenge) return appSignIn(user.id, trip.app_challenge, fresh ? "fresh-google" : null);
  await startSession(user.id);
  const next = sitePathOrNull(trip.next) ?? (await homeFor({ role: user.role, learns: !!user.learns, teaches: !!user.teaches }));
  // The page they land on says why the face photo is gone (components/Flash.tsx).
  return fresh ? withFlash(next, "fresh-google") : next;
}

/**
 * Someone new: an account made there and then, as a learner, from what Google says (the address Google confirmed, so it's
 * confirmed here too, and their name), with no password until they choose one. Pressing Continue with Google agreed to
 * the Terms of Service: the note under the button says so (components/AuthForms.tsx, GoogleAgreementNote). Only when
 * Google didn't give a full name the sign-up form would take do they stop on /signup/google to add it.
 */
async function signUp(trip: Trip, profile: GoogleProfile): Promise<string> {
  if (isSampleEmail(profile.email) && sampleAccountsLocked()) return problemPath(trip, "sample");
  const names = fullName.safeParse({ firstName: profile.firstName, lastName: profile.lastName });
  if (!names.success) return startSignup(trip, profile);
  let id: string;
  try {
    ({ id } = await insertAccount({
      email: profile.email,
      passwordHash: NO_PASSWORD,
      firstName: names.data.firstName,
      lastName: names.data.lastName,
      sides: appTeaches(trip) ? ["learner", "artist"] : ["learner"],
      timezone: trip.timezone,
      google: { sub: profile.sub, email: profile.email },
    }));
  } catch (err) {
    // Made the same moment in another tab, with this Google account: that's the one to open.
    const made = await googleUserOf(profile.sub);
    if (!made) {
      console.error("[google] Couldn't make an account for someone new.", err);
      return problemPath(trip, "failed");
    }
    id = made;
  }
  // They skipped the sign-up form, and its "How did you hear about us?": asked once after this, on a page of the site or
  // in the app (its one-time card, api/app/heard).
  await markHeardAsk(id);
  // The app takes them to their first step itself (appSignIn).
  if (trip.app_challenge) return appSignIn(id, trip.app_challenge, "new");
  await startSession(id);
  return firstStepAfterGoogle(trip);
}

/** Connects Google to the account someone is logged in to: only a Google account with the same email address. */
async function link(trip: Trip, profile: GoogleProfile): Promise<string> {
  const current = await getCurrentUser();
  if (!current || current.id !== trip.user_id) return `/login?next=${encodeURIComponent("/account")}`;
  const linked = await googleUserOf(profile.sub);
  if (linked && linked !== current.id) return problemPath(trip, "taken");
  if (linked === current.id) return "/account?google=linked#sign-in";
  if (profile.email !== current.email.toLowerCase()) return problemPath(trip, "other-email");
  if (await googleLinkOf(current.id)) return problemPath(trip, "other-google");
  await tx(async () => {
    await run("INSERT INTO sign_in_links (provider, subject, user_id, email, last_used_at) VALUES ('google', ?, ?, ?, ?)", profile.sub, current.id, profile.email, nowIso());
    // Google has confirmed the address, and it's the account's own.
    await run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?", nowIso(), current.id);
  });
  await newsletterNow(current.id);
  return "/account?google=linked#sign-in";
}

/** Confirms it's them, with the Google account connected to the one they're logged in to. */
async function confirm(trip: Trip, profile: GoogleProfile): Promise<string> {
  const current = await getCurrentUser();
  if (!current || current.id !== trip.user_id) return `/login?next=${encodeURIComponent("/account")}`;
  if (await googleUserOf(profile.sub) !== current.id) return problemPath(trip, "wrong-account");
  await noteConfirmed(current.id);
  await run("UPDATE sign_in_links SET email = ?, last_used_at = ? WHERE provider = 'google' AND subject = ?", profile.email, nowIso(), profile.sub);
  return sitePathOrNull(trip.next) ?? "/account?google=confirmed";
}

/** What happens once Google's answer has checked out: where to send them next. */
export function finishGoogleTrip(trip: Trip, profile: GoogleProfile): Promise<string> {
  return trip.intent === "link" ? link(trip, profile) : trip.intent === "confirm" ? confirm(trip, profile) : signIn(trip, profile);
}

/** Google confirmed the account's address: a newsletter asked for when signing up, waiting on that, starts. */
async function newsletterNow(userId: string) {
  await accountEmailConfirmed(userId).catch((err) => console.error(`[google] Couldn't start the newsletter for account ${userId}.`, err));
}

// The iPhone app --------------------------------------------------------------------------------------------------------
//
// The app opens api/app/google/start in iOS's sign-in sheet (ASWebAuthenticationSession), sending its challenge in the
// X-Blurbule-App header: the SHA-256 of a secret (its verifier) that never leaves the phone until the end. A link can't
// add a header, so nobody can start a trip for the app from a web page and have someone else's Google answer land in it.
// The trip runs as the site's does, cookie and all, in the sheet. At the end the sheet is sent to blurbule://google with
// a one-time code (or a sign-up waiting for a name, or a problem), which only the app that opened the sheet receives;
// the app then swaps the code, with its secret, for a sign-in key (api/app/google/session). iOS gives a sheet's answer
// only to the app that opened it, and the secret makes a code worthless to anyone else.

/** Where Google's answer reaches the app: the address its sign-in sheet waits for. */
const APP_RETURN = "blurbule://google";
/** How long the app has to swap its code: it does so the moment the sheet closes. */
const APP_CODE_MINUTES = 5;

/** What the app is told once it's in: why the face photo is gone, or that the account is new. */
export type AppNotice = "fresh-google" | "new";

/**
 * Someone who ticked Teach makeup on the app's sign-up screen before Continue with Google. The site adds teaching on the
 * page it opens next (/teach); the app has no such page, and they've already said they came to teach, so the account
 * starts on both sides, as the sign-up form makes it with both boxes ticked.
 */
const appTeaches = (trip: Pick<Trip, "app_challenge" | "sides">) => !!trip.app_challenge && trip.sides === "artist";

/** A challenge as the app sends it: the base64url SHA-256 of its verifier (RFC 7636, S256), 43 characters. */
export const appChallengeOk = (c: unknown): c is string => typeof c === "string" && /^[A-Za-z0-9_-]{43}$/.test(c);

/** The address that ends the app's sign-in sheet, with what the app needs to know. */
export function appReturn(q: Record<string, string>) {
  return `${APP_RETURN}?${new URLSearchParams(q)}`;
}

/** A problem, in the app's words (googleProblemText). */
export function appProblem(reason: GoogleProblem) {
  return appReturn({ problem: reason, message: googleProblemText(reason, {}, "app") ?? "" });
}

/**
 * Whether a trip was the app's, asked before it's used up: a trip the app can't finish (too old, or its cookie gone)
 * still ends the app's sheet, with why, rather than leaving the site's login page in it.
 */
export async function appTripOf(stateParam: string | null) {
  if (!stateParam || stateParam.length > 200) return false;
  return !!(await one("SELECT 1 FROM oauth_states WHERE state_hash = ? AND app_challenge IS NOT NULL", sha256Hex(stateParam)));
}

/** In from the app: a one-time code for it to swap, with its secret, for a sign-in key (takeAppSignIn). */
async function appSignIn(userId: string, challenge: string, notice: AppNotice | null) {
  const code = token();
  await run("DELETE FROM app_sign_ins WHERE expires_at < ?", nowIso());
  await run(
    "INSERT INTO app_sign_ins (code_hash, user_id, challenge, notice, expires_at) VALUES (?, ?, ?, ?, ?)",
    sha256Hex(code), userId, challenge, notice, inMinutes(APP_CODE_MINUTES),
  );
  return appReturn({ code });
}

/** Whether a verifier is the secret a challenge was made from (RFC 7636: 43 to 128 characters). */
function madeFrom(verifier: unknown, challenge: string) {
  if (typeof verifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const a = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Swaps the app's one-time code for the account it signs in to: once, within APP_CODE_MINUTES, and only with the
 * secret its challenge was made from. A code is used up by any try, right or wrong.
 */
export async function takeAppSignIn(code: unknown, verifier: unknown): Promise<{ userId: string; notice: AppNotice | null } | null> {
  if (typeof code !== "string" || !code || code.length > 100) return null;
  const hash = sha256Hex(code);
  const row = await tx(async () => {
    const r = await one<{ user_id: string; challenge: string; notice: string | null; expires_at: string }>(
      "SELECT user_id, challenge, notice, expires_at FROM app_sign_ins WHERE code_hash = ?",
      hash,
    );
    if (r) await run("DELETE FROM app_sign_ins WHERE code_hash = ?", hash);
    return r;
  });
  if (!row || row.expires_at <= nowIso() || !madeFrom(verifier, row.challenge)) return null;
  return { userId: row.user_id, notice: (["fresh-google", "new"] as const).find((n) => n === row.notice) ?? null };
}

/**
 * A sign-up the app is finishing (it waits for a name), with Google or, in the app, with Apple (lib/apple.ts): only
 * with the app's secret, while it's current.
 */
export async function appPendingSignup(signup: unknown, verifier: unknown, provider: "google" | "apple" = "google"): Promise<PendingSignup | undefined> {
  if (typeof signup !== "string" || !signup || signup.length > 100) return undefined;
  const row = await one<PendingSignup & { app_challenge: string | null }>(
    `SELECT token_hash, provider, subject, email, first_name, last_name, next, sides, shades, refresh_token, refresh_client, app_challenge
       FROM oauth_signups WHERE token_hash = ? AND provider = ? AND expires_at > ?`,
    sha256Hex(signup), provider, nowIso(),
  );
  return row?.app_challenge && madeFrom(verifier, row.app_challenge) ? row : undefined;
}
