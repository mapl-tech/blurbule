"use server";

import { requireUser } from "@/lib/auth";
import { nowIso, run } from "@/lib/db";
import { logEvent } from "@/lib/events";

/**
 * The time zone someone confirms before they pick a time or note when they're free (the user, 2026-12-12: "so it doesn't
 * become an excuse later"). Saved as theirs: every time on the site, and in emails, is shown in it from then on.
 */
export async function confirmTimezone(tz: string): Promise<{ error?: string }> {
  const user = await requireUser();
  try {
    if (!tz || tz.length > 64) throw new RangeError("No time zone");
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    return { error: "Choose your time zone from the list." };
  }
  await run("UPDATE users SET timezone = ?, timezone_set_at = ? WHERE id = ?", tz, nowIso(), user.id);
  await logEvent("user", user.id, "timezone_confirmed", user.id, { timezone: tz, before: user.timezone });
  return {};
}
