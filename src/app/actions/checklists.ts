"use server";

import { refresh } from "@/lib/refresh";
import { requireUser } from "@/lib/auth";
import { markReady, sendAfterChecklist, tickTutorial } from "@/lib/checklists";

// The artists' checklists (lib/checklists.ts): a tutorial's video, being ready for a live session, and what was done in it.

export type ChecklistState = { ok?: string; error?: string } | undefined;

/** The items an artist ticked, by id. */
const ticked = (formData: FormData) => formData.getAll("item").map(String);

/** Ticks off a look's video as it is now: to publish the look, or for a look on sale since before checklists began. */
export async function tickTutorialChecklist(lookId: string, _prev: ChecklistState, formData: FormData): Promise<ChecklistState> {
  const user = await requireUser(["expert"]);
  const res = await tickTutorial(lookId, user.id, ticked(formData));
  if ("error" in res) return { error: res.error };
  refresh();
  return { ok: "Ticked off. Thank you." };
}

/** The artist has read the before-session checklist and is ready: they can join once the room opens. */
export async function readyForSession(bookingId: string, _prev: ChecklistState, formData: FormData): Promise<ChecklistState> {
  const user = await requireUser(["expert"]);
  if (formData.get("ready") !== "on") return { error: "Tick the box to say you’ve read it and you’re ready." };
  const res = await markReady(bookingId, user.id);
  if ("error" in res) return { error: res.error };
  refresh();
  return { ok: "You’re ready. Join when the room opens." };
}

/** What the artist did in a session, ticked off: their pay for it goes once it's in. */
export async function sendSessionChecklist(bookingId: string, _prev: ChecklistState, formData: FormData): Promise<ChecklistState> {
  const user = await requireUser(["expert"]);
  const res = await sendAfterChecklist(bookingId, user.id, ticked(formData), String(formData.get("note") ?? ""));
  if ("error" in res) return { error: res.error };
  refresh();
  return { ok: "Sent. Thank you!" };
}
