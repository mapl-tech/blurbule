import { appJson, appUser } from "@/lib/app-auth";
import { pickArtist, unpickArtist } from "@/app/actions/picks";

// The deck's Save, Pass and Undo, and the Saved page's buttons, from the iPhone app: the site's own actions
// (actions/picks.ts), which find the app's person by its key (lib/auth.ts getCurrentUser).

type Body = { expert?: unknown; choice?: unknown; look?: unknown };

export async function POST(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to save artists." }, 401);
  if (!user.learns) return appJson({ error: "Saving artists is on the learner side. Start learning from your account first." }, 403);
  const body = (await req.json().catch(() => ({}))) as Body;
  const expert = typeof body.expert === "string" ? body.expert : "";
  const look = typeof body.look === "string" ? body.look : null;
  const result =
    body.choice === "deck"
      ? await unpickArtist(expert)
      : body.choice === "saved" || body.choice === "passed"
        ? await pickArtist(expert, body.choice, look)
        : { error: "Choose save, pass or put back." };
  return "error" in result ? appJson(result, 400) : appJson({ ok: true });
}
