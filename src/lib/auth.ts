import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { after } from "next/server";
import { cache } from "react";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { all, one, run } from "./db";
import { housekeeping } from "./housekeeping";
import { SIDE_COOKIE, SIDE_HOME, type Side } from "./sides";

/** The side someone signed up on (learner or expert, the artist), or admin. A side added later doesn't change it. */
export type Role = "learner" | "expert" | "admin";
export type User = {
  id: string;
  email: string;
  name: string; // full name: only this person and admins see it
  first_name: string;
  last_name: string;
  display_name: string; // the first name: all other people see (lib/names.ts)
  role: Role;
  /** Which sides they're on: one account can learn and teach, with a portal for each. */
  learns: boolean;
  teaches: boolean;
  timezone: string;
  /** When they last confirmed their time zone themselves; null if it's still the one their browser gave at sign-up. */
  timezone_set_at: string | null;
  created_at: string;
  /** When they confirmed their email by following the link sent to it; null until then. */
  email_verified_at: string | null;
};

const COOKIE = "mmu_session";
const SESSION_DAYS = 30;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

/**
 * What password_hash holds for someone with no password: they signed up with Google, or Google proved the address of an
 * account nobody had confirmed (lib/google.ts). verifyPassword never accepts it, and the forgot-password link sets one.
 */
export const NO_PASSWORD = "none";

/** Whether a stored password_hash is a real password (not NO_PASSWORD, or 'deleted' for a deleted account). */
export const isPasswordHash = (stored: string | null | undefined) => !!stored?.startsWith("scrypt:");

/** Whether someone can log in with a password, as well as or instead of Google. */
export async function hasPassword(userId: string) {
  return isPasswordHash((await one<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", userId))?.password_hash);
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split(":");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return timingSafeEqual(expected, actual);
}

/**
 * A new sign-in for someone: a random key, kept in `sessions` for SESSION_DAYS. The site hands it to the browser as a
 * cookie (startSession); the iPhone app keeps it in the phone's keychain and sends it with each request (lib/app-auth.ts).
 */
export async function createSession(userId: string, from?: { openedFrom: string; expires: Date }) {
  const token = randomBytes(32).toString("base64url");
  const expires = from?.expires ?? new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await run(
    "INSERT INTO sessions (id, user_id, expires_at, opened_from) VALUES (?, ?, ?, ?)",
    token, userId, expires.toISOString(), from?.openedFrom ?? null,
  );
  return { token, expires };
}

/**
 * Signs this browser in. `from` is a page the iPhone app opened (lib/app-web.ts): the sign-in remembers the app's
 * (openedFrom, the SHA-256 of its key) and ends when it does. A sign-in this browser had before ends now.
 */
export async function startSession(userId: string, from?: { openedFrom: string; expires: Date }) {
  const jar = await cookies();
  const before = jar.get(COOKIE)?.value;
  if (from && before) await run("DELETE FROM sessions WHERE id = ?", before);
  const { token, expires } = await createSession(userId, from);
  jar.set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires,
  });
}

/**
 * The sign-in cookie as this render's first look at the cookies found it (getCurrentUser), for openedByApp, as the
 * portal cookie is kept (sideCookieOf). A render can carry on after its request has ended (a page the browser has left,
 * or Next's dev check), and once the sign-in check has arranged its housekeeping (after()), Next refuses cookies to the
 * rest of that render: "used `cookies()` inside `after()`", every one from openedByApp (the preview's log, 2026-12-28).
 * One per render (React's cache); outside a render (actions, route handlers) each call gets a new one, so the cookie is
 * read afresh there.
 */
const signInCookie = cache((): { read: boolean; token: string | undefined; inApp: boolean } => ({ read: false, token: undefined, inApp: false }));

/**
 * The mark a browser inside the iPhone app keeps (the user, 2026-12-30: "yes" to the money proposal's fix 4): set by
 * /app-open, which every page the app opens goes through, signed in or not (a slow sign-in, or the login screen's
 * Privacy and Terms links). It lasts as long as that browser does, so logging in on such a page, or out and in again,
 * still finds it in the app. Only ever hides card checkout: anyone who sets it themselves just can't pay by card here.
 */
export const IN_APP_COOKIE = "bb_in_app";

/**
 * Whether this page is shown inside the iPhone app: the browser has the app's mark (IN_APP_COOKIE), or the app signed it
 * in (a page the app opened, lib/app-web.ts). Digital things aren't sold with a card there (Apple's rule 3.1.1; the user,
 * 2026-12-25): the app sells them through Apple, and these pages say so instead (IN_APP_BUY).
 */
export const openedByApp = cache(async (): Promise<boolean> => {
  const seen = signInCookie();
  let token = seen.token;
  let inApp = seen.inApp;
  if (!seen.read) {
    const jar = await cookies();
    token = jar.get(COOKIE)?.value;
    inApp = jar.get(IN_APP_COOKIE)?.value === "1";
  }
  if (inApp) return true;
  if (!token) return false;
  return !!(await one<{ x: number }>("SELECT 1 AS x FROM sessions WHERE id = ? AND opened_from IS NOT NULL", token));
});

/** Where a page opened from the app would sell a tutorial, look spots or our team's check (openedByApp). */
export const IN_APP_BUY = "Buy this in the Blurbule app.";

/** A one-way name for this device's sign-in, for remembering something about it alone, such as a recent check with Google. */
export async function currentSessionKey() {
  const token = (await cookies()).get(COOKIE)?.value;
  return token ? createHash("sha256").update(token).digest("hex").slice(0, 32) : null;
}

/**
 * Logs the account out on every other device, keeping this one signed in. A page the iPhone app opened (lib/app-web.ts)
 * is that app's own sign-in, shown in its Safari sheet: "here" is the app too, so the app it came from stays signed in
 * (its key's SHA-256 is the page's opened_from), with that app's other open pages. Until 2026-12-30 a password changed
 * from the app's Account settings logged the app out while the page said "You're still logged in here".
 */
export async function endOtherSessions(userId: string) {
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  const from = token ? ((await one<{ opened_from: string | null }>("SELECT opened_from FROM sessions WHERE id = ? AND user_id = ?", token, userId))?.opened_from ?? null) : null;
  if (!from) {
    await run("DELETE FROM sessions WHERE user_id = ? AND id != ?", userId, token);
    return;
  }
  for (const s of await all<{ id: string; opened_from: string | null }>("SELECT id, opened_from FROM sessions WHERE user_id = ?", userId)) {
    if (s.id === token || s.opened_from === from || createHash("sha256").update(s.id).digest("hex") === from) continue;
    await run("DELETE FROM sessions WHERE id = ?", s.id);
  }
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await run("DELETE FROM sessions WHERE id = ?", token);
  jar.delete(COOKIE);
}

/**
 * The portal cookie (mmu_side) as getCurrentUser found it, for currentSide. It's read with the sign-in cookie, before
 * `io()`: a render can carry on after its request has ended (Next's dev check of the static shell), and cookies can't
 * be read then.
 */
const sideCookieOf = new WeakMap<object, string | undefined>();

/** The signed-in user, or null. Reading cookies makes the calling route render per request. */
/**
 * The iPhone app's sign-in key: sent as "Authorization: Bearer <key>" (lib/app-auth.ts), the same kind of key the site
 * keeps in its cookie (createSession: 32 random bytes, base64url). Anything else is not a key, and isn't looked up.
 */
export const APP_BEARER = /^Bearer ([A-Za-z0-9_-]{43})$/;

/**
 * One look per page (the user, 2026-12-31: "Things are really slow"): the header, the portal frame, the cookie note and the
 * page itself all ask, and each used to send its own query (5 a page), queued behind one another for the 5 connections
 * the live site has. React's cache shares the first answer with the rest of that page's render; actions and route
 * handlers aren't part of a render, so every call there looks afresh (Next's authentication guide, "verifySession").
 */
export const getCurrentUser = cache(async (): Promise<User | null> => {
  const jar = await cookies();
  // The site's cookie, else the app's key: so every page's and action's own checks work for the app too. A browser
  // never sends that header by itself, so another site can't make a signed-in browser use it.
  const token = jar.get(COOKIE)?.value ?? APP_BEARER.exec(((await headers()).get("authorization") ?? "").trim())?.[1];
  const lastSide = jar.get(SIDE_COOKIE)?.value;
  const seen = signInCookie();
  seen.read = true;
  seen.token = jar.get(COOKIE)?.value;
  seen.inApp = jar.get(IN_APP_COOKIE)?.value === "1";
  // Everything after this point (database reads, the current time) is per-request.
  await io();
  if (!token) return null;
  const user = await userForSession(token);
  if (user) sideCookieOf.set(user, lastSide);
  return user;
});

/**
 * Whose sign-in key this is, while it lasts, or null: the cookie's on the site, the keychain's in the iPhone app. The
 * caller has already made its route render per request (cookies, headers or io()).
 */
export async function userForSession(token: string): Promise<User | null> {
  const now = new Date().toISOString();
  const row = await one<Omit<User, "learns" | "teaches"> & { learns: number; teaches: number; last_seen_at: string | null }>(
    `SELECT u.id, u.email, u.name, u.first_name, u.last_name, u.display_name, u.role, u.timezone, u.timezone_set_at, u.created_at, u.email_verified_at, u.last_seen_at,
            u.learner_since IS NOT NULL AS learns, u.artist_since IS NOT NULL AS teaches
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.expires_at > ?`,
    token,
    now,
  );
  if (!row) return null;
  // The day they were last here, recorded once a day: face data is deleted after FACE_DATA_YEARS (lib/legal.ts) without a visit.
  if (row.last_seen_at?.slice(0, 10) !== now.slice(0, 10)) await run("UPDATE users SET last_seen_at = ? WHERE id = ?", now, row.id);
  after(housekeeping);
  const { last_seen_at: _seen, learns, teaches, ...rest } = row;
  return { ...rest, learns: !!learns, teaches: !!teaches };
}

/** Whether someone is on a side of Blurbule. */
export const hasSide = (user: Pick<User, "learns" | "teaches">, side: Side) => (side === "artist" ? user.teaches : user.learns);

/**
 * Which side's face profile /profile shows, and the skin tone finder checks for: the learner's, unless they only teach.
 * Someone on both has one photo and one set of answers for both (lib/queries.ts), and changes save to both.
 */
export const profileSide = (user: Pick<User, "learns" | "teaches">): Side => (user.learns || !user.teaches ? "learner" : "artist");

/**
 * A page for one side (learner or expert) or both. Someone signed out logs in first; someone on the other side only is
 * offered this one (/learn, /teach), since one account can do both.
 */
export async function requireUser(roles?: Role[], next?: string): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  const allowed = (r: Role) => (r === "learner" ? user.learns : r === "expert" ? user.teaches : user.role === "admin");
  if (roles && !roles.some(allowed) && user.role !== "admin") {
    redirect(roles.includes("expert") ? "/teach" : roles.includes("learner") ? "/learn" : "/");
  }
  return user;
}

/**
 * The portal someone is in: the one a page belongs to (`side`), or on pages both portals share (sessions,
 * notifications, account) the one they used last, else the side they signed up on. Only a side they're on counts.
 */
export async function currentSide(user: Pick<User, "role" | "learns" | "teaches">, side?: Side | null): Promise<Side> {
  if (side && hasSide(user, side)) return side;
  const last = sideCookieOf.has(user) ? sideCookieOf.get(user) : (await cookies()).get(SIDE_COOKIE)?.value;
  if ((last === "learner" || last === "artist") && hasSide(user, last)) return last;
  return firstSide(user);
}

/** The portal someone starts in before choosing one: the side they signed up on, if they're still on it. */
export function firstSide(user: Pick<User, "role" | "learns" | "teaches">): Side {
  const first: Side = user.role === "expert" ? "artist" : "learner";
  return hasSide(user, first) ? first : first === "artist" ? "learner" : "artist";
}

/** Where someone lands when they log in or open the app: the admin page for staff, else the portal they're in. */
export async function homeFor(user: Pick<User, "role" | "learns" | "teaches">): Promise<string> {
  return user.role === "admin" ? "/admin" : SIDE_HOME[await currentSide(user)];
}
