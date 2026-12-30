import { redirect } from "next/navigation";
import { appleRefreshToken, spendAppleAnswer, verifyAppleWebToken } from "@/lib/apple";
import { APPLE_CALLBACK_PATH, appleProblemPath, appleUserName, finishAppleTrip, keepAppleAnswer, takeAppleAnswer, takeAppleTrip } from "@/lib/apple-web";

/** The most a form from Apple's sign-in page holds: its fields are a few thousand characters at most. */
const MAX_FORM = 16_384;

/** A request's body as text, read no further than `max` bytes: null when it's longer. */
async function bodyText(request: Request, max: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Where Apple's sign-in page posts its answer (lib/apple-web.ts): it's kept, sealed, for the browser's own visit to the
 * same address, which follows straight away (303, so the browser comes back with GET and without the form), because
 * the cookies that say whose trip it is, and who is logged in, only arrive with that visit.
 */
export async function POST(request: Request) {
  const text = await bodyText(request, MAX_FORM);
  await keepAppleAnswer(new URLSearchParams(text ?? ""));
  return new Response(null, { status: 303, headers: { Location: APPLE_CALLBACK_PATH, "Cache-Control": "no-store" } });
}

/**
 * The browser's own visit, with Apple's answer: the trip has to be this browser's and still current, and Apple's answer
 * signed by Apple, for this site and this trip; then they're signed in, connected or confirmed, or sent to finish
 * signing up (lib/apple-web.ts).
 */
export async function GET() {
  const answer = await takeAppleAnswer();
  const trip = answer ? await takeAppleTrip(answer.state) : null;
  if (!answer || !trip) redirect("/login?apple=expired");
  if (answer.error) redirect(appleProblemPath(trip, answer.error === "user_cancelled_authorize" ? "cancelled" : "failed"));
  const checked = await verifyAppleWebToken(answer.idToken, trip.nonce);
  if (!checked.ok) redirect(appleProblemPath(trip, checked.reason));
  // Each answer from Apple signs in once (lib/apple.ts): the trip is used up already, and so is Apple's answer.
  if (!(await spendAppleAnswer(checked.profile))) redirect(appleProblemPath(trip, "expired"));
  const { firstName, lastName } = appleUserName(answer.user);
  // Confirming it's them keeps nothing from Apple; signing in and connecting keep the refresh token, when there's a key.
  const refreshToken = trip.intent === "confirm" ? null : await appleRefreshToken(answer.code, checked.profile.sub, { redirectUri: trip.redirect_uri });
  redirect(await finishAppleTrip(trip, checked.profile, { firstName, lastName, refreshToken }));
}
