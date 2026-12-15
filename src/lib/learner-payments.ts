import { all, one } from "@/lib/db";

/**
 * What a learner has paid for: tutorials they unlocked and live sessions they booked, newest first. Only payments
 * that went through (paid, or paid and later refunded): an unfinished checkout isn't a payment.
 */
export type LearnerPayment = {
  id: string;
  kind: "video" | "live";
  ref_id: string;
  price_cents: number;
  user_fee_cents: number;
  total_cents: number;
  refunded_cents: number;
  status: "paid" | "refunded";
  provider: string;
  paid_at: string | null;
  created_at: string;
  refunded_at: string | null;
  artist: string;
  /** The look's title as it was at checkout (lib/snapshots.ts), else as it is now. */
  look_title: string | null;
  /** The look as it was at checkout (lib/snapshots.ts): null for payments from before versions were kept. */
  snapshot_id: string | null;
  session_starts: string | null;
  session_minutes: number | null;
};

const SQL = `SELECT p.id, p.kind, p.ref_id, p.price_cents, p.user_fee_cents, p.total_cents, p.refunded_cents, p.status,
                    p.provider, p.paid_at, p.created_at, p.refunded_at, u.display_name AS artist,
                    COALESCE(s.title, l.title) AS look_title, p.snapshot_id, b.starts_at AS session_starts, b.minutes AS session_minutes
               FROM payments p
               JOIN users u ON u.id = p.expert_id
               LEFT JOIN looks l ON p.kind = 'video' AND l.id = p.ref_id
               LEFT JOIN bookings b ON p.kind = 'live' AND b.id = p.ref_id
               LEFT JOIN look_snapshots s ON s.id = p.snapshot_id
              WHERE p.user_id = ? AND p.kind IN ('video', 'live') AND p.status IN ('paid', 'refunded')`;

export async function learnerPayments(userId: string, limit = 500): Promise<LearnerPayment[]> {
  return await all<LearnerPayment>(`${SQL} ORDER BY COALESCE(p.paid_at, p.created_at) DESC LIMIT ?`, userId, limit);
}

export async function learnerPayment(userId: string, id: string): Promise<LearnerPayment | undefined> {
  return await one<LearnerPayment>(`${SQL} AND p.id = ?`, userId, id);
}

/** What was bought: the tutorial's title, or the live session. */
export const paymentWhat = (p: LearnerPayment) => (p.kind === "video" ? (p.look_title ?? "A tutorial") : "Live session");

/** Paid, or how much came back: all of it (an artist's cancel), or part (a learner's early cancel, less the fee). */
export function paymentState(p: LearnerPayment): { label: string; refunded: boolean } {
  if (p.refunded_cents >= p.total_cents && p.refunded_cents > 0) return { label: "Refunded", refunded: true };
  if (p.refunded_cents > 0) return { label: "Part refunded", refunded: true };
  return { label: "Paid", refunded: false };
}

/** Where the thing bought lives: the tutorial's page, or the session's. */
export const paymentHref = (p: LearnerPayment) => (p.kind === "video" ? `/looks/${p.ref_id}` : `/sessions/${p.ref_id}`);

/** A payment's day in the reader's own time zone: "Dec 8, 2026". */
export const formatDay = (iso: string, timezone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));
