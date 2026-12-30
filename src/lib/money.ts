// Fee rules (decided by the business; the user, 2026-12-24: "anything bought has 30% added on to it to account for
// Apple's commission, and any deductions for artist pay has a 20% cut instead of 10", on the website and in the app):
//   + a third added to the artist's price for what the learner pays (the user, 2026-12-24: "a 30$ tutorial will show as
//     40$", "A third added: $15 → $20, $20 → $26.67, $30 → $40"; it was a 10% platform fee), built into the price they see;
//     a tutorial's is then rounded up to the next whole dollar, as the iPhone app has to charge it (the user, 2026-12-28:
//     "the app and website prices should match exactly": $20 → $27; tutorialShownCents). A live session's isn't.
//   -20% platform fee deducted from what the expert receives (it was 10%).
// The learner's half of the card processing fee and any taxes are added at checkout, each its own line (the user,
// 2026-12-24: the card fee moves out of the price they see; it was built into it).
// Payment processing, the card processor's fee on each payment, is shared by both too (the user, 2026-12-11): half is
// built into the learner's price and half comes off what the expert receives, so the platform keeps its full 20%.
// Example: a $30.00 video → shown as $40.00; the learner pays $40.91 with the card fee, the expert receives $23.09,
// Stripe takes about $1.82, and Blurbule keeps $16.00. (Before 2026-12-24: $20.00 → $22.57, the expert $17.43.)

// With its extension: tests and tools load this file straight into Node, which needs it.
import { wholeDollarPriceAtLeast } from "./apple-prices.ts";

export const LEARNER_FEE_RATE = 1 / 3;
export const EXPERT_FEE_RATE = 0.2;

/**
 * A learner's payment as checkout, receipts and Stripe itemise it: what they bought, at the price they were shown, then
 * the card processing fee, before taxes. Since 2026-12-24 the price shown has a third added and the card fee is its own
 * line; a payment made before then keeps the lines it was sold with (the artist's price, then "Platform and processing
 * fees"), told apart by its fee's rate (10% then).
 */
export function itemised(p: { kind: string; price_cents: number; user_fee_cents: number; total_cents: number; tax_cents: number; tax_artist_cents: number }) {
  const beforeTax = p.total_cents - p.tax_cents - p.tax_artist_cents;
  // Only a tutorial or live session has a learner's added amount; a settlement's, spots' or check's fee is the card's.
  const shownWithFee = (p.kind === "video" || p.kind === "live") && atNewPrices(p.user_fee_cents, p.price_cents);
  const itemCents = shownWithFee ? p.price_cents + p.user_fee_cents : p.price_cents;
  return {
    itemCents,
    feeCents: Math.max(0, beforeTax - itemCents),
    feeLabel: shownWithFee ? "Card processing fee" : "Platform and processing fees",
    subtotalCents: Math.max(itemCents, beforeTax),
  };
}

/**
 * The rate a payment's fee was, as a whole percentage of its artist's price: payments keep their own fees, so one made
 * before the rates changed (10% each, until 2026-12-24) says what it paid.
 */
export const paidPercent = (feeCents: number, priceCents: number) => (priceCents > 0 ? Math.round((feeCents * 100) / priceCents) : 0);

/**
 * Whether a tutorial's or session's payment was made at the prices of 2026-12-24 (a third added for the learner): its
 * added amount is 33% of the artist's price, where before it was their 10% platform fee. Told apart halfway, at 20%, so
 * no rounding of either can be mistaken for the other.
 */
export const atNewPrices = (userFeeCents: number, priceCents: number) => paidPercent(userFeeCents, priceCents) >= 20;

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
  /** What learners see as the price: the artist's price with a third added (before the card fee and taxes). */
  shownCents: number;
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
 * sale with no taxes costs. `artistTaxCents`: for a tutorial rounded up to the next whole dollar, the taxes its sale would
 * have with a third added and not rounded up (splitFeesWithTax works them out), which the artist's half of the card fee
 * is on; otherwise the same as `taxCents`.
 */
/** The share of a price added for the learner and taken off for the artist: today's, or a payment's own (paidRates). */
export type FeeRates = { learner: number; expert: number };
export const FEE_RATES: FeeRates = { learner: LEARNER_FEE_RATE, expert: EXPERT_FEE_RATE };
/** The rates a payment was made at, from its own fees: worked out again with them, its fees come back to the cent. */
export const paidRates = (p: { price_cents: number; user_fee_cents: number; expert_fee_cents: number }): FeeRates =>
  p.price_cents > 0 ? { learner: p.user_fee_cents / p.price_cents, expert: p.expert_fee_cents / p.price_cents } : FEE_RATES;

/**
 * What a learner pays for a tutorial before the card fee and taxes, the same on the website and in the iPhone app: its
 * artist's price with a third added, rounded up to the next whole dollar, or above $200 to the next price on Apple's
 * list (apple-prices.wholeDollarPriceAtLeast; the user, 2026-12-28: "the app and website prices should match exactly").
 * $15 → $20, $20 → $27, $25 → $34, $1,000 → $1,400. The rounding is Blurbule's: the artist's 20% is of their own price.
 */
export const tutorialShownCents = (priceCents: number) =>
  priceCents > 0 ? wholeDollarPriceAtLeast(priceCents + Math.round(priceCents * LEARNER_FEE_RATE)) : 0;

/** The rates a tutorial sells at (splitFees): the learner's added amount as tutorialShownCents makes it, the artist's 20%. */
export const tutorialRates = (priceCents: number): FeeRates =>
  priceCents > 0 ? { learner: (tutorialShownCents(priceCents) - priceCents) / priceCents, expert: EXPERT_FEE_RATE } : FEE_RATES;

/** A tutorial's fees: splitFees at tutorialRates. */
export const tutorialFees = (priceCents: number, processor: Processor = PROCESSOR, taxCents = 0) =>
  splitFees(priceCents, processor, taxCents, tutorialRates(priceCents));

export function splitFees(priceCents: number, processor: Processor = PROCESSOR, taxCents = 0, rates: FeeRates = FEE_RATES, artistTaxCents = taxCents): FeeBreakdown {
  if (!Number.isInteger(priceCents) || priceCents < 0) throw new Error("Price must be a whole number of cents");
  const userFeeCents = Math.round(priceCents * rates.learner);
  const expertFeeCents = Math.round(priceCents * rates.expert);
  // The processor charges on the whole amount the learner pays, taxes included, and that includes the learner's half of
  // its charge: card = percent × (price + platform fee + taxes + card / 2) + fixed, solved for card and rounded up.
  const { percent, fixedCents } = processor;
  const card = (feeCents: number, tax: number) =>
    priceCents > 0 ? Math.ceil((percent * (priceCents + feeCents + Math.max(0, tax)) + fixedCents) / (1 - percent / 2)) : 0;
  const cardCents = card(userFeeCents, taxCents);
  const userCardCents = Math.ceil(cardCents / 2);
  // A tutorial's price rounded up to the next whole dollar (tutorialShownCents) doesn't touch the artist's pay: their half
  // of the card fee is what it'd be with a third added, with that sale's taxes (`artistTaxCents`), and the card fee on the
  // rounded-up part is Blurbule's (the user, 2026-12-28, the write-up approved: "The artist's pay doesn't change ... The
  // rounding goes into Blurbule's platform fee"). The learner pays half of the whole fee, as on any sale.
  const third = Math.round(priceCents * LEARNER_FEE_RATE);
  const artistCardCents = userFeeCents > third ? card(third, artistTaxCents) : cardCents;
  const expertCardCents = artistCardCents - Math.ceil(artistCardCents / 2);
  const totalCents = priceCents + userFeeCents + userCardCents;
  const expertNetCents = priceCents - expertFeeCents - expertCardCents;
  return {
    priceCents,
    shownCents: priceCents + userFeeCents,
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
export function splitFeesWithTax<T>(priceCents: number, taxOf: (f: FeeBreakdown) => { cents: number; detail: T }, processor: Processor = PROCESSOR, rates: FeeRates = FEE_RATES) {
  // A tutorial rounded up to the next whole dollar (tutorialRates): the artist's half of the card fee is on the sale as it'd
  // be with a third added, with its taxes then (splitFees), so the rounding doesn't touch their pay, taxed or not.
  const rounded = Math.round(priceCents * rates.learner) > Math.round(priceCents * LEARNER_FEE_RATE);
  const artistTaxCents = rounded ? settleTax(priceCents, taxOf, processor, { learner: LEARNER_FEE_RATE, expert: rates.expert }).taxCents : undefined;
  return settleTax(priceCents, taxOf, processor, rates, artistTaxCents);
}

/** splitFeesWithTax's working: the taxes and the card fee, worked out again until neither changes. */
function settleTax<T>(priceCents: number, taxOf: (f: FeeBreakdown) => { cents: number; detail: T }, processor: Processor, rates: FeeRates, artistTaxCents?: number) {
  let fees = splitFees(priceCents, processor, 0, rates, artistTaxCents ?? 0);
  let tax = taxOf(fees);
  for (let i = 0; i < 8 && tax.cents > 0; i++) {
    const next = splitFees(priceCents, processor, tax.cents, rates, artistTaxCents ?? tax.cents);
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
