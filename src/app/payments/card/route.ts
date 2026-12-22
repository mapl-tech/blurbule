import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { finishLearnerCardSetup } from "@/lib/learner-cards";

/**
 * Stripe's card form sends a learner back here after saving a card on their Payments page (lib/learner-cards.ts): it's
 * listed once Stripe confirms it, never on the redirect alone. Then back to the page's Saved cards, which says how it
 * went.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !user.learns) return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent("/payments#cards")}`, req.url));
  const sessionId = req.nextUrl.searchParams.get("session_id") ?? "";
  let saved = false;
  try {
    saved = !!sessionId && (await finishLearnerCardSetup(user.id, sessionId));
  } catch (err) {
    console.error(`[learner cards] Finishing learner ${user.id}'s saved card failed.`, err);
  }
  return NextResponse.redirect(new URL(`/payments?card=${saved ? "saved" : "failed"}#cards`, req.url));
}
