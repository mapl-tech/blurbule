"use server";

import { refresh } from "@/lib/refresh";
import { requireUser } from "@/lib/auth";
import { one, run } from "@/lib/db";

export type FavoriteResult = { ok: true } | { error: string };

/**
 * A learner's heart on a look (components/LookFavorite.tsx; the user, 2026-12-20: "i want the learners to be able to
 * look through artist looks and favorite ones they like so when they go on the artist page they can see which ones they
 * like (it stands out)"). Only a look on sale, and never their own; taking a heart off always works. Artists aren't told.
 */
export async function favoriteLook(lookId: string, on: boolean): Promise<FavoriteResult> {
  const user = await requireUser(["learner"], "/matches");
  if (typeof lookId !== "string" || typeof on !== "boolean") return { error: "We couldn’t find that look. Refresh the page and try again." };
  if (on) {
    if (!await one("SELECT 1 FROM looks WHERE id = ? AND status = 'published' AND expert_id <> ?", lookId, user.id)) {
      return { error: "This look isn’t on sale anymore, so it can’t be a favourite." };
    }
    await run("INSERT INTO look_favorites (user_id, look_id) VALUES (?, ?) ON CONFLICT (user_id, look_id) DO NOTHING", user.id, lookId);
  } else {
    await run("DELETE FROM look_favorites WHERE user_id = ? AND look_id = ?", user.id, lookId);
  }
  // So a page reached with Back shows the heart as it is now.
  refresh();
  return { ok: true };
}
