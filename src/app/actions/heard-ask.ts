"use server";

import { getCurrentUser } from "@/lib/auth";
import { run } from "@/lib/db";
import { parseHeardAbout } from "@/lib/heard-about";

export type HeardAskState = { done?: boolean; error?: string };

/**
 * The one-time "How did you hear about us?" card's Save (components/HeardAsk.tsx): keeps the answer, and the card is never
 * shown again. Only for the account that's logged in, and only while it's still being asked. Save without a choice says
 * so; Skip is always there beside it.
 */
export async function answerHeardAsk(_prev: HeardAskState, form: FormData): Promise<HeardAskState> {
  const user = await getCurrentUser();
  if (!user) return { done: true };
  const { heard, other } = parseHeardAbout(form.get("heardAbout"), form.get("heardAboutOther"));
  if (!heard) return { error: "Choose one first, or tap Skip." };
  await run(
    "UPDATE users SET heard_about = ?, heard_about_other = ?, heard_prompt = 'answered' WHERE id = ? AND heard_prompt = 'due'",
    heard,
    other,
    user.id,
  );
  return { done: true };
}

/** The card's Skip: nothing kept but that they skipped it, so it's never shown again. */
export async function skipHeardAsk(): Promise<HeardAskState> {
  const user = await getCurrentUser();
  if (user) await run("UPDATE users SET heard_prompt = 'skipped' WHERE id = ? AND heard_prompt = 'due'", user.id);
  return { done: true };
}
