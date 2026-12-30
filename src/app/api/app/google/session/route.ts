import { createSession } from "@/lib/auth";
import { one } from "@/lib/db";
import { appBody, appJson } from "@/lib/app-auth";
import { FRESH_GOOGLE } from "@/lib/flash-text";
import { googleProblemText, takeAppSignIn } from "@/lib/google";
import { isSampleEmail, sampleAccountsLocked } from "@/lib/site-url";

/**
 * The end of Continue with Google in the iPhone app (lib/google.ts, "The iPhone app"): the one-time code its sign-in
 * sheet came back with, and the secret it started with, swapped for a sign-in key like the one logging in gives
 * (api/app/session). The app is told why the face photo is gone (as the site's page says), or that the account is new.
 */
export async function POST(req: Request) {
  const read = await appBody(req, 1024);
  if (!read.ok) return read.response;
  // Too late, used already, or not this app's: starting again is the way on.
  const again = googleProblemText("expired", {}, "app");
  const taken = await takeAppSignIn(read.body.code, read.body.verifier);
  if (!taken) return appJson({ error: again }, 401);
  const user = await one<{ id: string; email: string; password_hash: string }>("SELECT id, email, password_hash FROM users WHERE id = ?", taken.userId);
  if (!user || user.password_hash === "deleted") return appJson({ error: again }, 401);
  if (isSampleEmail(user.email) && sampleAccountsLocked()) return appJson({ error: googleProblemText("sample") }, 403);
  const { token, expires } = await createSession(user.id);
  return appJson({
    token,
    expiresAt: expires.toISOString(),
    ...(taken.notice === "fresh-google" ? { notice: FRESH_GOOGLE } : {}),
    ...(taken.notice === "new" ? { isNew: true } : {}),
  });
}
