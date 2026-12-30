import { handleAppleNotification } from "@/lib/app-spots";

// Apple → Blurbule, at /api/apple/notifications: App Store Server Notifications, version 2 (set as the Production and
// Sandbox server URL in App Store Connect, under the app's App Information). Each is a JSON body with signedPayload, a
// JWS Apple signs (checked in lib/apple-iap.ts). Room for more looks bought in the iPhone app is kept up to date from
// them: renewals, upgrades and downgrades, cancelling, Apple not taking a payment, and refunds (lib/app-spots.ts). Apple
// sends one again until it's answered 200.
export async function POST(req: Request) {
  let signedPayload: unknown;
  try {
    signedPayload = ((await req.json()) as { signedPayload?: unknown })?.signedPayload;
  } catch {
    return new Response("Not JSON", { status: 400 });
  }
  if (typeof signedPayload !== "string" || signedPayload.length > 200_000) return new Response("No signedPayload", { status: 400 });
  const r = await handleAppleNotification(signedPayload);
  return new Response(r === "ok" ? "OK" : r === "bad" ? "Not from Apple" : "Try again", { status: r === "ok" ? 200 : r === "bad" ? 400 : 500 });
}
