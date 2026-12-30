import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { appChallengeOk, appProblem, beginGoogleTrip, googleConfigured } from "@/lib/google";
import { siteOrigin } from "@/lib/site";

/**
 * Continue with Google in the iPhone app (lib/google.ts, "The iPhone app"). The app opens this address in iOS's sign-in
 * sheet with its challenge in the X-Blurbule-App header, which a link on a web page can't add, so a trip for the app
 * only ever starts in the app. From here it's the site's own trip to Google and back (api/auth/google/callback), in the
 * sheet, cookie and all. ?side=artist: they ticked Teach makeup on the app's sign-up screen. ?tz: the phone's time zone,
 * for a new account.
 */
export async function GET(request: Request) {
  const challenge = (await headers()).get("x-blurbule-app") ?? "";
  if (!appChallengeOk(challenge)) {
    return new Response("Open the Blurbule app to continue with Google.", {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  if (!googleConfigured()) redirect(appProblem("off"));
  const params = new URL(request.url).searchParams;
  const to = await beginGoogleTrip({
    intent: "signin",
    user_id: null,
    redirect_uri: `${await siteOrigin()}/api/auth/google/callback`,
    from_page: params.get("from") === "signup" ? "signup" : "login",
    next: null,
    sides: params.get("side") === "artist" ? "artist" : null,
    shades: null,
    timezone: params.get("tz"),
    app_challenge: challenge,
  });
  redirect(to);
}
