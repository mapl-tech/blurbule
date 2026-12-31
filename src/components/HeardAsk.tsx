import { getCurrentUser, openedByApp } from "@/lib/auth";
import { one } from "@/lib/db";
import { HeardAskCard } from "./HeardAskCard";

/**
 * "How did you hear about us?", asked once of someone who signed up with Google (or Apple, when Apple shared their name):
 * they never saw the sign-up form that asks it (the user, 2026-12-30: "yes"). Marked when the account is made
 * (lib/heard-about-save.ts, markHeardAsk) and shown at the top of their pages until they Save or Skip, then never again
 * (users.heard_prompt, db/40). Never in the iPhone app's pages. In the layout, inside Suspense: it reads the sign-in.
 */
export async function HeardAsk() {
  const user = await getCurrentUser();
  if (!user) return null;
  const row = await one<{ heard_prompt: string | null }>("SELECT heard_prompt FROM users WHERE id = ?", user.id);
  if (row?.heard_prompt !== "due") return null;
  if (await openedByApp()) return null;
  return <HeardAskCard />;
}
