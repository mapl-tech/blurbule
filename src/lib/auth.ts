import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { after } from "next/server";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { one, run } from "./db";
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

export async function startSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await run("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)", token, userId, expires.toISOString());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires,
  });
}

/** A one-way name for this device's sign-in, for remembering something about it alone, such as a recent check with Google. */
export async function currentSessionKey() {
  const token = (await cookies()).get(COOKIE)?.value;
  return token ? createHash("sha256").update(token).digest("hex").slice(0, 32) : null;
}

/** Logs the account out on every other device, keeping this one signed in. */
export async function endOtherSessions(userId: string) {
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  await run("DELETE FROM sessions WHERE user_id = ? AND id != ?", userId, token);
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
export async function getCurrentUser(): Promise<User | null> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  const lastSide = jar.get(SIDE_COOKIE)?.value;
  // Everything after this point (database reads, the current time) is per-request.
  await io();
  if (!token) return null;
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
  const user = { ...rest, learns: !!learns, teaches: !!teaches };
  sideCookieOf.set(user, lastSide);
  return user;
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
  const first: Side = user.role === "expert" ? "artist" : "learner";
  return hasSide(user, first) ? first : first === "artist" ? "learner" : "artist";
}

/** Where someone lands when they log in or open the app: the admin page for staff, else the portal they're in. */
export async function homeFor(user: Pick<User, "role" | "learns" | "teaches">): Promise<string> {
  return user.role === "admin" ? "/admin" : SIDE_HOME[await currentSide(user)];
}
