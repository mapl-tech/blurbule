"use server";

import { redirect } from "next/navigation";
import { turnOffStartReminders } from "@/lib/start-reminders";

/** The button on /reminders/off: turns the reminders to get started off at once (lib/start-reminders.ts). */
export async function leaveStartReminders(token: string) {
  await turnOffStartReminders(token);
  redirect("/reminders/off?done=1");
}
