// Whether an artist's saved card can still be charged, in SQL, for queries that decide who can be booked (the user,
// 2026-12-15, then 2026-12-31: without one that works, learners can't find the artist or anything they sell, LISTED; what's
// already sold or booked stays as it is). A card works until the end of the month it expires ("MM/YY"), as
// payment-issues.cardExpiry reads it. No imports, so any query can use it.

/**
 * The artist has given their tax information on the current form (lib/tax.ts). Until they have, learners can't find them
 * or anything they sell, and nothing is paid out (the user, 2026-12-15: "tutorials stop selling"; queries.VISIBLE).
 * `e`: the expert_profiles alias.
 */
export const TAX_GIVEN = (e = "e") => `EXISTS (SELECT 1 FROM tax_profiles tg WHERE tg.expert_id = ${e}.user_id AND tg.form = 'seller')`;

/**
 * A purchase whose payment the learner's bank took back in a dispute our team ruled theirs, while what they owe for it
 * isn't paid (the user, 2026-12-19: "Pause the learner's access until it's paid"): `payment`, the SQL for its payment's
 * id. The tutorial, or the session's recording, opens again once it's paid or our team writes it off.
 */
export const PAUSED_SQL = (payment: string) =>
  `EXISTS (SELECT 1 FROM learner_charges plc JOIN disputes pd ON pd.id = plc.dispute_id
            WHERE plc.payment_id = ${payment} AND plc.paid_at IS NULL AND pd.outcome = 'lost')`;

/** The artist's saved card works. `e`: the expert_profiles alias. */
export const CARD_WORKS = (e = "e") =>
  `(${e}.card_pm_id IS NOT NULL AND ${e}.card_last4 IS NOT NULL AND (${e}.card_exp IS NULL
     OR ('20' || substr(${e}.card_exp, 4, 2) || '-' || substr(${e}.card_exp, 1, 2)) >= substr(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 1, 7)))`;

/**
 * Learners can find the artist and buy from them: their tax information is in (TAX_GIVEN) and their card works
 * (CARD_WORKS). The card goes with the artist, not the look (the user, 2026-12-31: "the card is associated with the artist
 * not the look so once the card is done, the artist can be shown to learners on the deck", and "hide them when the card
 * expires"): they can publish without one, and learners see them once it's saved. `e`: the expert_profiles alias.
 */
export const LISTED = (e = "e") => `(${TAX_GIVEN(e)} AND ${CARD_WORKS(e)})`;
