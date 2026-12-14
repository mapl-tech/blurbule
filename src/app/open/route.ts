import { getCurrentUser, homeFor } from "@/lib/auth";

/**
 * Where the installed app starts (the manifest's start_url): a learner's matches, an artist's studio (someone on both
 * sides gets the portal they used last), the admin page, or the home page for someone not logged in. The address is
 * relative, so it works on any host and port.
 */
export async function GET() {
  const user = await getCurrentUser();
  const home = user ? await homeFor(user) : "/";
  const to = home === "/portal" ? "/matches" : home;
  return new Response(null, { status: 307, headers: { Location: to, "Cache-Control": "no-store" } });
}
