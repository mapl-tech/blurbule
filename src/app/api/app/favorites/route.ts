import { appJson, appUser } from "@/lib/app-auth";
import { favoriteLook } from "@/app/actions/favorites";

// The heart on a look, from the iPhone app: the site's own action (actions/favorites.ts).

export async function POST(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to keep your favourites." }, 401);
  if (!user.learns) return appJson({ error: "Favourites are on the learner side. Start learning from your account first." }, 403);
  const body = (await req.json().catch(() => ({}))) as { look?: unknown; on?: unknown };
  const result = await favoriteLook(typeof body.look === "string" ? body.look : "", body.on === true);
  return "error" in result ? appJson(result, 400) : appJson({ ok: true });
}
