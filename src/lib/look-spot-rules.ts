// Look spots (the user, 2026-12-15: "the looks should have 3 maximum free (tutorials and live sessions combined)"): the
// numbers, shared by the studio, the terms, the FAQ and the emails. How they're charged is in lib/look-spots.ts.

/**
 * Looks an artist can have free. A draft doesn't count (the user, 2026-12-19: "it should be free to save a draft"), and a
 * look taught both as a tutorial and live counts as 2 (the user, 2026-12-18: "it should count twice"; it counted once
 * before): DRAFT_SQL and LOOK_WEIGHT_SQL in lib/look-spots.ts.
 */
export const FREE_LOOKS = 3;

/**
 * What each look above FREE_LOOKS costs, in US cents, a month (the user, 2026-12-19: "make each extra look spot 99c not
 * 25c", "update everywhere"; it was $0.25 from 2026-12-12), with 30% added (the user, 2026-12-24: "anything bought has 30%
 * added on to it to account for Apple's commission", on the website and in the app alike): $1.29. Spots last a calendar month
 * and renew on the same date each month (the user, 2026-12-18: "the renewal should be every calendar month not 28days (e.g
 * Feb 14 to Mar 14)"; it was every 28 days): lib/look-spots.ts monthEnd. They aren't refunded, used or not (the user,
 * 2026-12-18: "artist cant get refund on look spot they did not use, only cancel to prevent renewal").
 */
// With its extension: tests and tools load this file straight into Node, which needs it. It imports nothing either.
import { applePricePointAtLeast } from "./apple-prices.ts";

export const SPOT_CENTS = 129;

/**
 * Bundles of look spots, each a month's price (the user, 2026-12-18: "allow them to make bulk spot purchases to save money,
 * like bundle of 3,5,10"; the prices, 2026-12-19). Any number of spots, bought or renewed, costs the cheapest mix of
 * bundles and single spots, and never more than a bigger number would (spotsMonthCents). With spots at 99 cents (the
 * user, 2026-12-19) they save about what they did at 25 cents (3 for $0.70, 5 for $1.10, 10 for $2.00): PROPOSED,
 * waiting for the user's yes.
 */
export const SPOT_BUNDLES: readonly { spots: number; cents: number }[] = [
  // 3 for $2.79, 5 for $4.39 and 10 for $7.99 (2026-12-19), each with 30% added (the user, 2026-12-24). These cents are
  // what the mix is worked out with; what any number costs is that mix rounded up to a price Apple allows
  // (spotsMonthCents: these three cost $3.69, $5.79 and $10.49; the user, 2026-12-28).
  { spots: 3, cents: 363 },
  { spots: 5, cents: 571 },
  { spots: 10, cents: 1039 },
];

/**
 * What `n` look spots cost for a whole month, in cents: the cheapest mix of SPOT_BUNDLES and single spots (SPOT_CENTS),
 * never more than more spots would cost, rounded up to the next price Apple allows, so the website and the app's
 * "Room for N more looks" cost the same (the user, 2026-12-28: "the app and website prices should match exactly").
 * 3 for $3.69, 5 for $5.79, 10 for $10.49; 2 for $2.59, 13 for $14.49.
 */
export function spotsMonthCents(n: number): number {
  return n <= 0 ? 0 : applePricePointAtLeast(spotsMixCents(n));
}

/** The cheapest mix of SPOT_BUNDLES and single spots for `n` look spots, and never more than more spots would cost: before spotsMonthCents rounds it. */
function spotsMixCents(n: number): number {
  if (n <= 0) return 0;
  const best = [0];
  const top = n + Math.max(...SPOT_BUNDLES.map((b) => b.spots));
  for (let m = 1; m <= top; m++) {
    let c = best[m - 1] + SPOT_CENTS;
    for (const b of SPOT_BUNDLES) if (b.spots <= m) c = Math.min(c, best[m - b.spots] + b.cents);
    best.push(c);
  }
  return Math.min(...best.slice(n));
}

/** "$2.79": a price in words, without lib/money.ts (this file imports only apple-prices.ts, so forms can use it). */
const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** A look spot's price in words: "$1.29". */
export const SPOT_PRICE_WORDS = usd(SPOT_CENTS);

/** The bundles in words, at what they cost (spotsMonthCents): "3 for $3.69, 5 for $5.79 and 10 for $10.49". */
export const SPOT_BUNDLE_WORDS = SPOT_BUNDLES.map((b, i) => `${i === SPOT_BUNDLES.length - 1 ? "and " : ""}${b.spots} for ${usd(spotsMonthCents(b.spots))}`)
  .join(", ")
  .replace(/, and /, " and ");

/** The reminder before a renewal, this many days before it (the user, 2026-12-12). */
export const SPOT_REMIND_DAYS = 3;

/** The most spots bought at once: more can be bought again straight after. */
export const SPOTS_MAX_BUY = 20;

/** "1 look", "2 looks". */
export const looksWords = (n: number) => `${n} look${n === 1 ? "" : "s"}`;
