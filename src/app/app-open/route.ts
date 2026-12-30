import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { startSession } from "@/lib/auth";
import { takeWebLink } from "@/lib/app-web";
import { SIDE_COOKIE } from "@/lib/sides";

// Where a page the iPhone app opens starts (lib/app-web.ts): the one-time code in the address is used up, this browser
// is signed in as the app is, and it goes on to the page. A code that's used, too old or not one goes to the login
// page instead. The code never reaches another site: it's used up here at once, the page it goes on to has its own
// address, and the site's Referrer-Policy (next.config.ts) never sends a page's address to another site anyway.

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } as const;

export async function GET(req: NextRequest) {
  const use = await takeWebLink(req.nextUrl.searchParams.get("code"));
  if (!use) return new Response(null, { status: 303, headers: { ...HEADERS, Location: "/login" } });
  await startSession(use.userId, { openedFrom: use.openedFrom, expires: use.expires });
  if (use.side) {
    (await cookies()).set(SIDE_COOKIE, use.side, { path: "/", maxAge: 31_536_000, sameSite: "lax" });
  }
  return new Response(null, { status: 303, headers: { ...HEADERS, Location: use.path } });
}
