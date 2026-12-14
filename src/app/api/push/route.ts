import { getCurrentUser } from "@/lib/auth";
import { run } from "@/lib/db";

// Turns push notifications on (POST, with the browser's PushSubscription) or off (DELETE, with its endpoint) for the
// signed-in person on this device.

type Subscription = { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };

const validEndpoint = (e: unknown): e is string => typeof e === "string" && e.startsWith("https://") && e.length < 2000;

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Log in first." }, { status: 401 });
  const sub = (await req.json().catch(() => null)) as Subscription | null;
  const p256dh = sub?.keys?.p256dh;
  const auth = sub?.keys?.auth;
  if (!validEndpoint(sub?.endpoint) || typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 200 || auth.length > 100) {
    return Response.json({ error: "That isn't a push subscription." }, { status: 400 });
  }
  // One device belongs to whoever signed in on it last.
  await run(
    `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth) VALUES (?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    sub!.endpoint as string, user.id, p256dh, auth,
  );
  return Response.json({ ok: true });
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Log in first." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (!validEndpoint(body?.endpoint)) return Response.json({ error: "Missing endpoint." }, { status: 400 });
  await run("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?", body!.endpoint as string, user.id);
  return Response.json({ ok: true });
}
