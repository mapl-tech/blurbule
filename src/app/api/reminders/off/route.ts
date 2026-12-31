import { turnOffStartReminders } from "@/lib/start-reminders";

/**
 * One-click unsubscribe (RFC 8058) for the reminders to get started (lib/start-reminders.ts): what a mail app's own
 * Unsubscribe button posts to, from the List-Unsubscribe header on each one. They stop straight away.
 */
export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (token) await turnOffStartReminders(token);
  return new Response("You won’t get these reminders any more.", { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

/** Opened in a browser instead: the page, which asks before doing anything (link checkers open links too). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  return Response.redirect(new URL(`/reminders/off?token=${encodeURIComponent(token)}`, url.origin), 303);
}
