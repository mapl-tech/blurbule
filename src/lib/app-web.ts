import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { nowIso, one, run, tx } from "./db";
import { hasSide, type User } from "./auth";
import type { Side } from "./sides";

// Pages of the site that the iPhone app opens come up already logged in (the user, 2026-12-24: "one time code"). The
// app asks api/app/web-link for a one-time code for one page of the site. The browser it opens goes to
// /app-open?code=…, which uses the code up, signs that browser in and goes on to the page. A code works once, within
// CODE_MINUTES, only for the page it was made for. The browser's sign-in lasts as long as the app's, and logging out
// of the app ends it too (endAppSession, lib/app-auth.ts).

/** How long a code works: only long enough for the app to open its browser. */
export const CODE_MINUTES = 2;

export const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * A page of this site, as a path the app may open logged in: "/…", read the way a browser would, with its query and
 * part (#…) kept. Anything that would leave the site, or that's a sign-in step itself, isn't one.
 */
export function sitePath(asked: unknown): string | null {
  if (typeof asked !== "string" || !asked.startsWith("/") || asked.length > 1000 || /[\\\u0000-\u001f\u007f]/.test(asked)) return null;
  if (asked.startsWith("//")) return null;
  let url: URL;
  try {
    url = new URL(asked, "https://blurbule.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "https://blurbule.invalid") return null;
  if (/^\/(api|app-open)(\/|$)/.test(url.pathname)) return null;
  return url.pathname + url.search + url.hash;
}

/**
 * A new one-time code for `path` (already checked with sitePath), for the person the app's key `appKey` signs in.
 * `side` is the app's portal, kept for pages both portals share; it's only kept if they're on that side.
 */
export async function makeWebLink(user: User, appKey: string, path: string, side: string | null): Promise<string | null> {
  const app = await one<{ expires_at: string }>("SELECT expires_at FROM sessions WHERE id = ? AND user_id = ?", appKey, user.id);
  if (!app) return null;
  const portal = (side === "learner" || side === "artist") && hasSide(user, side) ? side : null;
  const code = randomBytes(32).toString("base64url");
  await run("DELETE FROM app_web_links WHERE expires_at < ?", nowIso());
  await run(
    "INSERT INTO app_web_links (code_hash, user_id, app_session, path, side, app_expires, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    sha256Hex(code), user.id, sha256Hex(appKey), path, portal, app.expires_at,
    new Date(Date.now() + CODE_MINUTES * 60_000).toISOString(),
  );
  return code;
}

export type WebLinkUse = { userId: string; path: string; side: Side | null; openedFrom: string; expires: Date };

/**
 * Uses a code up: whose it is and the page it's for, if it's still good. Any try uses it up, too late or not, so it
 * can never be used twice.
 */
export async function takeWebLink(code: string | null): Promise<WebLinkUse | null> {
  if (!code || code.length > 100 || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
  const hash = sha256Hex(code);
  const row = await tx(async () => {
    const r = await one<{ user_id: string; app_session: string; path: string; side: string | null; app_expires: string; expires_at: string }>(
      "SELECT user_id, app_session, path, side, app_expires, expires_at FROM app_web_links WHERE code_hash = ?",
      hash,
    );
    if (r) await run("DELETE FROM app_web_links WHERE code_hash = ?", hash);
    return r;
  });
  const now = nowIso();
  if (!row || row.expires_at <= now || row.app_expires <= now) return null;
  const path = sitePath(row.path);
  if (!path) return null;
  return {
    userId: row.user_id,
    path,
    side: row.side === "learner" || row.side === "artist" ? row.side : null,
    openedFrom: row.app_session,
    expires: new Date(row.app_expires),
  };
}

/** Logging out of the app: its codes not yet used, and the browser sign-ins opened from it, end with it. */
export async function endAppWeb(appKey: string) {
  const hash = sha256Hex(appKey);
  await run("DELETE FROM app_web_links WHERE app_session = ?", hash);
  await run("DELETE FROM sessions WHERE opened_from = ?", hash);
}
