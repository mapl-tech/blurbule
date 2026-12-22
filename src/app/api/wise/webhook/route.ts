import { keepWiseEvent, processWiseEvents, signedByWise, wiseWebhookKey } from "@/lib/wise-events";

// Wise → Blurbule (lib/wise-events.ts says which events, and what's done with them). Signed by Wise; answered within
// Wise's 5 seconds, with what couldn't be done at once left for the scheduled jobs.
export async function POST(req: Request) {
  const key = wiseWebhookKey();
  if (!key) return new Response("Wise not configured", { status: 404 });
  const body = await req.text();
  if (!signedByWise(body, req.headers.get("x-signature-sha256"), key)) return new Response("Bad signature", { status: 400 });
  // The test Wise sends when a subscription is made: nothing to do.
  if (req.headers.get("x-test-notification") === "true") return Response.json({ received: true });
  let event;
  try {
    event = JSON.parse(body);
  } catch {
    return new Response("Not JSON", { status: 400 });
  }
  const resource = event?.data?.resource;
  const delivery =
    req.headers.get("x-delivery-id")?.trim() ||
    `${event?.event_type ?? ""}:${resource?.id ?? ""}:${event?.data?.occurred_at ?? event?.sent_at ?? ""}`;
  if (await keepWiseEvent(delivery, event, body)) {
    await processWiseEvents(delivery).catch((err) => console.error(`[wise] Wise event ${delivery} waits for the scheduled jobs.`, err));
  }
  return Response.json({ received: true });
}
