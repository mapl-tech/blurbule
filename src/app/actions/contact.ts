"use server";

import { after } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { sitePathOrNull } from "@/lib/paths";
import { getCurrentUser } from "@/lib/auth";
import { one, run, newId } from "@/lib/db";
import { CONTACT_TOPICS, type ContactTopic } from "@/lib/contact";
import { mailContactMessage } from "@/lib/mails";
import { logEvent } from "@/lib/events";
import { asTyped, formFields } from "@/lib/form-text";

export type ContactState = { error?: string; fieldErrors?: Record<string, string>; sent?: { name: string; email: string } } | undefined;

const schema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(80, "Keep your name to 80 characters."),
  email: z.string().trim().toLowerCase().email("Enter a full email address, like name@example.com."),
  topic: z.enum(Object.keys(CONTACT_TOPICS) as [ContactTopic, ...ContactTopic[]], { message: "Choose what it’s about." }),
  message: z.string().trim().min(10, "Tell us a little more: at least 10 characters.").max(4000, "Keep it to 4,000 characters."),
  // The page on this site they came from, when the form knows it. Anything else is dropped, not refused.
  page: z
    .string()
    .optional()
    .transform((v) => sitePathOrNull(v, 300)),
});

/**
 * Saves a Contact us message for the team, with the page they came from and their browser, which help with bugs. A
 * hidden field catches bots; a sender can send up to 5 an hour.
 */
export async function sendContactMessage(_prev: ContactState, formData: FormData): Promise<ContactState> {
  // People never see the "website" field, so anything in it came from a bot: look sent, save nothing.
  if (String(formData.get("website") ?? "")) return { sent: { name: "", email: "" } };
  const parsed = schema.safeParse(formFields(formData));
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of parsed.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
    return { fieldErrors };
  }
  const { name, email, topic, message, page } = parsed.data;
  const recent = (await one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM contact_messages WHERE email = ? AND created_at > ?",
    email, new Date(Date.now() - 3_600_000).toISOString(),
  ))!.n;
  if (recent >= 5) return { error: "You’ve sent several messages in the last hour. We’ll reply to those first." };
  const user = await getCurrentUser();
  const browser = (await headers()).get("user-agent")?.slice(0, 400) || null;
  await run(
    "INSERT INTO contact_messages (id, name, email, topic, message, user_id, page, browser) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    newId(), name, email, topic, message, user?.id ?? null, page, browser,
  );
  // A copy goes to the team's inbox, so a reply goes straight back to them.
  after(() => mailContactMessage({ name, email, topic, message, page, browser }));
  return { sent: { name, email } };
}

export type TroubleState = { error?: string; sent?: string } | undefined;

/**
 * Trouble joining a live session (the user, 2026-12-13: "people having problems joining can contact us from the page"):
 * a message to our team from the session's page, about that session. Kept with the Contact us messages (topic 'live',
 * sent from the session's page), copied to the orders inbox, and noted on the session's record. Up to 5 an hour.
 */
export async function sendTroubleJoining(bookingId: string, _prev: TroubleState, formData: FormData): Promise<TroubleState> {
  const user = await getCurrentUser();
  if (!user) return { error: "You’ve been logged out. Log in again, then send it." };
  const b = await one<{ user_id: string; expert_id: string }>("SELECT user_id, expert_id FROM bookings WHERE id = ?", bookingId);
  if (!b || (b.user_id !== user.id && b.expert_id !== user.id)) return { error: "This isn’t one of your sessions." };
  const message = asTyped(String(formData.get("message") ?? "")).trim();
  if (message.length < 10) return { error: "Tell us what’s happening: at least 10 characters." };
  if (message.length > 4000) return { error: "Keep it to 4,000 characters." };
  const recent = (await one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM contact_messages WHERE email = ? AND created_at > ?",
    user.email, new Date(Date.now() - 3_600_000).toISOString(),
  ))!.n;
  if (recent >= 5) return { error: "You’ve sent several messages in the last hour. We’ll reply to those first." };
  const name = user.name || user.display_name;
  const page = `/sessions/${bookingId}`;
  const browser = (await headers()).get("user-agent")?.slice(0, 400) || null;
  await run(
    "INSERT INTO contact_messages (id, name, email, topic, message, user_id, page, browser) VALUES (?, ?, ?, 'live', ?, ?, ?, ?)",
    newId(), name, user.email, message, user.id, page, browser,
  );
  await logEvent("booking", bookingId, "trouble_joining", user.id, { role: user.id === b.expert_id ? "artist" : "learner" });
  after(() => mailContactMessage({ name, email: user.email, topic: "live", message, page, browser }));
  return { sent: `Sent. Our team will reply to ${user.email} as soon as they can.` };
}
