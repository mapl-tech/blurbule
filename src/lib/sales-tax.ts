// GST/HST that Blurbule charges (the user, 2026-12-15: Blurbule is run by MAPL TECH Inc., an Ontario corporation past
// the $30,000 small-supplier line, so it charges GST/HST from day one). Pure rules, no database: lib/payments.ts asks
// them when a learner checks out, and the admin's tax pages add them up.
//
// What's taxed, and at which rate, follows where the supply is made in Canada: a learner's home province for what
// Blurbule charges learners, and an artist's for what it charges artists. Outside Canada, nothing (a supply to someone
// who doesn't live in Canada isn't taxed in Canada). Rates are the federal GST (5%), or the HST where a province
// harmonised its sales tax with it. Quebec's QST and the provincial sales taxes of British Columbia, Saskatchewan and
// Manitoba are separate taxes with their own registrations: none is charged here (questions for MAPL TECH's accountant).
//
// Blurbule charges none of it until MAPL TECH's GST/HST registration number is set (GST_HST_NUMBER): a business may only
// charge GST/HST with its number, which goes on every receipt.

import { CA_PROVINCES, gstNumber } from "./tax-text";

/** The GST/HST rate in each province and territory, and which of the two it is. */
export const GST_HST: Record<string, { rate: number; name: "GST" | "HST" }> = {
  AB: { rate: 0.05, name: "GST" },
  BC: { rate: 0.05, name: "GST" },
  MB: { rate: 0.05, name: "GST" },
  NB: { rate: 0.15, name: "HST" },
  NL: { rate: 0.15, name: "HST" },
  // 15% until 31 March 2025, 14% since 1 April 2025.
  NS: { rate: 0.14, name: "HST" },
  NT: { rate: 0.05, name: "GST" },
  NU: { rate: 0.05, name: "GST" },
  ON: { rate: 0.13, name: "HST" },
  PE: { rate: 0.15, name: "HST" },
  QC: { rate: 0.05, name: "GST" },
  SK: { rate: 0.05, name: "GST" },
  YT: { rate: 0.05, name: "GST" },
};

/** Who sells, on a receipt and a credit note: the business and the name it trades under. */
export const SELLER_NAME = "MAPL TECH Inc. (Blurbule)";

/**
 * MAPL TECH Inc.'s GST/HST registration number (the user, 2026-12-15; set in GST_HST_NUMBER), for receipts, written the
 * usual way. Blurbule charges GST/HST only once it's set, and only a real number counts: a mistyped one would go on every receipt.
 */
export const gstHstNumber = () => gstNumber(process.env.GST_HST_NUMBER ?? "");
export const chargesGstHst = () => !!gstHstNumber();
/** GST_HST_NUMBER is set but isn't a GST/HST number, so nothing is charged: the admin's Tax reports page says so. */
export const gstHstNumberMistyped = () => !!process.env.GST_HST_NUMBER?.trim() && !gstHstNumber();

/** Where someone lives, for sales tax: a country (ISO code) and, in Canada, a province or territory. */
export type TaxPlace = { country: string; province: string | null };

/** In Canada, with a province we know. */
const canadian = (p: TaxPlace | null | undefined): p is TaxPlace & { province: string } =>
  !!p && p.country === "CA" && !!p.province && Object.hasOwn(GST_HST, p.province);

/** GST/HST on an amount in a province, to the nearest cent. */
export const taxIn = (province: string, cents: number) => Math.round(cents * (GST_HST[province]?.rate ?? 0));

/** "HST (Ontario, 13%)", "GST (Alberta, 5%)": a receipt line's name. */
export function taxLabel(province: string) {
  const t = GST_HST[province];
  return t ? `${t.name} (${CA_PROVINCES[province] ?? province}, ${+(t.rate * 100).toFixed(2)}%)` : "GST/HST";
}

/**
 * An artist, as their tax information has them (lib/tax.ts): where they live, and whether they're registered for
 * GST/HST. Null when they haven't given it yet.
 */
export type SellerTax = { place: TaxPlace; registered: boolean } | null;

/**
 * Whose supply the artist's price is, for GST/HST (research of 2026-12-15, Excise Tax Act 211.1 and 211.13(2), and the
 * CRA's digital economy pages):
 * - "blurbule": an artist who doesn't live in Canada and isn't registered for GST/HST. Blurbule, registered and
 *   running the platform, is treated as making the sale itself, so it charges GST/HST on the whole price to learners
 *   in Canada. Also an artist who hasn't said where they live yet (only a tutorial can be sold before they do): the
 *   careful choice until they have.
 * - "none": an artist who lives in Canada and isn't registered (a small supplier): their price isn't taxed. The pasted
 *   advice said Blurbule taxes unregistered sellers "anywhere in the world"; that's the rule for goods and short-term
 *   stays, not digital products and services.
 * - "artist": an artist registered for GST/HST makes the sale and accounts for their own GST/HST: their price includes
 *   it (lib/payments.ts shows it on the learner's receipt with their number), and they remit it.
 */
export type PriceTax = "blurbule" | "artist" | "none";
export function priceTaxedBy(seller: SellerTax): PriceTax {
  if (!seller) return "blurbule";
  if (seller.registered) return "artist";
  return seller.place.country === "CA" ? "none" : "blurbule";
}

/** What a learner pays in GST/HST on a payment, and on what: none outside Canada or before Blurbule is registered. */
export type LearnerTax = {
  /** The GST/HST Blurbule adds at checkout: on its own fees, and on the price when it's treated as the seller. */
  cents: number;
  /** What that's charged on. */
  baseCents: number;
  /** A registered artist's own GST/HST, already in their price (not added): for the receipt. */
  artistCents: number;
  province: string;
  rate: number;
};

/**
 * GST/HST on a learner's payment, by the learner's home province. Blurbule's own charges to the learner (the service
 * fee, and their share of the card processing, charged whatever the way of paying, so not an exempt card surcharge) are
 * taxed for anyone living in Canada; the artist's price as priceTaxedBy says.
 */
export function learnerTax(
  learner: TaxPlace | null,
  seller: SellerTax,
  fees: { priceCents: number; userFeeCents: number; userCardCents: number },
): LearnerTax | null {
  if (!chargesGstHst() || !canadian(learner)) return null;
  const own = fees.userFeeCents + fees.userCardCents;
  const by = priceTaxedBy(seller);
  const rate = GST_HST[learner.province].rate;
  const cents = taxIn(learner.province, own) + (by === "blurbule" ? taxIn(learner.province, fees.priceCents) : 0);
  // Already in a registered artist's price: the part of it that's their GST/HST.
  const artistCents = by === "artist" ? Math.round((fees.priceCents * rate) / (1 + rate)) : 0;
  if (cents <= 0 && artistCents <= 0) return null;
  return { cents, baseCents: own + (by === "blurbule" ? fees.priceCents : 0), artistCents, province: learner.province, rate };
}

/**
 * GST/HST on what Blurbule charges an artist on a sale (its service fee and their share of the card processing), when
 * they live in Canada: their province's rate. None for an artist who lives elsewhere (a service exported), or who hasn't
 * given their tax information yet (it's worked out again when they do: lib/payments.ts).
 */
export function artistFeeTax(seller: SellerTax, fees: { expertFeeCents: number; expertCardCents: number }) {
  if (!chargesGstHst() || !seller || !canadian(seller.place)) return null;
  const base = fees.expertFeeCents + fees.expertCardCents;
  const cents = taxIn(seller.place.province, base);
  return cents > 0 ? { cents, baseCents: base, province: seller.place.province, rate: GST_HST[seller.place.province].rate } : null;
}

/** The part of a payment's GST/HST that goes back with a refund of `refundCents` of its `totalCents`. */
export const taxInRefund = (taxCents: number, refundCents: number, totalCents: number) =>
  totalCents > 0 && taxCents > 0 ? Math.min(taxCents, Math.round((taxCents * refundCents) / totalCents)) : 0;

/**
 * What a learner's receipt says about GST/HST, when any was charged or is in a registered artist's price (Excise Tax Act
 * 223: the tax, shown apart from the price, and the seller's name and registration number): null when none was.
 */
export function receiptTax(p: { total_cents: number; tax_cents: number; tax_province: string | null; tax_artist_cents: number }) {
  if (!(p.tax_cents > 0) && !(p.tax_artist_cents > 0)) return null;
  const number = gstHstNumber();
  return {
    beforeTaxCents: p.total_cents - p.tax_cents,
    taxCents: p.tax_cents,
    label: p.tax_province ? taxLabel(p.tax_province) : "GST/HST",
    seller: number ? `${SELLER_NAME}, GST/HST registration number ${number}` : SELLER_NAME,
    artistTaxCents: p.tax_artist_cents,
  };
}
