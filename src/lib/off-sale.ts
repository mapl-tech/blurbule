import "server-only";
import { all, one, run, nowIso } from "./db";
import { closeCheckouts, releasePayment } from "./payments";
import { notifyBooking } from "./notifications";
import { logEvent } from "./events";
import { LIVE_LOOK } from "./queries";

/**
 * SQL, true for a booking (unaliased) no artist is confirming this minute (bookings.answerRequest): a claim older than
 * CONFIRMING_MINUTES has stopped half way. Its parameter: confirmingStale(). Kept here, not in bookings.ts (which
 * imports this file), so a request leaving sale waits for a confirm under way too (logic audit 2026-12-18, #12).
 */
export const NOT_CONFIRMING = "(confirming_at IS NULL OR confirming_at < ?)";
const CONFIRMING_MINUTES = 2;
export const confirmingStale = () => new Date(Date.now() - CONFIRMING_MINUTES * 60_000).toISOString();

// ---------------------------------------------------------------------------------------------
// A look or an artist leaving sale (the user, 2026-12-15: "Decline them, release the money"). When an artist is hidden
// (for any reason) or suspended, turns live sessions off, or unpublishes a look, or when our team holds, takes down,
// hides or deletes a look, nobody can book it any more. So every request still waiting for the artist's answer is
// declined at once: the amount reserved on the learner's card is released, and the learner is told. Sessions the artist
// has confirmed still go ahead. A checkout under way for it can't be finished either: a live session's (the time held
// while the learner pays) and, when the tutorial leaves sale too, a tutorial's not yet paid. A tutorial payment that
// lands anyway is refunded when it does (payments.markPaid).
// ---------------------------------------------------------------------------------------------

/** Whose bookings: one look's, or all of one artist's. */
export type OffSaleScope = { lookId: string } | { artistId: string };
/** What the learner is told: the look can't be booked now, or the artist isn't taking live sessions. */
export type OffSaleReason = "look" | "artist";

const scoped = (s: OffSaleScope): [string, string] => ("lookId" in s ? ["look_id = ?", s.lookId] : ["expert_id = ?", s.artistId]);

/** How many requests are waiting for the artist's answer: the artist is told before they turn them down this way. */
export async function waitingRequests(scope: OffSaleScope): Promise<number> {
  const [where, id] = scoped(scope);
  return Number((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM bookings WHERE ${where} AND status = 'requested'`, id))?.n ?? 0);
}

/** How many sessions the artist has confirmed that are still to come: those go ahead, whatever happens to the listing. */
export async function confirmedSessions(scope: OffSaleScope): Promise<number> {
  const [where, id] = scoped(scope);
  return Number((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM bookings WHERE ${where} AND status = 'confirmed' AND ends_at > ?`, id, nowIso()))?.n ?? 0);
}

type Waiting = { id: string; payment_id: string | null; expert_id: string; user_id: string; starts_at: string };

/**
 * One request off: declined for the artist, the hold released, the learner told (and the artist, when they didn't do it).
 * Not while the artist is confirming it this minute (NOT_CONFIRMING), as a withdraw or the deadline leave it then: the
 * card is being charged, and declining it too ended in a charge given back and both "declined" and "confirmed" sent
 * (logic audit 2026-12-18, #12). If that confirm doesn't go through, the next sweep declines it (declineUnbookable).
 */
async function declineOne(b: Waiting, reason: OffSaleReason, tellArtist: boolean, actorId: string | null) {
  const off = Number(
    (await run(
      `UPDATE bookings SET status = 'not_confirmed', declined_reason = ?, cancelled_at = ? WHERE id = ? AND status = 'requested' AND ${NOT_CONFIRMING}`,
      reason, nowIso(), b.id, confirmingStale(),
    )).changes,
  );
  if (!off) return false;
  await logEvent("booking", b.id, "declined_off_sale", actorId, { reason, starts_at: b.starts_at });
  if (b.payment_id) await releasePayment(b.payment_id);
  await notifyBooking("booking_not_confirmed", b.id, b.user_id).catch((err) => console.error("[off-sale] Couldn't tell the learner.", err));
  if (tellArtist) await notifyBooking("booking_not_confirmed", b.id, b.expert_id).catch((err) => console.error("[off-sale] Couldn't tell the artist.", err));
  return true;
}

/**
 * Declines the requests waiting for the artist's answer, for one look or all of an artist's, and ends the times held
 * while learners pay for a session, so those can't become requests. `tellArtist`: when our team or the site did it,
 * the artist hears about each one too (an artist who did it was warned first). How many requests were declined.
 */
export async function declineWaitingRequests(scope: OffSaleScope, reason: OffSaleReason, opts: { tellArtist?: boolean; actorId?: string | null } = {}) {
  const [where, id] = scoped(scope);
  // Checkouts under way: the time held for them ends now, and their payment can't be finished (payments.stillPayable),
  // Stripe's form closed too (payments.closeCheckouts).
  await closeCheckouts(`kind = 'live' AND ref_id IN (SELECT id FROM bookings WHERE ${where} AND status = 'pending_payment')`, id);
  await run(`UPDATE bookings SET status = 'expired' WHERE ${where} AND status = 'pending_payment'`, id);
  let declined = 0;
  for (const b of await all<Waiting>(`SELECT id, payment_id, expert_id, user_id, starts_at FROM bookings WHERE ${where} AND status = 'requested'`, id)) {
    if (await declineOne(b, reason, !!opts.tellArtist, opts.actorId ?? null)) declined++;
  }
  return declined;
}

/**
 * Tutorial checkouts started and not paid yet, for one look or all of an artist's: they can't be finished now, here or
 * on Stripe's form (payments.closeCheckouts; logic audit 2026-12-18, #1).
 */
export async function closeTutorialCheckouts(scope: OffSaleScope) {
  if ("lookId" in scope) await closeCheckouts("kind = 'video' AND ref_id = ?", scope.lookId);
  else await closeCheckouts("kind = 'video' AND expert_id = ?", scope.artistId);
}

/**
 * A look learners can't buy or book any more: unpublished, deleted, held until it's fixed, hidden or taken down. Its
 * waiting requests are declined and its checkouts closed. How many requests were declined.
 */
export async function lookLeftSale(lookId: string, opts: { tellArtist?: boolean; actorId?: string | null } = {}) {
  await closeTutorialCheckouts({ lookId });
  return await declineWaitingRequests({ lookId }, "look", opts);
}

/**
 * An artist learners can't see any more: hidden after a missed session or a report, or suspended. Every waiting request
 * is declined, and every checkout closed: no sales or bookings until they're shown again. How many were declined.
 */
export async function artistLeftSale(artistId: string, opts: { tellArtist?: boolean; actorId?: string | null } = {}) {
  await closeTutorialCheckouts({ artistId });
  return await declineWaitingRequests({ artistId }, "artist", opts);
}

/**
 * SQL, true for a booking (aliased `b`) that can still be booked as it was: its look taught live and on sale (or, for a
 * session booked before looks were taught live, any look), its artist taking live sessions, shown and not suspended.
 */
const BOOKABLE_SQL = `
  EXISTS (SELECT 1 FROM expert_profiles e JOIN users ua ON ua.id = e.user_id
           WHERE e.user_id = b.expert_id AND e.live_enabled = 1 AND e.hidden_at IS NULL AND ua.suspended_at IS NULL)
  AND (b.look_id IS NULL OR EXISTS (SELECT 1 FROM looks l WHERE l.id = b.look_id AND ${LIVE_LOOK} AND l.live_minutes > 0 AND l.live_price_cents > 0
                                     AND l.removed_at IS NULL AND l.held_at IS NULL AND l.hidden_at IS NULL AND l.left_at IS NULL AND l.deleted_at IS NULL))`;

/**
 * Requests whose look or artist can't be booked any more, declined as when it left sale: any that came in while it was
 * leaving (a payment finishing at that moment), or from before this was done. Run with the sweep (bookings.settleBookings).
 */
export async function declineUnbookable(stop: () => boolean = () => false) {
  const rows = await all<Waiting & { artist_ok: number }>(
    `SELECT b.id, b.payment_id, b.expert_id, b.user_id, b.starts_at,
            EXISTS (SELECT 1 FROM expert_profiles e JOIN users ua ON ua.id = e.user_id
                     WHERE e.user_id = b.expert_id AND e.live_enabled = 1 AND e.hidden_at IS NULL AND ua.suspended_at IS NULL) AS artist_ok
       FROM bookings b WHERE b.status = 'requested' AND NOT (${BOOKABLE_SQL})`,
  );
  for (const b of rows) {
    if (stop()) break;
    await declineOne(b, b.artist_ok ? "look" : "artist", true, null);
  }
}
