// ---------------------------------------------------------------------------------------------
// Reports that led to money moving are on the Cases tab, not the Reports tab (the user, 2026-12-13: "any thing under 'reports'
// that leads to refund or bank dispute moves into the appropriate location"). A learner's report on a sale their bank
// disputed is a bank dispute, open or not, and the dispute's ruling settles it (disputes.ts); one decided with a refund
// is a refund. A "Report it" report goes with the reporter's payment for the tutorial once it's dealt with: disputed, or
// refunded since they reported it. One still open stays here, since the tutorial itself may need seeing to. A bank
// inquiry that closed by itself (warning_closed) moved no money, so its report stays here too.
// ---------------------------------------------------------------------------------------------
export const PROBLEM_DISPUTED_SQL = (r: string) =>
  `EXISTS (SELECT 1 FROM disputes xd WHERE xd.payment_id = ${r}.payment_id AND xd.status != 'warning_closed')`;
export const PROBLEM_REFUNDED_SQL = (r: string) => `(${r}.status != 'open' AND ${r}.outcome = 'refunded')`;
/** SQL, true for a learner's report (problem_reports, aliased `r`) that's on the Cases tab now. */
export const PROBLEM_MOVED_SQL = (r = "r") => `(${PROBLEM_DISPUTED_SQL(r)} OR ${PROBLEM_REFUNDED_SQL(r)})`;
/**
 * The reporter's payment for the tutorial a "Report it" report (reports, aliased `r`) is about: the one their purchase
 * stands on, else one not refunded, else the latest. Not just the latest: one paid twice by mistake is later, and
 * refunded at once (payments.markPaid; logic audit, 2026-12-18).
 */
const REPORTER_PAYMENT = (r: string) =>
  `(SELECT xp.id FROM payments xp WHERE xp.user_id = ${r}.reporter_id AND xp.kind = 'video' AND xp.ref_id = ${r}.look_id
     AND xp.paid_at IS NOT NULL
     ORDER BY EXISTS (SELECT 1 FROM purchases xu WHERE xu.payment_id = xp.id) DESC, (xp.status = 'paid') DESC, xp.paid_at DESC LIMIT 1)`;
export const CONTENT_DISPUTED_SQL = (r: string) =>
  `(${r}.status != 'open' AND EXISTS (SELECT 1 FROM disputes xd WHERE xd.payment_id = ${REPORTER_PAYMENT(r)} AND xd.status != 'warning_closed'))`;
export const CONTENT_REFUNDED_SQL = (r: string) =>
  `(${r}.status != 'open' AND EXISTS (SELECT 1 FROM refunds xr WHERE xr.payment_id = ${REPORTER_PAYMENT(r)} AND xr.created_at >= ${r}.created_at))`;
export const CONTENT_MOVED_SQL = (r = "r") => `(${CONTENT_DISPUTED_SQL(r)} OR ${CONTENT_REFUNDED_SQL(r)})`;
