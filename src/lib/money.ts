// Fee rules (decided by the business):
// The platform takes 20% of the expert's price in total, split equally:
//   +10% platform fee added to what the learner pays,
//   -10% platform fee deducted from what the expert receives.
// Payment processing, the card processor's fee on each payment, is shared by both too (the user, 2026-12-11): half is
// built into the learner's price and half comes off what the expert receives, so the platform keeps its full 20%.
// Example: a $20.00 video → learner pays $22.57, expert receives $17.43, Stripe takes about $1.14, platform keeps $4.00.

export const LEARNER_FEE_RATE = 0.1;
export const EXPERT_FEE_RATE = 0.1;

/** A payment processor's published rate: a percentage of the payment plus a fixed amount. */
export type Processor = { name: string; percent: number; fixedCents: number };

/**
 * What payment processing costs: the processor's rate, a percentage plus a fixed amount, set per sale. Blurbule's Stripe
 * account is Canadian, paid out in US dollars to a Wise US account, so there's no currency conversion. Stripe Canada
 * charges 2.9% + 30¢, and 0.8% more for a card from outside Canada: prices count 3.7% + 30¢ for every card, as nearly all
 * learners' cards are (the user, 2026-12-15: half and half, as before). Add a processor's rate here when it's connected.
 */
export const PROCESSORS = {
  stripe: { name: "Stripe", percent: 0.037, fixedCents: 30 },
} satisfies Record<string, Processor>;
/** The processor payments go through now. */
export const PROCESSOR: Processor = PROCESSORS.stripe;

export type FeeBreakdown = {
  priceCents: number;
  userFeeCents: number;
  expertFeeCents: number;
  /** The learner's half of payment processing, built into their price. */
  userCardCents: number;
  /** The expert's half, taken off what they receive. */
  expertCardCents: number;
  totalCents: number;
  expertNetCents: number;
  /** Everything that isn't the expert's: both platform fees and the processing the processor then takes. */
  platformCents: number;
};

/**
 * A sale's fees. `taxCents`: the taxes added on top of it, all of them (GST/HST, a province's own, a registered artist's
 * own): the processor charges on those too, and its charge on them is shared the same way, half each, so Blurbule doesn't
 * pay it (the user, 2026-12-19: "work it out so we dont pay it"). Without them (prices shown before checkout), what a
 * sale with no taxes costs.
 */
export function splitFees(priceCents: number, processor: Processor = PROCESSOR, taxCents = 0): FeeBreakdown {
  if (!Number.isInteger(priceCents) || priceCents < 0) throw new Error("Price must be a whole number of cents");
  const userFeeCents = Math.round(priceCents * LEARNER_FEE_RATE);
  const expertFeeCents = Math.round(priceCents * EXPERT_FEE_RATE);
  // The processor charges on the whole amount the learner pays, taxes included, and that includes the learner's half of
  // its charge: card = percent × (price + platform fee + taxes + card / 2) + fixed, solved for card and rounded up.
  const { percent, fixedCents } = processor;
  const cardCents = priceCents > 0 ? Math.ceil((percent * (priceCents + userFeeCents + Math.max(0, taxCents)) + fixedCents) / (1 - percent / 2)) : 0;
  const userCardCents = Math.ceil(cardCents / 2);
  const expertCardCents = cardCents - userCardCents;
  const totalCents = priceCents + userFeeCents + userCardCents;
  const expertNetCents = priceCents - expertFeeCents - expertCardCents;
  return {
    priceCents,
    userFeeCents,
    expertFeeCents,
    userCardCents,
    expertCardCents,
    totalCents,
    expertNetCents,
    platformCents: totalCents - expertNetCents,
  };
}

/**
 * A sale's fees with its taxes (splitFees): the taxes are worked out on the learner's half of the card fee (lib/sales-tax.ts
 * learnerTax), and the card fee on the taxes, so both are worked out again until neither changes (each only grows, so it
 * settles, in a step or two). `taxOf` gives all the taxes on these fees, and what to keep of how they were worked out.
 */
export function splitFeesWithTax<T>(priceCents: number, taxOf: (f: FeeBreakdown) => { cents: number; detail: T }, processor: Processor = PROCESSOR) {
  let fees = splitFees(priceCents, processor);
  let tax = taxOf(fees);
  for (let i = 0; i < 8 && tax.cents > 0; i++) {
    const next = splitFees(priceCents, processor, tax.cents);
    if (next.userCardCents === fees.userCardCents && next.expertCardCents === fees.expertCardCents) break;
    fees = next;
    tax = taxOf(fees);
  }
  return { fees, tax: tax.detail, taxCents: tax.cents };
}

/**
 * What the processor charges on a payment of `totalCents`: its percentage, to the nearest cent, plus its fixed amount
 * ($2.38 on $56.19 with Stripe). It isn't given back when the payment is refunded, so whoever causes a refund (the user,
 * 2026-12-12: "anything that is the artist's fault") or cancels a live session pays it.
 */
export const processingFee = (totalCents: number, processor: Processor = PROCESSOR) =>
  totalCents > 0 ? Math.round(totalCents * processor.percent) + processor.fixedCents : 0;

/**
 * What Stripe charges when a learner's bank disputes a payment: $15, never given back, even when Blurbule wins (Stripe,
 * 2026). Answering costs $15 more, given back only on a win. Whoever our team rules was at fault owes what was lost.
 */
export const DISPUTE_FEE_CENTS = 1500;

/**
 * What paying `owedCents` by card costs, with Stripe's fee added on top so Blurbule receives all of it (the user,
 * 2026-12-12): what an artist's saved card is charged for what they owe (payments.settleTotal). $13.17 for $12.38.
 */
export const withCardFee = (owedCents: number) => Math.ceil((owedCents + PROCESSORS.stripe.fixedCents) / (1 - PROCESSORS.stripe.percent));

/**
 * A card charge for `cents` with the card fee on top and the tax `taxOn` works out from that card fee (the user,
 * 2026-12-19: the card fee taxed "where applicable"): taxOn is given the card fee and returns the tax due, on the card fee
 * alone or on the price and the card fee, as the caller decides. The card fee covers the processor's fee on the tax too,
 * and the total is never under `min`: what's added to reach it is card fee.
 */
export function cardTotal(cents: number, taxOn: (cardFee: number) => number, min = 0): { cardFee: number; tax: number; total: number } {
  const totalFor = (tax: number) => Math.max(min, withCardFee(cents + tax));
  let tax = taxOn(totalFor(0) - cents);
  const seen = new Set<number>();
  while (!seen.has(tax) && seen.size < 12) {
    seen.add(tax);
    const next = taxOn(totalFor(tax) - cents - tax);
    if (next === tax) return { cardFee: totalFor(tax) - cents - tax, tax, total: totalFor(tax) };
    tax = next;
  }
  // Rounding went back and forth by a cent: the bigger tax, so the card fee still covers the processor's fee on all of it.
  const big = Math.max(...seen);
  return { cardFee: totalFor(big) - cents - big, tax: big, total: totalFor(big) };
}

/**
 * The least Stripe can charge a card in US dollars, in cents. Look spots bought for the last few days of a cycle are
 * rounded up to it (the user, 2026-12-18: "make it 50c"), and so is a small debt an artist or learner chooses to pay by
 * card (payments.settleTotal). A small debt is never charged to an artist's card unasked: it comes off their next payouts.
 */
export const MIN_CARD_CHARGE_CENTS = 50;

export function formatUsd(cents: number): string {
  const text = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Math.abs(cents) / 100);
  // A real minus sign rather than a hyphen, the same as the totals built with signedUsd.
  return cents < 0 ? `−${text}` : text;
}

/** Parses "12", "12.5", "$12.50" into cents. Returns null if it isn't a valid amount. */
export function parseUsd(input: string): number | null {
  const cleaned = input.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(parseFloat(cleaned) * 100);
}

export const MIN_PRICE_CENTS = 100; // $1.00
export const MAX_PRICE_CENTS = 100_000; // $1,000.00
