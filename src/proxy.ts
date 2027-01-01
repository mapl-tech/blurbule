import { NextResponse, type NextRequest } from "next/server";
import { siteLockPage } from "@/lib/site-lock-page";

/**
 * The site lock (the user, 2026-12-14): until Blurbule opens, every page and file asks for one shared username and
 * password, set on Netlify as SITE_LOCK="username:password". Without SITE_LOCK, the site is open to everyone.
 *
 * What other services call stays open, because each has a check of its own (OPEN): Stripe’s, Wise’s and Apple’s webhooks (each
 * signed by its sender), Netlify's timer (/api/cron, CRON_SECRET), the video worker (/api/video-jobs, VIDEO_WORKER_SECRET), and the
 * unsubscribe and confirmation links in newsletter emails, and the link that turns off the reminders to get started (a token per subscriber or account: following the confirmation link is
 * all it takes to confirm, the user 2026-12-15). So does the site's built code (/_next/static), which
 * holds nobody's data. The lock runs on every address and decides from the address as the site will read it
 * (request.nextUrl: "/api/cron/../learn" is "/learn"), so no spelling of an address slips past it.
 *
 * How the username and password are given (the user, 2026-12-31: "allow to input username and password on live site"):
 * a Blurbule page with the two boxes (lib/site-lock-page.ts), sent to /site-lock, which remembers the device for 30
 * days with a cookie (LOCK_COOKIE: a fingerprint of SITE_LOCK, so changing SITE_LOCK signs every device out). The
 * browser's own pop-up is gone; a script can still send the same username and password the old way (Authorization:
 * Basic), as the release checks do. The logo (/icon.svg) and favicon are open, for the page.
 */
const OPEN = new Set(["/api/stripe/webhook", "/api/wise/webhook", "/api/apple/notifications", "/api/cron", "/api/video-jobs", "/api/newsletter/unsubscribe", "/newsletter/unsubscribe", "/newsletter/confirm", "/api/reminders/off", "/reminders/off"]);
const OPEN_FOLDER = "/_next/static/";
const OPEN_PICTURES = new Set(["/icon.svg", "/favicon.ico"]);
const LOCK_COOKIE = "blurbule_preview";
const LOCK_PATH = "/site-lock";

export async function proxy(request: NextRequest) {
  const lock = lockSetting();
  if (!lock) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  if (OPEN.has(pathname) || pathname.startsWith(OPEN_FOLDER) || OPEN_PICTURES.has(pathname)) return NextResponse.next();
  const pass = await fingerprint(lock);
  const cookie = request.cookies.get(LOCK_COOKIE)?.value ?? "";
  const given = request.headers.get("authorization") ?? "";
  const inside = (cookie && (await sameText(cookie, pass))) || (/^basic /i.test(given) && (await sameText(decode(given.slice(6)), lock)));

  if (pathname === LOCK_PATH) {
    if (request.method === "POST") {
      const form = await request.formData().catch(() => null);
      const username = String(form?.get("username") ?? "").trim();
      const password = String(form?.get("password") ?? "");
      const next = safeNext(String(form?.get("next") ?? "/"));
      if (await sameText(`${username}:${password}`, lock)) {
        const done = NextResponse.redirect(new URL(next, request.url), 303);
        done.cookies.set(LOCK_COOKIE, pass, {
          httpOnly: true,
          secure: request.nextUrl.protocol === "https:",
          sameSite: "lax",
          path: "/",
          maxAge: 60 * 60 * 24 * 30,
        });
        done.headers.set("Cache-Control", "no-store");
        return done;
      }
      // A short wait after a wrong try, so guessing is slow.
      await new Promise((r) => setTimeout(r, 600));
      return lockedPage(siteLockPage({ next, username, wrong: true }));
    }
    if (inside) return NextResponse.redirect(new URL(safeNext(request.nextUrl.searchParams.get("next") ?? "/"), request.url), 303);
    return lockedPage(siteLockPage({ next: safeNext(request.nextUrl.searchParams.get("next") ?? "/") }));
  }
  if (inside) return NextResponse.next();

  // A page someone opens gets the lock page; anything else (data, files, other services) a plain answer.
  const wantsPage = request.method === "GET" && (request.headers.get("accept") ?? "").includes("text/html") && !pathname.startsWith("/api/");
  if (wantsPage) return lockedPage(siteLockPage({ next: pathname + search }));
  return new NextResponse("Blurbule isn’t open yet.\n", {
    status: 401,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}

/** The lock page, as a 401 so nothing caches or indexes it. */
function lockedPage(html: string) {
  return new NextResponse(html, {
    status: 401,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "X-Frame-Options": "DENY" },
  });
}

/** Where to go after the lock: an address on this site only ("/looks?x=1"), never another site's ("//evil.test"). */
function safeNext(next: string) {
  return /^\/(?![\/\\])[^\s]*$/.test(next) && !next.startsWith(LOCK_PATH) ? next : "/";
}

/** What the cookie holds: a fingerprint of SITE_LOCK, not SITE_LOCK itself. */
async function fingerprint(lock: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`blurbule-preview-v1:${lock}`)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** SITE_LOCK, from the environment, or from Netlify's own way of handing settings to code at its edge. */
function lockSetting() {
  const netlify = (globalThis as { Netlify?: { env?: { get(name: string): string | undefined } } }).Netlify;
  return (process.env.SITE_LOCK || netlify?.env?.get("SITE_LOCK") || "").trim();
}

/** The "username:password" a browser sends (base64 of its UTF-8 bytes), or "" if it isn't readable. */
function decode(encoded: string) {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(encoded.trim()), (c) => c.charCodeAt(0)));
  } catch {
    return "";
  }
}

/** Whether two texts are the same, compared so the time taken doesn't give away how much of them matched. */
async function sameText(a: string, b: string) {
  const [x, y] = await Promise.all(
    [a, b].map(async (text) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))),
  );
  let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= x[i] ^ y[i];
  return difference === 0;
}

// Every address: the lock itself lets through what's open (OPEN), so an odd spelling can't skip it.
export const config = {
  matcher: ["/:path*"],
};
