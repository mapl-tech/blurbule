import { redirect } from "next/navigation";
import { getCurrentUser, homeFor } from "@/lib/auth";
import { beginGoogleTrip, googleConfigured, googleLinkOf, problemPath, sitePathOrNull, type FromPage, type Intent } from "@/lib/google";
import { parseShades, shadesQuery } from "@/lib/face";
import { siteOrigin } from "@/lib/site";

/**
 * "Continue with Google": starts a trip to Google and back (lib/google.ts). ?intent=link connects Google to the account
 * someone is logged in to, and ?intent=confirm checks it's them before a change that would otherwise ask for a password.
 * Otherwise it signs them in, or signs up someone new, keeping where they were going (?next), the side they came to sign
 * up for (?side) and any shades from the skin tone finder (?depth). ?tz is the device's time zone, which the button adds,
 * so a new account starts in it.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const intent: Intent = params.get("intent") === "link" ? "link" : params.get("intent") === "confirm" ? "confirm" : "signin";
  const from: FromPage = intent !== "signin" ? "account" : params.get("from") === "signup" ? "signup" : "login";
  const next = sitePathOrNull(params.get("next"));
  if (!googleConfigured()) redirect(problemPath({ from_page: from, next }, "off"));

  const user = await getCurrentUser();
  let userId: string | null = null;
  let loginHint: string | undefined;
  let then = next;
  if (intent === "signin") {
    // Already logged in: on to where they were going.
    if (user) redirect(next ?? (await homeFor(user)));
  } else {
    if (!user) redirect(`/login?next=${encodeURIComponent("/account")}`);
    userId = user.id;
    const linked = await googleLinkOf(user.id);
    if (intent === "confirm") {
      if (!linked) redirect("/account#sign-in");
      loginHint = linked.email;
      then = `/account?google=confirmed#${params.get("section") === "delete" ? "delete" : "email"}`;
    } else {
      loginHint = user.email;
    }
  }

  const side = params.get("side");
  const shades = parseShades(params.getAll("depth"));
  const to = await beginGoogleTrip({
    intent,
    user_id: userId,
    redirect_uri: `${await siteOrigin()}/api/auth/google/callback`,
    from_page: from,
    next: then,
    sides: side === "artist" || side === "learner" ? side : null,
    shades: shades ? shadesQuery(shades) : null,
    timezone: intent === "signin" ? params.get("tz") : null,
    loginHint,
  });
  redirect(to);
}
