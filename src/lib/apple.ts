import "server-only";
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign as signWith, timingSafeEqual, verify as verifyWith, type KeyObject } from "node:crypto";
import { one, run, tx, nowIso } from "./db";
import { accountEmailConfirmed } from "./newsletter";
import { NO_PASSWORD } from "./auth";
import { clearAttempts } from "./limits";
import { isSampleEmail, sampleAccountsLocked } from "./site-url";
import { NAME_MAX } from "./names";
import { seal, unseal } from "./sealed";
import { setNames, startFresh } from "./account";
import { fullName, insertAccount } from "./new-account";

// Sign in with Apple, in the iPhone app (the user, 2026-12-23: "Can I add Sign in with Apple? ... -> yes"; Apple asks
// for it beside Google sign-in). iOS shows Apple's own sheet (Face ID, or the Apple Account's password) and hands the app
// Apple's answer: an identity token, a JSON Web Token that Apple signs, saying who the person is to this app. The app
// sends it to api/app/apple/session with the nonce it started with, and it's checked against Apple's published keys:
// from Apple, for this app, still current, for this sign-in, and used once. Then, as with Google (lib/google.ts): the
// connected account; or the account with that email address, when Apple runs the address; or someone new, signed up as
// a learner (on both sides when they ticked Teach makeup), with no password until they choose one.
//
// Apple gives the person's name only the first time they use their Apple Account with the app, and only to the app,
// never in the token, so the app sends it along. Someone who chose not to share it adds it on the app's "Almost there"
// screen (api/app/apple/signup). Apple may give an address of its own (Hide My Email, @privaterelay.appleid.com) that
// forwards to theirs.
//
// The website offers Continue with Apple too (the user, 2026-12-23: "add Apple to blurbule.com too"): Apple's own
// sign-in page sends its answer back to the site, which is a client of its own to Apple, its Services ID
// (APPLE_SERVICES_ID), grouped with the app's ID so a person is the same to both. The trip there and back is in
// lib/apple-web.ts; what happens once Apple's answer checks out is the same, here.
//
// Ending the connection at Apple when an account is deleted, as Apple asks, takes a refresh token from Apple, which takes
// this app's Sign in with Apple key: APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY (the .p8 file's text). Without
// them, signing in works and nothing is kept to end the connection with. A token is ended by the client it came from,
// the app or the website, so each is kept with its client (refresh_client; empty for the app's).

const ISSUER = "https://appleid.apple.com";
const KEYS_URL = "https://appleid.apple.com/auth/keys";
const TOKEN_URL = "https://appleid.apple.com/auth/token";
const REVOKE_URL = "https://appleid.apple.com/auth/revoke";
const SIGNUP_MINUTES = 30;

/** Who the app is to Apple: its bundle ID. */
export const appleClientId = () => process.env.APPLE_BUNDLE_ID?.trim() || "com.blurbule.app";

/**
 * Who the website is to Apple: its Services ID, grouped with the app's ID. Without it, the website doesn't offer
 * Continue with Apple (lib/apple-web.ts).
 */
export const appleServicesId = () => process.env.APPLE_SERVICES_ID?.trim() || null;
export const appleWebConfigured = () => !!appleServicesId();

/** Whether this app's Sign in with Apple key is set, to get refresh tokens with and end connections at Apple. */
export const appleKeyConfigured = () => !!(process.env.APPLE_TEAM_ID?.trim() && process.env.APPLE_KEY_ID?.trim() && process.env.APPLE_PRIVATE_KEY?.trim());

export type AppleProblem =
  | "failed" // Apple's answer didn't check out, or Apple's keys didn't arrive to check it with
  | "expired" // Apple's answer ran out, or was used already
  | "unverified" // Apple hasn't confirmed the address
  | "no-email" // Apple gave no address, and every account needs one
  | "sample" // a sample account on the live site
  | "other-apple" // the account with that address is connected to a different Apple Account
  | "log-in-first" // an account already has that address, and Apple doesn't run it
  | "use-google"; // ... and that account was made with Google, and has no password

/** What each problem says, in the site's voice, as the app shows it. */
export function appleProblemText(reason: AppleProblem): string {
  switch (reason) {
    case "failed":
      return "Signing in with Apple didn’t work just now. Try again in a minute.";
    case "expired":
      return "That took too long. Try again.";
    case "unverified":
      return "Apple hasn’t confirmed the email address on that Apple Account, so we can’t use it. Use Continue with Google or your email address instead.";
    case "no-email":
      return "Apple didn’t share an email address, and every Blurbule account needs one. Use Continue with Google or your email address instead.";
    case "sample":
      return "Sample accounts can’t log in on the live site.";
    case "other-apple":
      return "Your Blurbule account is connected to a different Apple Account. Continue with that one, or log in with your email address and password.";
    case "log-in-first":
      return "There’s already a Blurbule account with that email address. Log in with your email address and password.";
    case "use-google":
      return "There’s already a Blurbule account with that email address. Continue with Google to open it.";
  }
}

export type AppleProfile = {
  /** Apple's ID for the person: the same in all of this team's apps, and it never changes. */
  sub: string;
  /** Lowercased; null when Apple gave none. */
  email: string | null;
  /** Hide My Email: an address of Apple's that forwards to theirs. */
  privateRelay: boolean;
  /**
   * Apple runs the address (iCloud's, or its own forwarding address), so it knows who owns it today. Any other address
   * was checked when the Apple Account was set up and may have changed hands since, so, as with Google, it doesn't let
   * anyone into an existing account on Apple's word alone.
   */
  authoritative: boolean;
  /** When Apple's answer runs out (seconds since 1970), so its nonce is kept that long. */
  exp: number;
  /** The SHA-256 of the app's nonce, as Apple signed it. */
  nonce: string;
};

const token = (bytes = 32) => randomBytes(bytes).toString("base64url");
const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** A name as the app sends it from Apple's answer: trimmed, single-spaced and kept to the site's length. */
export const cleanAppleName = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, NAME_MAX) : "");

/** The nonce as the app made it: 32 random bytes, base64url (43 characters); never shorter than 32 characters. */
const rawNonceOk = (n: unknown): n is string => typeof n === "string" && /^[A-Za-z0-9._~-]{32,128}$/.test(n);

/** A JSON Web Token's header or claims, or null when it isn't JSON. */
function part(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// Apple's public keys, by key ID. Kept for an hour; a key not seen before (Apple adds new ones) is asked for again, but
// at most once a minute, so nobody can make the site ask Apple over and over.
let keys: { at: number; byKid: Map<string, KeyObject> } | null = null;
let lastFetch = 0;

async function fetchKeys(): Promise<Map<string, KeyObject> | null> {
  try {
    const res = await fetch(KEYS_URL, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const body = (await res.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys)) return null;
    const byKid = new Map<string, KeyObject>();
    for (const k of body.keys as Record<string, unknown>[]) {
      if (!k || typeof k.kid !== "string" || k.kty !== "RSA") continue;
      try {
        byKid.set(k.kid, createPublicKey({ key: k as JsonWebKey, format: "jwk" }));
      } catch {
        // A key that can't be read is left out; the others still work.
      }
    }
    return byKid;
  } catch {
    return null;
  }
}

async function appleKey(kid: string): Promise<KeyObject | null> {
  const now = Date.now();
  const known = keys?.byKid.get(kid);
  if (known && keys && now - keys.at < 60 * 60_000) return known;
  if (now - lastFetch < 60_000) return known ?? null;
  lastFetch = now;
  const fresh = await fetchKeys();
  if (fresh) keys = { at: now, byKid: fresh };
  return keys?.byKid.get(kid) ?? null;
}

/**
 * Checks what Apple's answer says: from Apple, for this app, still current, for this sign-in (the nonce), and, when it
 * gives an address, one Apple has confirmed. Pure, so it can be tested.
 */
export function checkAppleClaims(
  c: Record<string, unknown> | null,
  expect: { clientId: string; nonce: string; now?: number },
): { ok: true; profile: AppleProfile } | { ok: false; reason: AppleProblem } {
  const now = (expect.now ?? Date.now()) / 1000;
  const fail = { ok: false as const, reason: "failed" as const };
  if (!c) return fail;
  if (c.iss !== ISSUER) return fail;
  if (c.aud !== expect.clientId) return fail;
  if (typeof c.exp !== "number") return fail;
  if (c.exp + 60 < now) return { ok: false, reason: "expired" };
  if (typeof c.iat === "number" && c.iat > now + 300) return fail;
  if (typeof c.nonce !== "string" || !safeEqual(c.nonce, expect.nonce)) return fail;
  if (typeof c.sub !== "string" || !c.sub || c.sub.length > 255) return fail;
  const email = typeof c.email === "string" && c.email.trim() ? c.email.trim().toLowerCase() : null;
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email))) return fail;
  if (email && c.email_verified !== true && c.email_verified !== "true") return { ok: false, reason: "unverified" };
  const relay = !!email && email.endsWith("@privaterelay.appleid.com");
  return {
    ok: true,
    profile: {
      sub: c.sub,
      email,
      privateRelay: relay || c.is_private_email === true || c.is_private_email === "true",
      authoritative: relay || (!!email && /@(icloud|me|mac)\.com$/.test(email)),
      exp: c.exp,
      nonce: c.nonce,
    },
  };
}

/** What an identity token says, when Apple signed it (RS256, with one of its published keys); otherwise null. */
async function signedClaims(identityToken: unknown): Promise<Record<string, unknown> | null> {
  if (typeof identityToken !== "string" || identityToken.length > 8192) return null;
  const parts = identityToken.split(".");
  if (parts.length !== 3 || !parts[2]) return null;
  const header = part(parts[0]);
  if (!header || header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid || header.kid.length > 100) return null;
  const key = await appleKey(header.kid);
  if (!key) return null;
  let signed = false;
  try {
    signed = verifyWith("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"));
  } catch {
    signed = false;
  }
  return signed ? part(parts[1]) : null;
}

type Checked = { ok: true; profile: AppleProfile } | { ok: false; reason: AppleProblem };

/** Checks the identity token the app sends: Apple's own signature, then what it says, for the app's nonce (its SHA-256). */
export async function verifyAppleToken(identityToken: unknown, rawNonce: unknown, now = Date.now()): Promise<Checked> {
  const fail = { ok: false as const, reason: "failed" as const };
  if (!rawNonceOk(rawNonce)) return fail;
  const claims = await signedClaims(identityToken);
  if (!claims) return fail;
  return checkAppleClaims(claims, { clientId: appleClientId(), nonce: sha256Hex(rawNonce), now });
}

/**
 * Checks the identity token Apple's sign-in page sends the website (lib/apple-web.ts): Apple's own signature, then what
 * it says, for the website's Services ID and this trip's nonce, which the website sends as it is.
 */
export async function verifyAppleWebToken(identityToken: unknown, nonce: string, now = Date.now()): Promise<Checked> {
  const fail = { ok: false as const, reason: "failed" as const };
  const clientId = appleServicesId();
  if (!clientId || !nonce) return fail;
  const claims = await signedClaims(identityToken);
  if (!claims) return fail;
  return checkAppleClaims(claims, { clientId, nonce, now });
}

/**
 * Uses up an answer from Apple, so it can't be sent again: false when it was used already. Its nonce is kept until the
 * answer would have run out.
 */
export async function spendAppleAnswer(profile: AppleProfile): Promise<boolean> {
  await run("DELETE FROM apple_nonces WHERE expires_at < ?", nowIso());
  const until = new Date(Math.max(profile.exp * 1000, Date.now()) + 5 * 60_000).toISOString();
  const { changes } = await run("INSERT INTO apple_nonces (nonce, expires_at) VALUES (?, ?) ON CONFLICT (nonce) DO NOTHING", profile.nonce, until);
  return changes === 1;
}

/**
 * The client secret Apple asks for: a token signed with this app's Sign in with Apple key (ES256), good for 5 minutes,
 * for the client asking: the app, or the website.
 */
function clientSecret(client: string): string {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "ES256", kid: process.env.APPLE_KEY_ID!.trim() });
  const body = b64({ iss: process.env.APPLE_TEAM_ID!.trim(), iat: now, exp: now + 300, aud: ISSUER, sub: client });
  const key = createPrivateKey(process.env.APPLE_PRIVATE_KEY!.trim().replace(/\\n/g, "\n"));
  const signature = signWith("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${signature.toString("base64url")}`;
}

/**
 * Swaps a one-time authorization code for Apple's refresh token, sealed, to end the connection with when the account is
 * deleted: the app's code, or, with `web`, the website's (which names the address Apple sent it back to, as Apple asks).
 * Null without this app's key, or when Apple's answer doesn't arrive or is about someone else.
 */
export async function appleRefreshToken(code: unknown, sub: string, web?: { redirectUri: string }): Promise<string | null> {
  const client = web ? appleServicesId() : appleClientId();
  if (!client || !appleKeyConfigured() || typeof code !== "string" || !code || code.length > 1000) return null;
  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: client,
        client_secret: clientSecret(client),
        code,
        grant_type: "authorization_code",
        ...(web ? { redirect_uri: web.redirectUri } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`[apple] Apple didn't swap a sign-in code for a refresh token (${res.status}).`);
      return null;
    }
    const body = (await res.json()) as { refresh_token?: unknown; id_token?: unknown };
    // Straight from Apple over HTTPS, so what it says is enough: it has to be about the same person.
    const parts = typeof body.id_token === "string" ? body.id_token.split(".") : [];
    const claims = parts.length === 3 ? part(parts[1]) : null;
    if (typeof body.refresh_token !== "string" || !body.refresh_token || body.refresh_token.length > 2000 || claims?.sub !== sub) return null;
    return seal(body.refresh_token);
  } catch (err) {
    console.error("[apple] Couldn't swap a sign-in code for a refresh token.", err);
    return null;
  }
}

/**
 * Ends an account's connection at Apple, as Apple asks when an account is deleted (or Apple is disconnected), with the
 * client the token came from: the app's unless it says otherwise. Quietly, when it can't.
 */
export async function revokeApple(sealedToken: string | null | undefined, userId: string, client?: string | null) {
  if (!sealedToken || !appleKeyConfigured()) return;
  const id = client || appleClientId();
  try {
    const res = await fetch(REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: id, client_secret: clientSecret(id), token: unseal(sealedToken), token_type_hint: "refresh_token" }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`[apple] Apple didn't end account ${userId}'s connection (${res.status}).`);
  } catch (err) {
    console.error(`[apple] Couldn't end account ${userId}'s connection at Apple.`, err);
  }
}

/** The account an Apple Account is connected to. */
export const appleUserOf = async (sub: string) =>
  (await one<{ user_id: string }>("SELECT user_id FROM sign_in_links WHERE provider = 'apple' AND subject = ?", sub))?.user_id ?? null;

/**
 * The Apple Account connected to an account, if there is one: Apple's ID for the person, the address Apple gives (its own
 * forwarding one, with Hide My Email), and the sealed refresh token with the client it came from.
 */
export const appleLinkOf = async (userId: string) =>
  await one<{ subject: string; email: string; refresh_token: string | null; refresh_client: string | null }>(
    "SELECT subject, email, refresh_token, refresh_client FROM sign_in_links WHERE provider = 'apple' AND user_id = ?",
    userId,
  );

export const unlinkApple = async (userId: string) => await run("DELETE FROM sign_in_links WHERE provider = 'apple' AND user_id = ?", userId);

export type AppleOutcome =
  | { kind: "in"; userId: string; notice: "fresh-apple" | "new" | null }
  | { kind: "finish"; signup: string; email: string; firstName: string; lastName: string }
  | { kind: "problem"; reason: AppleProblem };

type Start = {
  profile: AppleProfile;
  /** The name Apple gave the app, the first time only. */
  firstName: string;
  lastName: string;
  /**
   * Teach makeup was ticked on the app's sign-up screen: a new account starts on both sides. On the website a new
   * account starts as a learner, and teaching is added on the page it goes to next (/teach).
   */
  teach: boolean;
  timezone: string | null;
  /**
   * The app's challenge: a sign-up waiting for a name is finished only with its secret (lib/google.ts, appPendingSignup).
   * Null on the website, whose sign-up waits in a cookie instead (lib/apple-web.ts).
   */
  challenge: string | null;
  /** Apple's refresh token, sealed, when this app's key is set (appleRefreshToken), and the client it came from. */
  refreshToken: string | null;
  refreshClient: string | null;
  /** On the website: where they were going, the side they came to sign up for, and the skin tone finder's shades. */
  web?: { next: string | null; sides: string | null; shades: string | null };
};

const problem = (reason: AppleProblem): AppleOutcome => ({ kind: "problem", reason });

/** Apple confirmed the account's address: a newsletter asked for when signing up, waiting on that, starts. */
async function newsletterNow(userId: string) {
  await accountEmailConfirmed(userId).catch((err) => console.error(`[apple] Couldn't start the newsletter for account ${userId}.`, err));
}

/** Signs in with Apple: the connected account, or the account with that email address, or else someone new. */
export async function signInWithApple(s: Start): Promise<AppleOutcome> {
  const { profile } = s;
  let userId = await appleUserOf(profile.sub);
  // The first proof of an address nobody had confirmed (below).
  let fresh = false;
  if (!userId) {
    if (!profile.email) return problem("no-email");
    const existing = await one<{ id: string; email_verified_at: string | null; password_hash: string }>(
      "SELECT id, email_verified_at, password_hash FROM users WHERE email = ? AND password_hash != 'deleted'",
      profile.email,
    );
    if (!existing) return signUp(s, profile.email);
    if (await appleLinkOf(existing.id)) return problem("other-apple");
    // An address Apple doesn't run may have changed hands since that Apple Account was set up: its owner logs in the
    // way they always have (lib/google.ts, signIn, does the same).
    if (!profile.authoritative) {
      const google = existing.password_hash === NO_PASSWORD && !!(await one("SELECT 1 FROM sign_in_links WHERE provider = 'google' AND user_id = ?", existing.id));
      return problem(google ? "use-google" : "log-in-first");
    }
    fresh = !existing.email_verified_at;
    // An account nobody had confirmed takes the name Apple gives. Without one (Apple gives it the first time only), it's
    // left as it is, as with Google.
    const names = fullName.safeParse({ firstName: s.firstName, lastName: s.lastName });
    if (fresh && !names.success) return problem("log-in-first");
    await tx(async () => {
      if (fresh && names.success) {
        // Nobody had proved this address was theirs, so the account could have been made by someone else, waiting for
        // its owner. Apple has now proved it, so whatever password it had stops working, every device is logged out,
        // and email links not yet used stop working.
        await run("UPDATE users SET password_hash = ? WHERE id = ?", NO_PASSWORD, existing.id);
        await run("DELETE FROM sessions WHERE user_id = ?", existing.id);
        await run("DELETE FROM email_tokens WHERE user_id = ? AND used_at IS NULL", existing.id);
        await setNames(existing.id, names.data.firstName, names.data.lastName);
      }
      await run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?", nowIso(), existing.id);
      await run(
        "INSERT INTO sign_in_links (provider, subject, user_id, email, refresh_token, refresh_client) VALUES ('apple', ?, ?, ?, ?, ?)",
        profile.sub, existing.id, profile.email, s.refreshToken, s.refreshToken ? s.refreshClient : null,
      );
    });
    // Whoever made it may have mistyped their own address: its owner doesn't get their face photo, or a newsletter they
    // signed up for with it (lib/account.ts).
    if (fresh) await startFresh(existing.id, profile.email);
    else await newsletterNow(existing.id);
    userId = existing.id;
  }
  const user = await one<{ id: string; email: string; email_verified_at: string | null }>(
    "SELECT id, email, email_verified_at FROM users WHERE id = ? AND password_hash != 'deleted'",
    userId,
  );
  if (!user) return problem("failed");
  // The sample accounts' password is public, so on a live site they stay out, however someone tries (lib/site-url.ts).
  if (isSampleEmail(user.email) && sampleAccountsLocked()) return problem("sample");
  // What Apple says now: the address (they may have changed it, or turned Hide My Email on or off), and a newer token,
  // with the client it came from.
  await run("UPDATE sign_in_links SET email = COALESCE(?, email), last_used_at = ? WHERE provider = 'apple' AND subject = ?", profile.email, nowIso(), profile.sub);
  if (s.refreshToken) {
    await run("UPDATE sign_in_links SET refresh_token = ?, refresh_client = ? WHERE provider = 'apple' AND subject = ?", s.refreshToken, s.refreshClient, profile.sub);
  }
  // Apple has confirmed this address: when it's the account's own, it's confirmed here too.
  if (!user.email_verified_at && profile.email && user.email.toLowerCase() === profile.email) {
    await run("UPDATE users SET email_verified_at = ? WHERE id = ?", nowIso(), user.id);
    await newsletterNow(user.id);
  }
  await clearAttempts(`login:${user.email.toLowerCase()}`);
  return { kind: "in", userId: user.id, notice: fresh ? "fresh-apple" : null };
}

/**
 * Someone new: an account made there and then, from what Apple says (the address Apple confirmed, so it's confirmed here
 * too) and the name Apple gave, with no password until they choose one. Continuing with Apple agreed to the Terms of
 * Service: the note under the button says so. Without a full name, they add it on the app's "Almost there" screen.
 */
async function signUp(s: Start, email: string): Promise<AppleOutcome> {
  if (isSampleEmail(email) && sampleAccountsLocked()) return problem("sample");
  const names = fullName.safeParse({ firstName: s.firstName, lastName: s.lastName });
  if (!names.success) return startSignup(s, email);
  let id: string;
  try {
    ({ id } = await insertAccount({
      email,
      passwordHash: NO_PASSWORD,
      firstName: names.data.firstName,
      lastName: names.data.lastName,
      sides: s.teach ? ["learner", "artist"] : ["learner"],
      timezone: s.timezone,
      apple: { sub: s.profile.sub, email, refreshToken: s.refreshToken, refreshClient: s.refreshClient },
    }));
  } catch (err) {
    // Made the same moment by another try with this Apple Account: that's the one to open.
    const made = await appleUserOf(s.profile.sub);
    if (!made) {
      console.error("[apple] Couldn't make an account for someone new.", err);
      return problem("failed");
    }
    id = made;
  }
  return { kind: "in", userId: id, notice: "new" };
}

/**
 * Someone new without a full name from Apple: kept while they add it, in the app or on the website's /signup/apple
 * (lib/google.ts, finishPendingSignup).
 */
async function startSignup(s: Start, email: string): Promise<AppleOutcome> {
  const signup = token();
  const keep = s.web ?? { next: null, sides: s.teach ? "artist" : null, shades: null };
  await run("DELETE FROM oauth_signups WHERE expires_at < ?", nowIso());
  await run(
    `INSERT INTO oauth_signups (token_hash, provider, subject, email, first_name, last_name, next, sides, shades, app_challenge, refresh_token, refresh_client, expires_at)
     VALUES (?, 'apple', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    sha256Hex(signup), s.profile.sub, email, s.firstName, s.lastName, keep.next, keep.sides, keep.shades, s.challenge,
    s.refreshToken, s.refreshToken ? s.refreshClient : null, inMinutes(SIGNUP_MINUTES),
  );
  return { kind: "finish", signup, email, firstName: s.firstName, lastName: s.lastName };
}
