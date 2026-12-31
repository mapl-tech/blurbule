// Our team's check of tutorials, bought in the iPhone app through Apple (lib/app-checks.ts; the user, 2026-12-25).
//   GET: what the app offers: the artist's tutorials that could be checked now, and the price of one check.
//   POST {action:"start", looks:[id…]}: the product, quantity and token to buy with, or why not.
//   POST {action:"finish", transactions:[jws…]}: Apple's signed purchases, recorded, their checks sent to our team.
//   POST {action:"cancel", token}: they cancelled at Apple's sheet, so that purchase lets go of its tutorials at once.
import { appBody, appJson, appUser } from "@/lib/app-auth";
import { APP_CHECK_MOST, CHECK_PRODUCT_ID, cancelAppCheck, finishAppChecks, startAppCheck } from "@/lib/app-checks";
import { CHECK_CENTS } from "@/lib/look-check-rules";
import { looksToCheck } from "@/lib/look-checks";
import { mediaUrl } from "@/lib/media";
import { noteAttempt, recentAttempts } from "@/lib/limits";

const strings = (v: unknown, most: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, most) : []);

export async function GET() {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your tutorials." }, 401);
  if (!user.teaches) return appJson({ looks: [], productId: CHECK_PRODUCT_ID, cents: CHECK_CENTS, most: APP_CHECK_MOST });
  const looks = await looksToCheck(user.id);
  return appJson({
    looks: looks.map((l) => ({ id: l.id, title: l.title, photo: mediaUrl(l.photo) })),
    productId: CHECK_PRODUCT_ID,
    cents: CHECK_CENTS,
    most: APP_CHECK_MOST,
  });
}

export async function POST(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to have your tutorials checked." }, 401);
  const read = await appBody(req, 64 * 1024);
  if (!read.ok) return read.response;
  const { body } = read;
  if (body.action === "start") {
    const r = await startAppCheck(user, strings(body.looks, 50));
    return "error" in r ? appJson({ error: r.error }, 409) : appJson(r);
  }
  if (body.action === "finish") {
    const key = `app-check-finish:${user.id}`;
    if ((await recentAttempts(key, 10)) >= 40) return appJson({ error: "Too many tries. Wait a few minutes, then try again." }, 429);
    await noteAttempt(key);
    return appJson(await finishAppChecks(user.id, strings(body.transactions, 10)));
  }
  if (body.action === "cancel") {
    if (typeof body.token !== "string" || !/^[0-9a-fA-F-]{36}$/.test(body.token)) return appJson({ error: "That request couldn’t be read. Try again." }, 400);
    await cancelAppCheck(user.id, body.token);
    return appJson({ ok: true });
  }
  return appJson({ error: "That request couldn’t be read. Try again." }, 400);
}
