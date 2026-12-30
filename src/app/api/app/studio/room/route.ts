import { appBody, appJson, appUser } from "@/lib/app-auth";
import { artistTabGate } from "@/lib/app-studio";
import { appAccountToken, chooseRoomKeep, roomState, syncFromApp } from "@/lib/app-spots";
import { noteAttempt, recentAttempts } from "@/lib/limits";

// The iPhone app's room for more looks, on its Looks tab (the user, 2026-12-25: "yes"), an App Store subscription in
// both stores (lib/app-spots.ts). GET: where it stands, in the site's words, with the App Store products to offer and
// the account token to buy them with. POST: { action: "sync", transactions, renewals } — what StoreKit has signed for
// room, after a purchase, after Apple's subscriptions sheet closes, and when the app opens; or { action: "keep", shown,
// keep } — which looks stay when the room goes down at the end of the month.

const strings = (v: unknown, most: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, most) : []);

async function answer(userId: string, tz: string, extra: Record<string, unknown> = {}) {
  return appJson({ ...(await roomState(userId, tz)), appAccountToken: await appAccountToken(userId), ...extra });
}

export async function GET() {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your looks." }, 401);
  const gate = await artistTabGate(user, "looks");
  if (gate) return gate;
  return answer(user.id, user.timezone || "UTC");
}

export async function POST(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to change your room for more looks." }, 401);
  const gate = await artistTabGate(user, "looks");
  if (gate) return gate;
  const read = await appBody(req, 64 * 1024);
  if (!read.ok) return read.response;
  const { body } = read;
  const tz = user.timezone || "UTC";
  if (body.action === "sync") {
    // Each check asks Apple whether its certificates still stand: a few a minute is plenty.
    const key = `app-room-sync:${user.id}`;
    if ((await recentAttempts(key, 10)) >= 40) return appJson({ error: "Too many tries. Wait a few minutes, then try again." }, 429);
    await noteAttempt(key);
    const error = await syncFromApp(user.id, strings(body.transactions, 10), strings(body.renewals, 10));
    return error ? appJson({ error }, 409) : answer(user.id, tz);
  }
  if (body.action === "keep") {
    const r = await chooseRoomKeep(user.id, tz, strings(body.shown, 500), strings(body.keep, 500));
    return "error" in r ? appJson({ error: r.error }, 409) : answer(user.id, tz, { notice: r.ok });
  }
  return appJson({ error: "That request couldn’t be read. Try again." }, 400);
}
