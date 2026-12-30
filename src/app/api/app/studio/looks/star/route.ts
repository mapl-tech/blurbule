import { appBody, appJson, appUser } from "@/lib/app-auth";
import { run } from "@/lib/db";

// The star on a look in the iPhone app's Looks tab (the site's chooseCardLook): puts that look first on the artist's
// card in learners' decks. Only a published full look of their own; anything else changes nothing.

export async function POST(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to star a look." }, 401);
  if (!user.teaches) return appJson({ error: "Your looks are on the artist side. Start teaching from your account first." }, 403);
  const read = await appBody(req);
  if (!read.ok) return read.response;
  const id = typeof read.body.look === "string" ? read.body.look : "";
  if (!id) return appJson({ error: "Choose a look to star." }, 400);
  await run(
    `UPDATE expert_profiles SET card_look_id = ?
      WHERE user_id = ? AND EXISTS (SELECT 1 FROM looks l WHERE l.id = ? AND l.expert_id = ? AND l.status = 'published' AND l.kind = 'full')`,
    id,
    user.id,
    id,
    user.id,
  );
  return appJson({ ok: true });
}
