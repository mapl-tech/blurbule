import "server-only";
import { cookies } from "next/headers";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { one, run, tx, nowIso } from "./db";
import { accountEmailConfirmed } from "./newsletter";
import { currentSessionKey, getCurrentUser, homeFor, startSession, type Role } from "./auth";
import { clearAttempts, noteAttempt, recentAttempts } from "./limits";
import { sitePathOrNull, withFlash } from "./paths";
import { seal, unseal } from "./sealed";
import { firstStepAfterGoogle, validTimezone } from "./new-account";
import { CONFIRM_MINUTES, googleConfigured, type FromPage, type Intent, type PendingSignup } from "./google";
import { appleLinkOf, appleServicesId, appleUserOf, cleanAppleName, signInWithApple, type AppleProblem, type AppleProfile } from "./apple";
import { markHeardAsk } from "./heard-about-save";

// Continue with Apple on the website (the user, 2026-12-23: "add Apple to blurbule.com too"), beside Continue with
// Google, and the same three ways (lib/google.ts): signing in (or signing up someone new, as a learner), connecting Apple
// to the account someone is logged in to, and confirming it's them before a change that would otherwise ask for a
// password. What happens once Apple's answer checks out is lib/apple.ts's, shared with the iPhone app.
//
// The trip: the button (components/AppleButton.tsx) opens /api/auth/apple, which remembers the trip and sends them to
// Apple's sign-in page. Asking for their name and email address means Apple sends its answer back as a form it posts
// (response_mode form_post) to /api/auth/apple/callback, from Apple's page. A browser doesn't send a SameSite=Lax cookie
// with a form posted from another site, so neither the trip's cookie nor the login cookie arrives with it. The answer is
// kept, sealed, in a short-lived cookie of its own on the way through, and the browser is sent straight on to the same
// address (303). That visit is the browser's own, so both cookies arrive with it; there the trip is checked against its
// cookie, Apple's answer against Apple's keys (lib/apple.ts, verifyAppleWebToken), and the trip finishes.
//
// Setting up: a Services ID in Apple's developer account, grouped with the app's ID (com.blurbule.app) so a person is
// the same to both, with the site's domain and SITE_URL + /api/auth/apple/callback as its return URL (Apple takes only
// https addresses on a real domain), then APPLE_SERVICES_ID. Without it, the Apple button doesn't show. The Sign in with
// Apple key (APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY) also gets a refresh token, to end the connection at Apple
// when the account is deleted or Apple is disconnected.

/** The cookie holding a trip's random state while they're at Apple, sent back only to /api/auth/apple/... */
export const APPLE_STATE_COOKIE = "mmu_apple";
export const APPLE_STATE_PATH = "/api/auth/apple";
/** Where Apple's sign-in page posts its answer, and where the browser brings it on to. */
export const APPLE_CALLBACK_PATH = "/api/auth/apple/callback";
/** The cookie holding someone new's place while they finish signing up on /signup/apple. */
export const APPLE_SIGNUP_COOKIE = "mmu_apple_signup";
/** The cookie holding the device's time zone while they're at Apple, so an account made with Apple starts in it. */
const APPLE_ZONE_COOKIE = "mmu_apple_zone";
/** The cookie carrying Apple's answer, sealed, from the form Apple posts to the browser's own visit that follows. */
const APPLE_ANSWER_COOKIE = "mmu_apple_answer";
const STATE_MINUTES = 10;
const ANSWER_MINUTES = 5;
const SIGNUP_MINUTES = 30;

const AUTH_URL = "https://appleid.apple.com/auth/authorize";

export type AppleWebProblem =
  | AppleProblem
  | "cancelled" // they turned back at Apple
  | "off" // Continue with Apple isn't set up on this site
  | "taken" // that Apple Account is connected to another Blurbule account
  | "wrong-account"; // confirming: not the Apple Account connected to this one

type Trip = {
  intent: Intent;
  user_id: string | null;
  nonce: string;
  redirect_uri: string;
  from_page: FromPage;
  next: string | null;
  sides: string | null;
  shades: string | null;
  /** The device's time zone, from the button; kept in a cookie, not with the trip. */
  timezone?: string | null;
};

/** What Apple's sign-in page posted: each field as Apple sent it, or null. */
export type AppleAnswer = { state: string | null; code: string | null; idToken: string | null; user: string | null; error: string | null };

const token = (bytes = 32) => randomBytes(bytes).toString("base64url");
const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const secure = () => process.env.NODE_ENV === "production";

/** The address of the button that starts a trip to Apple, carrying where to go after and what they're signing up for. */
export function appleStartHref(o: {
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
  return `${APPLE_STATE_PATH}${query ? `?${query}` : ""}`;
}

/**
 * Starts a trip: remembers it (state, nonce and what it's for), sets the cookie that ties it to this browser, and
 * returns Apple's sign-in address to send them to, asking for their name and email address.
 */
export async function beginAppleTrip(t: Omit<Trip, "nonce">) {
  const state = token();
  const nonce = token();
  // Trips nobody came back from, and sign-ups nobody finished, go as new ones start.
  await run("DELETE FROM oauth_states WHERE expires_at < ?", nowIso());
  await run("DELETE FROM oauth_signups WHERE expires_at < ?", nowIso());
  // Apple's web sign-in has no PKCE verifier: the state, its cookie and the nonce Apple signs tie the answer to the trip.
  await run(
    `INSERT INTO oauth_states (state_hash, provider, intent, user_id, code_verifier, nonce, redirect_uri, from_page, next, sides, shades, expires_at)
     VALUES (?, 'apple', ?, ?, '', ?, ?, ?, ?, ?, ?, ?)`,
    sha256Hex(state), t.intent, t.user_id, nonce, t.redirect_uri, t.from_page, t.next, t.sides, t.shades, inMinutes(STATE_MINUTES),
  );
  const jar = await cookies();
  const tripCookie = { httpOnly: true, sameSite: "lax" as const, secure: secure(), path: APPLE_STATE_PATH, maxAge: STATE_MINUTES * 60 };
  jar.set(APPLE_STATE_COOKIE, state, tripCookie);
  const zone = t.timezone && t.timezone.length <= 64 && validTimezone(t.timezone) === t.timezone ? t.timezone : null;
  if (zone) jar.set(APPLE_ZONE_COOKIE, zone, tripCookie);
  else jar.set(APPLE_ZONE_COOKIE, "", { ...tripCookie, maxAge: 0 });
  // Spaces as %20, as Apple's own examples send them.
  const q = Object.entries({
    client_id: appleServicesId() ?? "",
    redirect_uri: t.redirect_uri,
    response_type: "code id_token",
    response_mode: "form_post",
    scope: "name email",
    state,
    nonce,
  })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
  return `${AUTH_URL}?${q}`;
}

const answerCookie = () => ({ httpOnly: true, sameSite: "lax" as const, secure: secure(), path: APPLE_STATE_PATH, maxAge: ANSWER_MINUTES * 60 });

/**
 * Keeps what Apple's sign-in page posted, sealed, in a cookie for the browser's own visit that follows (above). Fields
 * longer than Apple's ever are left out, so the answer fails its checks there.
 */
export async function keepAppleAnswer(form: URLSearchParams) {
  const field = (name: string, max: number) => {
    const v = form.get(name);
    return v && v.length <= max ? v : null;
  };
  const answer: AppleAnswer = {
    state: field("state", 200),
    code: field("code", 1000),
    idToken: field("id_token", 2500),
    user: field("user", 1000),
    error: field("error", 100),
  };
  (await cookies()).set(APPLE_ANSWER_COOKIE, seal(JSON.stringify(answer)), answerCookie());
}

/** Apple's answer, kept by keepAppleAnswer, used up: null when there's none, or it doesn't open. */
export async function takeAppleAnswer(): Promise<AppleAnswer | null> {
  const jar = await cookies();
  const sealed = jar.get(APPLE_ANSWER_COOKIE)?.value;
  jar.set(APPLE_ANSWER_COOKIE, "", { ...answerCookie(), maxAge: 0 });
  if (!sealed || sealed.length > 4096) return null;
  try {
    const v: unknown = JSON.parse(unseal(sealed));
    if (!v || typeof v !== "object") return null;
    const a = v as Record<string, unknown>;
    const text = (x: unknown) => (typeof x === "string" ? x : null);
    return { state: text(a.state), code: text(a.code), idToken: text(a.idToken), user: text(a.user), error: text(a.error) };
  } catch {
    return null;
  }
}

/**
 * The trip this answer belongs to, used up: the state Apple sent back has to be the one in this browser's cookie, and a
 * trip to Apple still on record. Null if it isn't, or it's over 10 minutes old.
 */
export async function takeAppleTrip(stateParam: string | null): Promise<Trip | null> {
  const jar = await cookies();
  const cookieState = jar.get(APPLE_STATE_COOKIE)?.value ?? "";
  const zone = jar.get(APPLE_ZONE_COOKIE)?.value ?? null;
  const spent = { httpOnly: true, sameSite: "lax" as const, secure: secure(), path: APPLE_STATE_PATH, maxAge: 0 };
  jar.set(APPLE_STATE_COOKIE, "", spent);
  jar.set(APPLE_ZONE_COOKIE, "", spent);
  const state = stateParam ?? "";
  if (!state || !cookieState || state.length > 200) return null;
  const a = Buffer.from(state);
  const b = Buffer.from(cookieState);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const hash = sha256Hex(state);
  return await tx(async () => {
    const row = await one<Trip & { expires_at: string }>(
      "SELECT intent, user_id, nonce, redirect_uri, from_page, next, sides, shades, expires_at FROM oauth_states WHERE state_hash = ? AND provider = 'apple'",
      hash,
    );
    if (!row) return null;
    await run("DELETE FROM oauth_states WHERE state_hash = ?", hash);
    return row.expires_at > nowIso() ? { ...row, timezone: zone && validTimezone(zone) === zone ? zone : null } : null;
  });
}

/** The name in Apple's `user` field, which Apple sends only the first time someone uses their Apple Account with Blurbule. */
export function appleUserName(user: string | null): { firstName: string; lastName: string } {
  try {
    const v: unknown = JSON.parse(user ?? "");
    const name = v && typeof v === "object" ? (v as { name?: { firstName?: unknown; lastName?: unknown } }).name : undefined;
    return { firstName: cleanAppleName(name?.firstName), lastName: cleanAppleName(name?.lastName) };
  } catch {
    return { firstName: "", lastName: "" };
  }
}

/** Where a problem is shown: back on the page the trip started from, with a short message (appleWebProblemText). */
export function appleProblemPath(trip: Pick<Trip, "from_page" | "next">, reason: AppleWebProblem) {
  if (trip.from_page === "account") return `/account?apple=${reason}#sign-in`;
  const next = sitePathOrNull(trip.next);
  return `/${trip.from_page === "signup" ? "signup" : "login"}?apple=${reason}${next ? `&next=${encodeURIComponent(next)}` : ""}`;
}

/**
 * What each problem says, in the site's voice (the app's are lib/apple.ts's appleProblemText). `linked`: the account
 * someone is logged in to already has an Apple Account connected.
 */
export function appleWebProblemText(reason: string | undefined | null, ctx: { linked?: boolean } = {}): string | null {
  const otherWay = googleConfigured() ? "Use Continue with Google or your email address instead." : "Use your email address and password instead.";
  switch (reason) {
    case "cancelled":
      return "Signing in with Apple was cancelled. Try again, or use your email address and password.";
    case "expired":
      return "That took too long, or started in another tab. Try again.";
    case "failed":
      return "Signing in with Apple didn’t work just now. Try again in a minute.";
    case "unverified":
      return `Apple hasn’t confirmed the email address on that Apple Account, so we can’t use it. ${otherWay}`;
    case "no-email":
      return `Apple didn’t share an email address, and every Blurbule account needs one. ${otherWay}`;
    case "off":
      return "Signing in with Apple isn’t available right now. Use your email address and password.";
    case "sample":
      return "Sample accounts can’t log in on the live site.";
    case "taken":
      return "That Apple Account is already connected to another Blurbule account.";
    case "other-apple":
      return ctx.linked
        ? "Your account is already connected to an Apple Account. Disconnect it first to connect another."
        : "Your Blurbule account is connected to a different Apple Account. Continue with that one, or log in with your email address and password.";
    case "wrong-account":
      return "That isn’t the Apple Account connected to Blurbule. Continue with the one you connected.";
    case "log-in-first":
      return "There’s already a Blurbule account with that email address. Log in with your password, then connect Apple on your Account page.";
    case "use-google":
      return "There’s already a Blurbule account with that email address. Continue with Google to open it, then connect Apple on your Account page.";
    default:
      return null;
  }
}

/** Apple confirmed the account's address: a newsletter asked for when signing up, waiting on that, starts. */
async function newsletterNow(userId: string) {
  await accountEmailConfirmed(userId).catch((err) => console.error(`[apple] Couldn't start the newsletter for account ${userId}.`, err));
}

type Extra = {
  /** The name Apple gave, the first time only. */
  firstName: string;
  lastName: string;
  /** Apple's refresh token, sealed, when the Sign in with Apple key is set (lib/apple.ts, appleRefreshToken). */
  refreshToken: string | null;
};

/**
 * Signs in with Apple (lib/apple.ts, signInWithApple): the connected account, or the account with that email address,
 * or someone new, as a learner, who stops on /signup/apple only when Apple gave no full name.
 */
async function signIn(trip: Trip, profile: AppleProfile, extra: Extra): Promise<string> {
  const outcome = await signInWithApple({
    profile,
    firstName: extra.firstName,
    lastName: extra.lastName,
    teach: false,
    timezone: trip.timezone ?? null,
    challenge: null,
    refreshToken: extra.refreshToken,
    refreshClient: appleServicesId(),
    web: { next: trip.next, sides: trip.sides, shades: trip.shades },
  });
  if (outcome.kind === "problem") {
    // Logging in the way they always have comes first for these, so they're shown on the login page, as Google's are.
    const atLogin = outcome.reason === "log-in-first" || outcome.reason === "use-google";
    return appleProblemPath(atLogin ? { ...trip, from_page: "login" } : trip, outcome.reason);
  }
  if (outcome.kind === "finish") {
    (await cookies()).set(APPLE_SIGNUP_COOKIE, outcome.signup, { httpOnly: true, sameSite: "lax", secure: secure(), path: "/", maxAge: SIGNUP_MINUTES * 60 });
    return "/signup/apple";
  }
  await startSession(outcome.userId);
  // Someone new goes to their first step: the learner's, or adding teaching (lib/new-account.ts, firstStepAfterGoogle).
  if (outcome.notice === "new") {
    // They skipped the sign-up form, and its "How did you hear about us?": asked once on a page after this one.
    await markHeardAsk(outcome.userId);
    return firstStepAfterGoogle(trip);
  }
  const user = await one<{ role: Role; learns: number; teaches: number }>(
    "SELECT role, learner_since IS NOT NULL AS learns, artist_since IS NOT NULL AS teaches FROM users WHERE id = ?",
    outcome.userId,
  );
  const next = sitePathOrNull(trip.next) ?? (user ? await homeFor({ role: user.role, learns: !!user.learns, teaches: !!user.teaches }) : "/");
  // The page they land on says why the face photo is gone (components/Flash.tsx).
  return outcome.notice === "fresh-apple" ? withFlash(next, "fresh-apple") : next;
}

/**
 * Connects Apple to the account someone is logged in to. Unlike Google, any Apple Account they choose: Apple lets people
 * hide their address behind one of its own (Hide My Email), and Apple asks sites to respect that, so the address Apple
 * gives needn't be the account's. It's shown on the Account page, so they can see it.
 */
async function link(trip: Trip, profile: AppleProfile, extra: Extra): Promise<string> {
  const current = await getCurrentUser();
  if (!current || current.id !== trip.user_id) return `/login?next=${encodeURIComponent("/account")}`;
  const linked = await appleUserOf(profile.sub);
  if (linked && linked !== current.id) return appleProblemPath(trip, "taken");
  if (linked === current.id) return "/account?apple=linked#sign-in";
  if (await appleLinkOf(current.id)) return appleProblemPath(trip, "other-apple");
  // Apple has confirmed the address: when it's the account's own, it's confirmed here too.
  const own = !!profile.email && profile.email === current.email.toLowerCase();
  try {
    await tx(async () => {
      await run(
        "INSERT INTO sign_in_links (provider, subject, user_id, email, refresh_token, refresh_client, last_used_at) VALUES ('apple', ?, ?, ?, ?, ?, ?)",
        profile.sub, current.id, profile.email ?? "", extra.refreshToken, extra.refreshToken ? appleServicesId() : null, nowIso(),
      );
      if (own) await run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?", nowIso(), current.id);
    });
  } catch (err) {
    // Connected the same moment in another tab: whichever came first stands.
    console.error(`[apple] Couldn't connect Apple to account ${current.id}.`, err);
    return (await appleUserOf(profile.sub)) === current.id ? "/account?apple=linked#sign-in" : appleProblemPath(trip, "failed");
  }
  if (own) await newsletterNow(current.id);
  return "/account?apple=linked#sign-in";
}

/** Notes that someone just confirmed it's them with Apple, on this device only, for CONFIRM_MINUTES. */
async function noteConfirmed(userId: string) {
  const key = await currentSessionKey();
  if (key) await noteAttempt(`apple-confirmed:${userId}:${key}`);
}

/** Whether someone confirmed it's them with Apple on this device in the last CONFIRM_MINUTES. */
export async function confirmedWithApple(userId: string) {
  const key = await currentSessionKey();
  return !!key && (await recentAttempts(`apple-confirmed:${userId}:${key}`, CONFIRM_MINUTES)) > 0;
}

/** Uses up a check with Apple, once the change it was for is made. */
export async function spendAppleConfirmation(userId: string) {
  const key = await currentSessionKey();
  if (key) await clearAttempts(`apple-confirmed:${userId}:${key}`);
}

/** Confirms it's them, with the Apple Account connected to the one they're logged in to. */
async function confirm(trip: Trip, profile: AppleProfile): Promise<string> {
  const current = await getCurrentUser();
  if (!current || current.id !== trip.user_id) return `/login?next=${encodeURIComponent("/account")}`;
  if ((await appleUserOf(profile.sub)) !== current.id) return appleProblemPath(trip, "wrong-account");
  await noteConfirmed(current.id);
  await run("UPDATE sign_in_links SET email = COALESCE(?, email), last_used_at = ? WHERE provider = 'apple' AND subject = ?", profile.email, nowIso(), profile.sub);
  return sitePathOrNull(trip.next) ?? "/account?apple=confirmed";
}

/** What happens once Apple's answer has checked out: where to send them next. */
export function finishAppleTrip(trip: Trip, profile: AppleProfile, extra: Extra): Promise<string> {
  return trip.intent === "link" ? link(trip, profile, extra) : trip.intent === "confirm" ? confirm(trip, profile) : signIn(trip, profile, extra);
}

/** The sign-up with Apple this browser is finishing on /signup/apple, while it's current. */
export async function pendingAppleSignup(): Promise<PendingSignup | undefined> {
  const value = (await cookies()).get(APPLE_SIGNUP_COOKIE)?.value;
  if (!value || value.length > 100) return undefined;
  return await one<PendingSignup>(
    `SELECT token_hash, provider, subject, email, first_name, last_name, next, sides, shades, refresh_token, refresh_client
       FROM oauth_signups WHERE token_hash = ? AND provider = 'apple' AND app_challenge IS NULL AND expires_at > ?`,
    sha256Hex(value),
    nowIso(),
  );
}

/** Ends a finished (or abandoned) sign-up with Apple on the website. */
export async function dropPendingAppleSignup(tokenHash: string) {
  await run("DELETE FROM oauth_signups WHERE token_hash = ?", tokenHash);
  (await cookies()).delete(APPLE_SIGNUP_COOKIE);
}
