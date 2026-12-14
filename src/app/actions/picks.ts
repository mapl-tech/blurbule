"use server";

import { refresh } from "next/cache";
import { requireUser } from "@/lib/auth";
import { one, run } from "@/lib/db";
import type { PickChoice } from "@/lib/queries";

export type PickResult = { ok: true } | { error: string };

const isArtist = async (id: string) => !!await one("SELECT 1 FROM users WHERE id = ? AND artist_since IS NOT NULL", id);

/** From the swipe deck: keep an artist (saved) or move them out of the deck (passed). Asking again changes the answer. */
export async function pickArtist(expertId: string, choice: PickChoice): Promise<PickResult> {
  const user = await requireUser(["learner"], "/matches");
  // Never themselves: someone who learns and teaches isn't one of their own matches.
  if (typeof expertId !== "string" || expertId === user.id || !await isArtist(expertId)) return { error: "We couldn't find that artist. Refresh the page and try again." };
  if (choice !== "saved" && choice !== "passed") return { error: "Choose save or pass." };
  await run(
    `INSERT INTO artist_picks (user_id, expert_id, choice) VALUES (?, ?, ?)
     ON CONFLICT (user_id, expert_id) DO UPDATE SET choice = excluded.choice, created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    user.id,
    expertId,
    choice,
  );
  // So a page reached with Back shows the deck as it is now.
  refresh();
  return { ok: true };
}

/** Undo on the deck, or "Put back in my matches" on the Saved page: the artist is back in the deck. */
export async function unpickArtist(expertId: string): Promise<PickResult> {
  const user = await requireUser(["learner"], "/matches");
  if (typeof expertId !== "string") return { error: "We couldn't find that artist. Refresh the page and try again." };
  await run("DELETE FROM artist_picks WHERE user_id = ? AND expert_id = ?", user.id, expertId);
  refresh();
  return { ok: true };
}

/** The Saved page's buttons: save, pass (Remove), or put back in the deck. */
export async function changePick(formData: FormData): Promise<PickResult> {
  const expertId = String(formData.get("expert") ?? "");
  const to = String(formData.get("to") ?? "");
  if (to === "deck") return unpickArtist(expertId);
  if (to === "saved" || to === "passed") return pickArtist(expertId, to);
  return { error: "Choose save, remove or put back." };
}
