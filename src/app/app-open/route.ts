import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { IN_APP_COOKIE, startSession } from "@/lib/auth";
import { sitePath, takeWebLink } from "@/lib/app-web";
import { SIDE_COOKIE } from "@/lib/sides";

// Where a page the iPhone app opens starts (lib/app-web.ts): the one-time code in the address is used up, this browser
// is signed in as the app is, and it goes on to the page. A code that's used, too old or not one goes to the login
// page instead. The code never reaches another site: it's used up here at once, the page it goes on to has its own
// address, and the site's Referrer-Policy (next.config.ts) never sends a page's address to another site anyway.
// Every page the app opens comes through here, with a code or, when it has none (a slow sign-in, or the login screen's
// Privacy and Terms links), with only the page to go on to (?next=/privacy): either way this browser is marked as the
// app's (auth.IN_APP_COOKIE; the user, 2026-12-30, the money proposal's fix 4), so card checkout stays hidden in it,
// however it's logged in to later.

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } as const;

export async function GET(req: NextRequest) {
  const jar = await cookies();
  // For as long as this browser lasts: the app's own (Safari inside an app keeps its cookies apart from Safari's).
  jar.set(IN_APP_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
  const code = req.nextUrl.searchParams.get("code");
  // No code: on to the page asked for, if it's one of the site's; otherwise the login page, as a code that's no good.
  if (!code) {
    const next = sitePath(req.nextUrl.searchParams.get("next"));
    return new Response(null, { status: 303, headers: { ...HEADERS, Location: next ?? "/login" } });
  }
  const use = await takeWebLink(code);
  if (!use) return new Response(null, { status: 303, headers: { ...HEADERS, Location: "/login" } });
  await startSession(use.userId, { openedFrom: use.openedFrom, expires: use.expires });
  if (use.side) {
    jar.set(SIDE_COOKIE, use.side, { path: "/", maxAge: 31_536_000, sameSite: "lax" });
  }
  return new Response(null, { status: 303, headers: { ...HEADERS, Location: use.path } });
}
