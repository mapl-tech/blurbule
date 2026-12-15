import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { finishCardSetup } from "@/lib/artist-card";

/**
 * Stripe's card form sends the artist back here (lib/artist-card.ts): the card it saved becomes theirs once Stripe
 * confirms it, never on the redirect alone. Then back to their Payouts page, which says how it went.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !user.teaches) return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent("/studio/payouts")}`, req.url));
  const sessionId = req.nextUrl.searchParams.get("session_id") ?? "";
  let saved = false;
  try {
    saved = !!sessionId && (await finishCardSetup(user.id, sessionId));
  } catch (err) {
    console.error(`[artist card] Finishing artist ${user.id}'s card failed.`, err);
  }
  return NextResponse.redirect(new URL(`/studio/payouts?tab=card&card=${saved ? "saved" : "failed"}`, req.url));
}
