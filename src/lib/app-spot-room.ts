import "server-only";
import { one } from "./db";

// The room for more looks an artist pays for in the iPhone app, as an App Store subscription (the user, 2026-12-25: "yes"
// to "Room for N more looks"): where it stands is kept in app_spot_plans (db/36), from what Apple signs (lib/app-spots.ts).
// Here only what lib/look-spots.ts needs to count it like look spots bought on the site, so neither imports the other.

/** One App Store subscription for room (db/36_app_spot_plans.sql). */
export type AppSpotPlan = {
  original_transaction_id: string; expert_id: string; environment: string; product_id: string; spots: number;
  renew_spots: number | null; auto_renew: number; expires_at: string; grace_until: string | null; billing_retry: number;
  revoked_at: string | null; last_transaction_id: string; purchased_at: string; renewal_signed_at: string | null;
  created_at: string; updated_at: string;
};

/**
 * SQL, true while a plan (aliased `p`) gives its room at the time in parameter `at`: not refunded or revoked, and its
 * month not over, or Apple still trying to take a renewal within its Billing Grace Period.
 */
export const PLAN_GIVES_ROOM_SQL = (p = "p", at = "?") => `(${p}.revoked_at IS NULL AND (${p}.expires_at > ${at} OR ${p}.grace_until > ${at}))`;

/** The plan an artist pays for in the app that gives room now, or null. One Apple Account has one at a time. */
export async function appPlanOf(expertId: string, now = Date.now()) {
  const at = new Date(now).toISOString();
  return (
    (await one<AppSpotPlan>(
      `SELECT p.* FROM app_spot_plans p WHERE p.expert_id = ? AND ${PLAN_GIVES_ROOM_SQL("p", "?")} ORDER BY p.spots DESC, p.expires_at DESC LIMIT 1`,
      expertId, at, at,
    )) ?? null
  );
}

/** The room for more looks an artist's App Store subscription gives now: 0 without one. */
export async function appRoomOf(expertId: string, now = Date.now()) {
  return (await appPlanOf(expertId, now))?.spots ?? 0;
}
