"use server";

import { refresh } from "@/lib/refresh";
import { requireUser } from "@/lib/auth";
import { one, run } from "@/lib/db";
import type { PickChoice } from "@/lib/queries";

export type PickResult = { ok: true } | { error: string };

const isArtist = async (id: string) => !!await one("SELECT 1 FROM users WHERE id = ? AND artist_since IS NOT NULL", id);

/**
 * From the swipe deck: keep an artist (saved) or move them out of the deck (passed), with the look that was on their
 * card (lookId), which the learner's Saved and Passed lists then show (the user, 2026-12-20: "it should be the with the
 * photos the learner swiped on"). Asking again changes the answer. Asked without a look (the Saved page's buttons, the
 * bookmark on the artist's page), the look kept before stays.
 */
export async function pickArtist(expertId: string, choice: PickChoice, lookId?: string | null): Promise<PickResult> {
  const user = await requireUser(["learner"], "/matches");
  // Never themselves: someone who learns and teaches isn't one of their own matches.
  if (typeof expertId !== "string" || expertId === user.id || !await isArtist(expertId)) return { error: "We couldn’t find that artist. Refresh the page and try again." };
  if (choice !== "saved" && choice !== "passed") return { error: "Choose save or pass." };
  // Only one of this artist's looks on sale is kept; anything else is left out, and the answer still counts.
  const look =
    typeof lookId === "string" && !!await one("SELECT 1 FROM looks WHERE id = ? AND expert_id = ? AND status = 'published'", lookId, expertId) ? lookId : null;
  await run(
    `INSERT INTO artist_picks (user_id, expert_id, choice, look_id) VALUES (?, ?, ?, ?)
     ON CONFLICT (user_id, expert_id) DO UPDATE SET choice = excluded.choice, look_id = COALESCE(excluded.look_id, artist_picks.look_id),
       created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    user.id,
    expertId,
    choice,
    look,
  );
  // So a page reached with Back shows the deck as it is now.
  refresh();
  return { ok: true };
}

/** Undo on the deck, or the artist page's Save pressed again (SaveArtist): the artist is back in the deck. */
export async function unpickArtist(expertId: string): Promise<PickResult> {
  const user = await requireUser(["learner"], "/matches");
  if (typeof expertId !== "string") return { error: "We couldn’t find that artist. Refresh the page and try again." };
  await run("DELETE FROM artist_picks WHERE user_id = ? AND expert_id = ?", user.id, expertId);
  refresh();
  return { ok: true };
}

/**
 * The Saved page's buttons: Save (on Passed) or Remove (on Saved, which passes them). No putting back in the deck from
 * there (the user, 2026-12-29: "Should the website's Saved page also lose "Put back in my deck"? -> yes").
 */
export async function changePick(formData: FormData): Promise<PickResult> {
  const expertId = String(formData.get("expert") ?? "");
  const to = String(formData.get("to") ?? "");
  if (to === "saved" || to === "passed") return pickArtist(expertId, to);
  return { error: "Choose save or remove." };
}
