import "server-only";
import { one } from "./db";

// ---------------------------------------------------------------------------------------------
// The Verified badge (the user, 2026-12-12: "the video gets a verified badge once one person watches and completes the
// checklist with no complaint"; 2026-12-15: "only looks (video tutorials only) with completed checklist should get
// verified badge"). Earned by the video that's up now, once a learner who paid for it (and wasn't refunded) ticks every
// item on their checklist for that video and has complained about nothing: no problem report on that purchase, and no
// "Report it" about the tutorial. Only for a look sold as a video tutorial. A new video starts again. A later complaint
// from someone else leaves it on (2026-12-13), but our team can take it off for that video, and put it back
// (lib/admin-moderate.ts). Worked out from the checklists each time, so it can't drift from them; the admin pages
// explain the same rule in words (lib/admin-checklists.ts verifiedBadgeState). There is no team check of videos.
// ---------------------------------------------------------------------------------------------

/** A learner checklist (c) on a payment (p) that counts towards look l's badge. */
const COUNTS = `c.kind = 'video' AND p.kind = 'video' AND p.ref_id = l.id AND p.status = 'paid' AND p.refunded_cents = 0
  AND c.video_file = l.video_file AND c.items NOT LIKE '%"ticked":false%'
  AND NOT EXISTS (SELECT 1 FROM problem_reports pr WHERE pr.payment_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM reports rr WHERE rr.look_id = l.id AND rr.reporter_id = c.user_id)`;

/** SQL, for a look aliased `l`: whether its video has the Verified badge now. Doesn't check that it's published. */
export const BADGE_SQL = `(l.sell_tutorial = 1 AND l.video_file IS NOT NULL
  AND (l.badge_removed_at IS NULL OR l.badge_removed_video IS DISTINCT FROM l.video_file)
  AND EXISTS (SELECT 1 FROM learner_checks c JOIN payments p ON p.id = c.payment_id WHERE ${COUNTS}))`;

/** SQL, for a look aliased `l`: when its video earned the badge (the first checklist that counts), or NULL. */
export const BADGE_AT_SQL = `(SELECT MIN(c.created_at) FROM learner_checks c JOIN payments p ON p.id = c.payment_id WHERE ${COUNTS})`;

/** Whether a look's video has the Verified badge now, wherever it's shown: its page, its artist's page, the studio. */
export async function hasBadge(lookId: string): Promise<boolean> {
  return !!(await one<{ badge: number }>(`SELECT ${BADGE_SQL} AS badge FROM looks l WHERE l.id = ?`, lookId))?.badge;
}
