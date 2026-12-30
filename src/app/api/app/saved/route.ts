import { appJson, appUser } from "@/lib/app-auth";
import { all } from "@/lib/db";
import { mediaUrl } from "@/lib/media";
import { getFaceProfile, pickedArtists, toMatchProfile } from "@/lib/queries";

// The iPhone app's Saved tab, as the site's /saved builds it: the artists a learner saved, or (view=passed) passed on,
// scored against their face today, closest first (by name when they have no face profile), each with the look they
// swiped on and how many of the artist's looks they own. Moving one uses /api/app/picks, the site's own actions.

export async function GET(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your saved artists." }, 401);
  if (!user.learns) return appJson({ error: "Saving artists is on the learner side. Start learning from your account first." }, 403);
  const view = new URL(req.url).searchParams.get("view") === "passed" ? "passed" : "saved";
  const profile = await getFaceProfile(user.id, "learner");
  const artists = await pickedArtists(profile ? toMatchProfile(profile) : null, user.id, view);
  const owned = new Map(
    (await all<{ expert_id: string; n: number }>(
      "SELECT l.expert_id, COUNT(*) AS n FROM purchases p JOIN looks l ON l.id = p.look_id WHERE p.user_id = ? GROUP BY l.expert_id",
      user.id,
    )).map((r) => [r.expert_id, Number(r.n)]),
  );
  return appJson({
    view,
    title: view === "saved" ? "Your saved artists" : "Artists you passed on",
    intro:
      view === "saved"
        ? `Your makeup crushes${profile ? ", closest match first" : ""}.`
        : "Swiped too fast? No worries, they’re all here.",
    artists: artists.map((m) => {
      const n = owned.get(m.id) ?? 0;
      return {
        id: m.id,
        name: m.name,
        // Without a face profile (deleted) there's nothing to compare, so no score.
        score: profile ? m.score : null,
        // At most three, as the site's card shows (MatchCard).
        reasons: m.reasons.slice(0, 3).map((r) => ({ label: r.label, strong: !!r.strong })),
        before: mediaUrl(m.cover_before),
        after: mediaUrl(m.cover_after),
        owned: n > 0 ? `${n} in your library` : null,
      };
    }),
    empty:
      view === "saved"
        ? { title: "Nothing saved yet", body: "Swipe right on someone you like and they’ll wait here.", button: "Start swiping" }
        : { title: "No passes yet", body: "Anyone you pass on waits here, just in case.", button: "See my matches" },
  });
}
