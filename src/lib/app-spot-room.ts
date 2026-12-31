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
 * How long a plan set to renew keeps its room after its month ends while Apple's renewal hasn't reached us (the user,
 * 2026-12-30: "implement the best" of the look spots proposal, fix 2): a day. Apple's renewal coming in that time changes
 * nothing; without it, the room ends then and the newest looks go back to drafts (look-spots.fitLooksToRoom). Not once
 * Apple says it couldn't take the payment (billing retry): that room ends with its month, or its grace period.
 */
export const RENEWAL_WAIT_MS = 86_400_000;

/**
 * SQL, true while a plan (aliased `p`) gives its room at the time in parameter `at`: not refunded or revoked, and its
 * month not over, or Apple still trying to take a renewal within its Billing Grace Period, or, set to renew, its month
 * over only since `since` (a parameter: RENEWAL_WAIT_MS before `at`) with Apple's renewal not here yet.
 */
export const PLAN_GIVES_ROOM_SQL = (p = "p", at = "?", since = "?") =>
  `(${p}.revoked_at IS NULL AND (${p}.expires_at > ${at} OR ${p}.grace_until > ${at} OR (${p}.auto_renew = 1 AND ${p}.billing_retry = 0 AND ${p}.expires_at > ${since})))`;

/**
 * SQL, the room a plan (aliased `p`) that gives room (PLAN_GIVES_ROOM_SQL) gives at `at`: its own while its month (or
 * grace period) runs; while waiting for Apple's renewal, the room it renews at (less, when they chose less).
 */
export const PLAN_ROOM_SQL = (p = "p", at = "?") =>
  `(CASE WHEN ${p}.expires_at > ${at} OR ${p}.grace_until > ${at} THEN ${p}.spots ELSE COALESCE(${p}.renew_spots, ${p}.spots) END)`;

/** PLAN_GIVES_ROOM_SQL's two times for `now`: `at`, and RENEWAL_WAIT_MS before it. */
export const roomTimes = (now = Date.now()) => [new Date(now).toISOString(), new Date(now - RENEWAL_WAIT_MS).toISOString()] as const;

/** Whether a plan's month (and any grace period) is over, so it gives room only while waiting for Apple's renewal. */
export const waitingForRenewal = (p: AppSpotPlan, now = Date.now()) =>
  Date.parse(p.expires_at) <= now && !(p.grace_until && Date.parse(p.grace_until) > now);

/** The plan an artist pays for in the app that gives room now, or null. One Apple Account has one at a time. */
export async function appPlanOf(expertId: string, now = Date.now()) {
  const [at, since] = roomTimes(now);
  return (
    (await one<AppSpotPlan>(
      `SELECT p.* FROM app_spot_plans p WHERE p.expert_id = ? AND ${PLAN_GIVES_ROOM_SQL("p", "?", "?")} ORDER BY p.spots DESC, p.expires_at DESC LIMIT 1`,
      expertId, at, at, since,
    )) ?? null
  );
}

/** The room for more looks an artist's App Store subscription gives now (PLAN_ROOM_SQL): 0 without one. */
export async function appRoomOf(expertId: string, now = Date.now()) {
  const p = await appPlanOf(expertId, now);
  if (!p) return 0;
  return waitingForRenewal(p, now) ? (p.renew_spots ?? p.spots) : p.spots;
}

/**
 * Whether an artist has ever had room paid for in the app (the user, 2026-12-30, the look spots proposal's fix 1): the
 * site then charges only for look spots bought on the site, and looks above those follow the app's rules (back to drafts,
 * or deleted when they chose not to keep them), never a charge here or something owed.
 */
export async function hadAppRoom(expertId: string) {
  return !!(await one("SELECT 1 FROM app_spot_plans WHERE expert_id = ? LIMIT 1", expertId));
}
