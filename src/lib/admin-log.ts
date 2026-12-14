import "server-only";
import { newId, run } from "./db";

/** What an entry in the activity log is about: the page it links to on the admin pages. */
export type LogTarget = "user" | "payment" | "look" | "booking" | "report" | "message" | "post" | "issue" | "setting" | "product" | "store";

/**
 * Writes one line to the activity log (admin_log): who on our team did what, in words, and to what. Every change made
 * from the admin pages calls this (the user, 2026-12-12; and 2026-12-13: "include ALL changes made on these pages"),
 * shown on the Activity page. adminId null: the site, carrying out a decision of our team's.
 */
export async function logAdmin(adminId: string | null, action: string, summary: string, target?: { type: LogTarget; id: string }) {
  await run(
    "INSERT INTO admin_log (id, admin_id, action, target_type, target_id, summary) VALUES (?, ?, ?, ?, ?, ?)",
    newId(), adminId, action, target?.type ?? null, target?.id ?? null, summary,
  );
}
