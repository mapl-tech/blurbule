import { unsubscribe } from "@/lib/newsletter";

/**
 * One-click unsubscribe (RFC 8058): what a mail app's own Unsubscribe button posts to, from the List-Unsubscribe
 * header on every newsletter. It takes them off the list straight away.
 */
export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (token) await unsubscribe(token);
  return new Response("You're unsubscribed.", { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

/** Opened in a browser instead: the unsubscribe page, which asks before doing anything (link checkers open links too). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  return Response.redirect(new URL(`/newsletter/unsubscribe?token=${encodeURIComponent(token)}`, url.origin), 303);
}
