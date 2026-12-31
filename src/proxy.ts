import { NextResponse, type NextRequest } from "next/server";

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
 */
const OPEN = new Set(["/api/stripe/webhook", "/api/wise/webhook", "/api/apple/notifications", "/api/cron", "/api/video-jobs", "/api/newsletter/unsubscribe", "/newsletter/unsubscribe", "/newsletter/confirm", "/api/reminders/off", "/reminders/off"]);
const OPEN_FOLDER = "/_next/static/";

export async function proxy(request: NextRequest) {
  const lock = lockSetting();
  if (!lock) return NextResponse.next();
  const { pathname } = request.nextUrl;
  if (OPEN.has(pathname) || pathname.startsWith(OPEN_FOLDER)) return NextResponse.next();
  const given = request.headers.get("authorization") ?? "";
  if (/^basic /i.test(given) && (await sameText(decode(given.slice(6)), lock))) return NextResponse.next();
  return new NextResponse("Blurbule isn’t open yet.\n", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Blurbule", charset="UTF-8"',
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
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
