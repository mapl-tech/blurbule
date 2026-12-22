import "server-only";
import { one } from "./db";

// ---------------------------------------------------------------------------------------------
// The Verified badge (the user, 2026-12-12: "the video gets a verified badge once one person watches and completes the
// checklist with no complaint"; 2026-12-15: "only looks (video tutorials only) with completed checklist should get
// verified badge"). Earned by the video that's up now, once a learner who paid for it (and wasn't refunded) ticks every
// item on their checklist for that video and has complained about nothing: no problem report on that purchase, and no
// "Report it" about the tutorial. Only for a look sold as a video tutorial. A new video starts again. A later complaint
// from someone else leaves it on (2026-12-13), but our team can take it off for that video, and put it back
// (lib/admin-moderate.ts). Or earned by our team's check of that video, which its artist paid for (the user, 2026-12-17:
// the look verification, now $1.99 gives "the same Verified badge"; lib/look-checks.ts). Once the artist has paid for a check,
// only our check can give it the badge, until it's done ("if an artist paid for verification it will sit in our queue
// until we get to it. here, a learner's checklist completion will not earn the badge, just our verification check
// will"). Worked out from the checklists and checks each time, so it can't drift from them; the admin pages explain the
// same rule in words (lib/admin-checklists.ts verifiedBadgeState).
// ---------------------------------------------------------------------------------------------

/** SQL, for a dispute aliased `d`: one that counts against a purchase, as any complaint does: all but one Blurbule won. */
export const DISPUTE_AGAINST_SQL = (d = "d") => `(${d}.outcome IS DISTINCT FROM 'won' AND ${d}.status != 'warning_closed')`;

/**
 * A learner checklist (c) on a payment (p) that counts towards look l's badge. A bank dispute about the purchase is a
 * complaint too, and the money may go back to the learner though the payment still reads 'paid' (lib/disputes.ts never
 * changes it; logic audit, 2026-12-18), until Blurbule wins it (the user, 2026-12-18: "if we won the verified badge is
 * valid"), or the bank closes its inquiry without taking the money.
 */
const COUNTS = `c.kind = 'video' AND p.kind = 'video' AND p.ref_id = l.id AND p.status = 'paid' AND p.refunded_cents = 0
  AND c.video_file = l.video_file AND c.items NOT LIKE '%"ticked":false%'
  AND NOT EXISTS (SELECT 1 FROM problem_reports pr WHERE pr.payment_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM reports rr WHERE rr.look_id = l.id AND rr.reporter_id = c.user_id)
  AND NOT EXISTS (SELECT 1 FROM disputes dd WHERE dd.payment_id = p.id AND ${DISPUTE_AGAINST_SQL("dd")})`;

/** Our team's check (k) that passed the video that's up now on look l. */
const PASSED = "k.look_id = l.id AND k.status = 'passed' AND k.video_file = l.video_file";

/**
 * A check of look l its artist paid for (or is paying for) that our team hasn't passed yet: with our team, or back with
 * the artist to change. While there's one, learners' checklists don't give the look's video the badge: our check does.
 */
export const OPEN_CHECK_SQL = "EXISTS (SELECT 1 FROM look_checks ko WHERE ko.look_id = l.id AND ko.status IN ('pending','waiting','changes'))";

/** SQL, for a look aliased `l`: whether its video has the Verified badge now. Doesn't check that it's published. */
export const BADGE_SQL = `(l.sell_tutorial = 1 AND l.video_file IS NOT NULL
  AND (l.badge_removed_at IS NULL OR l.badge_removed_video IS DISTINCT FROM l.video_file)
  AND (EXISTS (SELECT 1 FROM look_checks k WHERE ${PASSED})
    OR (NOT ${OPEN_CHECK_SQL} AND EXISTS (SELECT 1 FROM learner_checks c JOIN payments p ON p.id = c.payment_id WHERE ${COUNTS}))))`;

/**
 * SQL, for a look aliased `l`: when its video earned the badge, or NULL: our check that passed it, else (with no check of
 * it open) the first learner's checklist that counts.
 */
export const BADGE_AT_SQL = `CASE WHEN EXISTS (SELECT 1 FROM look_checks k WHERE ${PASSED}) THEN (SELECT MIN(k.checked_at) FROM look_checks k WHERE ${PASSED})
  WHEN ${OPEN_CHECK_SQL} THEN NULL
  ELSE (SELECT MIN(c.created_at) FROM learner_checks c JOIN payments p ON p.id = c.payment_id WHERE ${COUNTS}) END`;

/** Whether a look's video has the Verified badge now, wherever it's shown: its page, its artist's page, the studio. */
export async function hasBadge(lookId: string): Promise<boolean> {
  return !!(await one<{ badge: number }>(`SELECT ${BADGE_SQL} AS badge FROM looks l WHERE l.id = ?`, lookId))?.badge;
}
