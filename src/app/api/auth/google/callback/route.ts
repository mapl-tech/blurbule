import { redirect } from "next/navigation";
import { finishGoogleTrip, googleProfile, problemPath, takeGoogleTrip } from "@/lib/google";

/**
 * Where Google sends people back to (lib/google.ts). The trip has to be this browser's and still current; then Google's
 * answer is fetched and checked, and they're signed in, connected or confirmed, or sent to finish signing up.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const trip = await takeGoogleTrip(params.get("state"));
  if (!trip) redirect("/login?google=expired");
  const error = params.get("error");
  if (error) redirect(problemPath(trip, error === "access_denied" ? "cancelled" : "failed"));
  const code = params.get("code");
  if (!code || code.length > 2000) redirect(problemPath(trip, "failed"));
  const answer = await googleProfile(code, trip);
  if (!answer.ok) redirect(problemPath(trip, answer.reason));
  redirect(await finishGoogleTrip(trip, answer.profile));
}
