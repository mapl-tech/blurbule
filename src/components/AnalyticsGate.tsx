import { getCurrentUser } from "@/lib/auth";
import { Analytics } from "@/components/Analytics";

/**
 * The cookie card and visit counts (components/Analytics.tsx), told whether someone is signed in: signed in, the card
 * doesn't come up by itself (the user, 2026-12-31: "The cookie banner should not be shown when users log in").
 */
export async function AnalyticsGate() {
  const user = await getCurrentUser();
  return <Analytics signedIn={!!user} />;
}
