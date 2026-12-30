import { redirect } from "next/navigation";
import { getCurrentUser, homeFor } from "@/lib/auth";
import { appleLinkOf, appleWebConfigured } from "@/lib/apple";
import { APPLE_CALLBACK_PATH, appleProblemPath, beginAppleTrip } from "@/lib/apple-web";
import type { FromPage, Intent } from "@/lib/google";
import { sitePathOrNull } from "@/lib/paths";
import { parseShades, shadesQuery } from "@/lib/face";
import { siteOrigin } from "@/lib/site";

/**
 * "Continue with Apple": starts a trip to Apple and back (lib/apple-web.ts). ?intent=link connects Apple to the account
 * someone is logged in to, and ?intent=confirm checks it's them before a change that would otherwise ask for a password.
 * Otherwise it signs them in, or signs up someone new, keeping where they were going (?next), the side they came to sign
 * up for (?side) and any shades from the skin tone finder (?depth). ?tz is the device's time zone, which the button adds,
 * so a new account starts in it. The same as Continue with Google (api/auth/google).
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const intent: Intent = params.get("intent") === "link" ? "link" : params.get("intent") === "confirm" ? "confirm" : "signin";
  const from: FromPage = intent !== "signin" ? "account" : params.get("from") === "signup" ? "signup" : "login";
  const next = sitePathOrNull(params.get("next"));
  if (!appleWebConfigured()) redirect(appleProblemPath({ from_page: from, next }, "off"));

  const user = await getCurrentUser();
  let userId: string | null = null;
  let then = next;
  if (intent === "signin") {
    // Already logged in: on to where they were going.
    if (user) redirect(next ?? (await homeFor(user)));
  } else {
    if (!user) redirect(`/login?next=${encodeURIComponent("/account")}`);
    userId = user.id;
    if (intent === "confirm") {
      if (!(await appleLinkOf(user.id))) redirect("/account#sign-in");
      then = `/account?apple=confirmed#${params.get("section") === "delete" ? "delete" : "email"}`;
    }
  }

  const side = params.get("side");
  const shades = parseShades(params.getAll("depth"));
  const to = await beginAppleTrip({
    intent,
    user_id: userId,
    redirect_uri: `${await siteOrigin()}${APPLE_CALLBACK_PATH}`,
    from_page: from,
    next: then,
    sides: side === "artist" || side === "learner" ? side : null,
    shades: shades ? shadesQuery(shades) : null,
    timezone: intent === "signin" ? params.get("tz") : null,
  });
  redirect(to);
}
