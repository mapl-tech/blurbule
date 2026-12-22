"use server";

import { refresh } from "@/lib/refresh";
import { requireUser } from "@/lib/auth";
import { getLook } from "@/lib/queries";
import { markFixReady } from "@/lib/fixes";

export type FixState = { error?: string; ok?: boolean } | undefined;

/**
 * The artist tells our team a tutorial they were asked to fix is ready (lib/fixes.ts): with a new video uploaded since
 * we asked, or a note saying why it didn't need one. From the box at the top of the look's page in the studio.
 */
export async function sayFixed(lookId: string, _prev: FixState, formData: FormData): Promise<FixState> {
  const user = await requireUser(["expert"]);
  const look = await getLook(lookId);
  if (!look || look.expert_id !== user.id) return { error: "We couldn’t find that look. Refresh the page and try again." };
  const res = await markFixReady(lookId, user.id, String(formData.get("note") ?? ""));
  if ("error" in res) return { error: res.error };
  refresh();
  return { ok: true };
}
