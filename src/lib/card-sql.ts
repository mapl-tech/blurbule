// Whether an artist's saved card can still be charged, in SQL, for queries that decide who can be booked (the user,
// 2026-12-15: when an artist's card expires or is removed, learners can't book new live sessions with them and they can't
// publish looks until they save a new one; what's already sold or booked stays as it is). A card works until the end of
// the month it expires ("MM/YY"), as payment-issues.cardExpiry reads it. No imports, so any query can use it.

/**
 * The artist has given their tax information on the current form (lib/tax.ts), which live sessions need (the user,
 * 2026-12-15: "Before first payout and live sessions"). `e`: the expert_profiles alias.
 */
export const TAX_GIVEN = (e = "e") => `EXISTS (SELECT 1 FROM tax_profiles tg WHERE tg.expert_id = ${e}.user_id AND tg.form = 'seller')`;

/** The artist's saved card works. `e`: the expert_profiles alias. */
export const CARD_WORKS = (e = "e") =>
  `(${e}.card_pm_id IS NOT NULL AND ${e}.card_last4 IS NOT NULL AND (${e}.card_exp IS NULL
     OR ('20' || substr(${e}.card_exp, 4, 2) || '-' || substr(${e}.card_exp, 1, 2)) >= substr(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 1, 7)))`;
