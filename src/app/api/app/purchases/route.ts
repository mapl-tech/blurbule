import { appBody, appJson, appUser } from "@/lib/app-auth";
import { finishAppBuys, startAppBuy } from "@/lib/app-tutorials";
import { noteAttempt, recentAttempts } from "@/lib/limits";

// Tutorials bought in the iPhone app through Apple (lib/app-tutorials.ts). POST:
//   { action: "start", look, agreed, store } — the learner tapped Unlock with the box ticked: the App Store product to
//     buy and the token to give Apple with it, or why they can't, worded for their App Store's country ("USA" or not).
//   { action: "finish", transactions } — what StoreKit signed for tutorial purchases: right after one, and any the app
//     hadn't finished (it closed, or Apple asked a parent first). Each is recorded once; `done` lists those that were
//     (with their look, and whether it was theirs already, so Apple can refund that one), which the app then finishes
//     with Apple; `problem` says why one wasn't.

const strings = (v: unknown, most: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, most) : []);

export async function POST(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to unlock this tutorial." }, 401);
  const read = await appBody(req, 64 * 1024);
  if (!read.ok) return read.response;
  const { body } = read;
  if (body.action === "start") {
    if (typeof body.look !== "string" || !body.look) return appJson({ error: "That request couldn’t be read. Try again." }, 400);
    const r = await startAppBuy(user, body.look, body.agreed === true, body.store === "USA" ? "app-link" : "app-none");
    return "error" in r ? appJson({ error: r.error }, 409) : appJson(r);
  }
  if (body.action === "finish") {
    // Each check asks Apple whether its certificates still stand: a few a minute is plenty.
    const key = `app-buy-finish:${user.id}`;
    if ((await recentAttempts(key, 10)) >= 40) return appJson({ error: "Too many tries. Wait a few minutes, then try again." }, 429);
    await noteAttempt(key);
    return appJson(await finishAppBuys(user.id, strings(body.transactions, 10)));
  }
  return appJson({ error: "That request couldn’t be read. Try again." }, 400);
}
