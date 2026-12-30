import { EXPERT_FEE_RATE, tutorialShownCents } from "./money";
export { applePricePointAtLeast } from "./apple-prices";

// Tutorials bought in the iPhone app go through Apple (in-app purchase; the user, 2026-12-22). Apple keeps its commission
// of the price before taxes and adds any taxes itself, so there's no card fee on these. The price is the website's: the
// artist's price with a third added, rounded up to the next whole dollar (money.tutorialShownCents; the user, 2026-12-28:
// "the app and website prices should match exactly"). The website adds its card fee at checkout.
// The artist's pay is their price less the 20% platform fee (no card fee: there's no card), and waits until Apple pays
// Blurbule for the month it was sold in (lib/app-tutorials.ts).

/** What Apple keeps of an in-app purchase (Small Business Program). */
export const APPLE_COMMISSION = 0.15;

/**
 * A tutorial's price in the app, from its artist's price (`priceCents`): the website's, a third added and rounded up to
 * the next whole dollar on Apple's list (money.tutorialShownCents). $15 → $20, $20 → $27, $30 → $40. The artist gets
 * their price less 20%.
 */
export function appPrice(priceCents: number) {
  const totalCents = tutorialShownCents(priceCents);
  const expertNetCents = priceCents - Math.round(priceCents * EXPERT_FEE_RATE);
  return { totalCents, expertNetCents, appleCents: Math.round(totalCents * APPLE_COMMISSION) };
}
