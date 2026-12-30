// Apple's US prices, which the iPhone app has to charge (In-App Purchase). The website charges the same (the user,
// 2026-12-28: "the app and website prices should match exactly"), so both work their prices out here. It imports
// nothing, so the site's forms can use it too (look-spot-rules.ts).

/**
 * The next price Apple allows at least `cents`, with its usual 99-cent endings, in the steps its pricing announcement
 * gives (Apple, December 2022: "every $0.10 up to $10, every $0.50 between $10 and $50, every $1 between $50 and $200,
 * every $5 between $200 and $1,000, and every $10 between $1,000 and $10,000"). Look spots and our team's check are
 * priced on it, never above $21. Tutorials were until 2026-12-28, and their App Store products are still recognised
 * (app-tutorials.centsOfTutorialProduct). Above $200 Apple's pricing table gives bigger steps than this announcement
 * (wholeDollarPriceAtLeast); nothing priced here comes near that.
 */
export function applePricePointAtLeast(cents: number): number {
  const step = (from: number, by: number) => Math.ceil((cents - from) / by) * by + from;
  if (cents <= 29) return 29;
  if (cents <= 999) return step(9, 10); // $0.29, $0.39, … $9.99
  if (cents <= 4999) return step(999, 50); // $10.49, $10.99, … $49.99
  if (cents <= 19_999) return step(4999, 100); // $50.99, $51.99, … $199.99
  if (cents <= 99_999) return step(19_999, 500); // $204.99, $209.99, … $999.99
  return step(99_999, 1000); // $1,009.99, $1,019.99, …
}

/**
 * The next whole-dollar price at least `cents` that Apple's pricing table lists for the US: every $1 up to $200, every
 * $5 up to $500, every $10 up to $1,000, then every $100 (the write-up the user approved, 2026-12-28). Tutorials are
 * priced on it, in the app and on the website alike. Every price it can make is checked against App Store Connect
 * before release.
 */
export function wholeDollarPriceAtLeast(cents: number): number {
  const dollars = Math.max(1, Math.ceil(cents / 100));
  const step = dollars <= 200 ? 1 : dollars <= 500 ? 5 : dollars <= 1000 ? 10 : 100;
  return Math.ceil(dollars / step) * step * 100;
}
