import "server-only";
import { headers } from "next/headers";
import { newId, run } from "./db";

export type EventSubject = "booking" | "payment" | "look" | "user";

/** Where a request came from, when there is one (a deadline passing has none). */
async function origin() {
  try {
    const h = await headers();
    return {
      ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "local",
      ua: h.get("user-agent")?.slice(0, 400) ?? null,
    };
  } catch {
    return { ip: null, ua: null };
  }
}

/**
 * Writes down one thing that happened (the user, 2026-12-12: "so everything is captured ... in case of refunds, disputes,
 * complaints, we have all the info we need to make decisions"). Never throws: a missing line in the record must not
 * stop what's being recorded. `actorId`: who did it, or null when the site did it on its own.
 */
export async function logEvent(subject: EventSubject, subjectId: string, kind: string, actorId: string | null, detail?: Record<string, unknown>) {
  try {
    const { ip, ua } = actorId ? await origin() : { ip: null, ua: null };
    await run(
      "INSERT INTO events (id, subject, subject_id, kind, actor_id, detail, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      newId(), subject, subjectId, kind, actorId, detail ? JSON.stringify(detail) : null, ip, ua,
    );
  } catch (err) {
    console.error(`[events] Couldn't record ${kind} for ${subject} ${subjectId}.`, err);
  }
}
