import "server-only";
import { headers } from "next/headers";
import { run } from "./db";
import { APP_BEARER, firstSide, getCurrentUser, hasSide, userForSession, type User } from "./auth";
import type { Side } from "./sides";
import { endAppWeb } from "./app-web";

// The iPhone app signs in through api/app/session and gets the same kind of key the site keeps in its cookie (a row in
// `sessions`, lib/auth.ts createSession). The app keeps it in the phone's keychain and sends it as
// "Authorization: Bearer <key>" with each request to api/app/* and to private photos (api/media). A browser never sends
// that header by itself, so other sites can't make a signed-in browser use these routes.

/** The app's key from this request, or null. Reading headers makes the route answer per request. */
export async function appSessionKey(): Promise<string | null> {
  return APP_BEARER.exec(((await headers()).get("authorization") ?? "").trim())?.[1] ?? null;
}

/**
 * The portal the app says it's in (?side=learner or artist), if they're on that side; else the one they'd start in
 * (lib/auth.ts firstSide). The app keeps which portal someone on both sides is using, as the site's cookie does.
 */
export function appPortal(user: Pick<User, "role" | "learns" | "teaches">, asked: string | null): Side {
  return (asked === "learner" || asked === "artist") && hasSide(user, asked) ? asked : firstSide(user);
}

/** Whoever the app's key belongs to, while it lasts, or null. */
export async function appUser(): Promise<User | null> {
  const key = await appSessionKey();
  return key ? userForSession(key) : null;
}

/** The person asking: signed in on the site (cookie) or in the app (key); getCurrentUser reads both. */
export async function requestUser(): Promise<User | null> {
  return getCurrentUser();
}

/** Signs the app out: its key stops working at once, and so do site pages it opened logged in (lib/app-web.ts). */
export async function endAppSession() {
  const key = await appSessionKey();
  if (!key) return;
  await run("DELETE FROM sessions WHERE id = ?", key);
  await endAppWeb(key);
}

/** What every api/app answer carries: never kept by a cache, as it is about one signed-in person. */
export const APP_HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } as const;

/** A JSON answer for the app. */
export const appJson = (body: unknown, status = 200) => Response.json(body, { status, headers: APP_HEADERS });

/** A JSON object the app sent, or the answer to give when it can't be read: too large (413), or not one (400). */
export async function appBody(req: Request, max = 8192): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  const text = await req.text();
  if (text.length > max) return { ok: false, response: appJson({ error: "That request was too large." }, 413) };
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body)) return { ok: true, body: body as Record<string, unknown> };
  } catch {
    // Not JSON: answered below.
  }
  return { ok: false, response: appJson({ error: "That request couldn’t be read. Try again." }, 400) };
}
