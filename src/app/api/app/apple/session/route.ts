import { createSession } from "@/lib/auth";
import { markHeardAsk } from "@/lib/heard-about-save";
import { appBody, appJson } from "@/lib/app-auth";
import { FRESH_APPLE } from "@/lib/flash-text";
import { appChallengeOk } from "@/lib/google";
import { appleClientId, appleProblemText, appleRefreshToken, cleanAppleName, signInWithApple, spendAppleAnswer, verifyAppleToken, type AppleProblem } from "@/lib/apple";

/** A problem, in the site's words, for the app to show where Continue with Apple is. */
const refuse = (reason: AppleProblem, status: number) => appJson({ error: appleProblemText(reason), reason }, status);

/**
 * Continue with Apple in the iPhone app (lib/apple.ts). The app sends Apple's identity token, the nonce it started
 * with, Apple's one-time authorization code, the name Apple gave it (the first time only), whether Teach makeup was
 * ticked, the phone's time zone, and its challenge (the SHA-256 of a secret only it holds) for a sign-up that waits for
 * a name. The answer: a sign-in key, as logging in gives (api/app/session); or, for someone new whose full name Apple
 * didn't give, a sign-up to finish on the app's "Almost there" screen (api/app/apple/signup); or what went wrong.
 */
export async function POST(req: Request) {
  const read = await appBody(req, 16384);
  if (!read.ok) return read.response;
  const b = read.body;
  if (!appChallengeOk(b.challenge)) return refuse("failed", 400);
  const checked = await verifyAppleToken(b.identityToken, b.nonce);
  if (!checked.ok) return refuse(checked.reason, 401);
  // Each answer from Apple signs in once: one sent again (copied, or sent twice) is turned away.
  if (!(await spendAppleAnswer(checked.profile))) return refuse("expired", 401);
  const outcome = await signInWithApple({
    profile: checked.profile,
    firstName: cleanAppleName(b.firstName),
    lastName: cleanAppleName(b.lastName),
    teach: b.teach === true,
    timezone: typeof b.timezone === "string" ? b.timezone : null,
    challenge: b.challenge,
    refreshToken: await appleRefreshToken(b.authorizationCode, checked.profile.sub),
    refreshClient: appleClientId(),
  });
  if (outcome.kind === "problem") {
    // Our own trouble (the account couldn't be made) is the site's, not Apple's: the app says Blurbule didn't answer.
    if (outcome.reason === "failed") return appJson({ error: "Blurbule didn’t answer just now. Try again in a moment." }, 503);
    return refuse(outcome.reason, outcome.reason === "sample" ? 403 : 409);
  }
  if (outcome.kind === "finish") {
    return appJson({ finish: { signup: outcome.signup, email: outcome.email, firstName: outcome.firstName, lastName: outcome.lastName } });
  }
  // Someone new who skipped the "Almost there" screen (Apple gave their name) is asked "How did you hear about us?" once,
  // by the app's one-time card (api/app/heard), as the site asks after its own sign-up with Apple.
  if (outcome.notice === "new") await markHeardAsk(outcome.userId);
  const { token, expires } = await createSession(outcome.userId);
  return appJson({
    token,
    expiresAt: expires.toISOString(),
    ...(outcome.notice === "fresh-apple" ? { notice: FRESH_APPLE } : {}),
    ...(outcome.notice === "new" ? { isNew: true } : {}),
  });
}
