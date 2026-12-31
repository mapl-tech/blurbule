// GST/HST that Blurbule charges (the user, 2026-12-15: Blurbule is run by MAPL TECH Inc., an Ontario corporation past
// the $30,000 small-supplier line, so it charges GST/HST from day one). Pure rules, no database: lib/payments.ts asks
// them when a learner checks out, and the admin's tax pages add them up.
//
// What's taxed, and at which rate, follows where the supply is made in Canada: a learner's home province for what
// Blurbule charges learners, and an artist's for what it charges artists. Outside Canada, nothing (a supply to someone
// who doesn't live in Canada isn't taxed in Canada). Rates are the federal GST (5%), or the HST where a province
// harmonised its sales tax with it. Quebec's QST and the provincial sales taxes of British Columbia, Saskatchewan and
// Manitoba are separate taxes with their own registrations, worked out the same way from the learner's billing address
// (PROVINCIAL_TAX, below).
//
// Blurbule charges none of it until MAPL TECH's GST/HST registration number is set (GST_HST_NUMBER): a business may only
// charge GST/HST with its number, which goes on every receipt. The same goes for each provincial tax and its number.

import { CA_PROVINCES, gstNumber } from "./tax-text";
import { cardTotal } from "./money";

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

/**
 * Quebec's QST and the provincial sales taxes of British Columbia, Saskatchewan and Manitoba (the user, 2026-12-18:
 * "calculate automatically based on billing address as with everyone"), for a learner whose billing address is there.
 * Each is a tax of its own, with its own registration and number, and Blurbule charges one only once MAPL TECH's number
 * for it is set (`setting`), as with GST/HST. What each covers follows the provinces' published rules as we read them,
 * for MAPL TECH's accountant to confirm before a number goes in:
 * - QST, 9.975%: on the same amounts as GST/HST, for tutorials and live sessions (Quebec's tax follows the federal
 *   rules; Revenu Québec, registration of distribution platforms outside Quebec).
 * - PST in British Columbia (7%) and Saskatchewan (6%), RST in Manitoba (7%): on tutorials only, on all the learner
 *   pays for one, as the platform that collects for its sellers (BC PST 142, Saskatchewan IN 2020-08, Manitoba
 *   Bulletin 064: streamed video is taxed there). A live lesson is a service these taxes don't cover. Manitoba may
 *   count a tutorial as education, which it doesn't tax: one for the accountant.
 * `pattern` is how a number of that kind is written, without spaces or dashes: a mistyped one charges nothing.
 */
export const PROVINCIAL_TAX = {
  QC: { name: "QST", rate: 0.09975, setting: "QST_NUMBER", tutorialsOnly: false, pattern: /^\d{10}TQ\d{4}$/ },
  BC: { name: "PST", rate: 0.07, setting: "BC_PST_NUMBER", tutorialsOnly: true, pattern: /^PST\d{8}$/ },
  SK: { name: "PST", rate: 0.06, setting: "SK_PST_NUMBER", tutorialsOnly: true, pattern: /^\d{5,10}$/ },
  MB: { name: "RST", rate: 0.07, setting: "MB_RST_NUMBER", tutorialsOnly: true, pattern: /^\d{6,9}$/ },
} as const satisfies Record<string, { name: "QST" | "PST" | "RST"; rate: number; setting: string; tutorialsOnly: boolean; pattern: RegExp }>;
type TaxedProvince = keyof typeof PROVINCIAL_TAX;
const hasProvincialTax = (province: string): province is TaxedProvince => Object.hasOwn(PROVINCIAL_TAX, province);

/** MAPL TECH's number for a province's own sales tax, as set, without spaces or dashes; null when unset or mistyped. */
function provincialNumberRaw(province: string) {
  if (!hasProvincialTax(province)) return null;
  const t = PROVINCIAL_TAX[province];
  const v = (process.env[t.setting] ?? "").replace(/[\s-]+/g, "").toUpperCase();
  return v && t.pattern.test(v) ? v : null;
}

/** That number written the usual way, for receipts: "1234567890 TQ 0001", "PST-1234-5678". */
export function provincialNumber(province: string) {
  const v = provincialNumberRaw(province);
  if (!v) return null;
  if (province === "QC") return `${v.slice(0, 10)} TQ ${v.slice(12)}`;
  if (province === "BC") return `PST-${v.slice(3, 7)}-${v.slice(7)}`;
  return v;
}

/** The provincial taxes whose setting is filled in but isn't a number of that kind, so nothing is charged: the admin's Tax reports page says so. */
export const provincialNumbersMistyped = () =>
  (Object.keys(PROVINCIAL_TAX) as TaxedProvince[]).filter((p) => !!process.env[PROVINCIAL_TAX[p].setting]?.trim() && !provincialNumberRaw(p));

/** Whether Blurbule charges any provincial sales tax yet (any number set): price notes then say so. */
export const chargesProvincialTax = () => (Object.keys(PROVINCIAL_TAX) as TaxedProvince[]).some((p) => !!provincialNumberRaw(p));

/** "QST (Quebec, 9.975%)", "PST (British Columbia, 7%)": a receipt line's name. */
export function provincialLabel(province: string, name?: string | null) {
  const t = hasProvincialTax(province) ? PROVINCIAL_TAX[province] : null;
  return t ? `${name ?? t.name} (${CA_PROVINCES[province] ?? province}, ${+(t.rate * 100).toFixed(3)}%)` : (name ?? "Provincial sales tax");
}

/** The provincial tax a learner in this province pays on this kind of purchase now, or null (none there, not for this, or no number yet). */
function provincialTaxFor(province: string, kind: "video" | "live") {
  if (!hasProvincialTax(province) || !provincialNumberRaw(province)) return null;
  const t = PROVINCIAL_TAX[province];
  return t.tutorialsOnly && kind !== "video" ? null : t;
}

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
 *   in Canada. Also an artist who hasn't said where they live yet: the careful choice, though since 2026-12-15 nothing
 *   of theirs is sold until they have (the user: "tutorials stop selling"; payments.TUTORIAL_ON_SALE_SQL).
 * - "none": an artist who lives in Canada and isn't registered (a small supplier): their price isn't taxed. The pasted
 *   advice said Blurbule taxes unregistered sellers "anywhere in the world"; that's the rule for goods and short-term
 *   stays, not digital products and services.
 * - "artist": an artist registered for GST/HST makes the sale and accounts for their own GST/HST. It's added on top of
 *   their price for learners in Canada, at the learner's rate (the user, 2026-12-15: option B; it used to be inside the
 *   price), shown on the receipt with their registration number, and passed to them with their payout, so they can
 *   remit it. Blurbule's fees are worked out on the price alone, never on it.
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
  /** A registered artist's own GST/HST, added on top of their price (option B) and passed to them with their payout. */
  artistCents: number;
  province: string;
  /** The GST/HST rate; 0 while Blurbule doesn't charge GST/HST. */
  rate: number;
  /** The province's own sales tax Blurbule adds too (PROVINCIAL_TAX), on `ptaxBaseCents`; 0 when none. */
  ptaxCents: number;
  ptaxBaseCents: number;
  ptaxName: "QST" | "PST" | "RST" | null;
  ptaxRate: number | null;
};

/**
 * GST/HST on a learner's payment, by the learner's home province. Blurbule's own charges to the learner (the service
 * fee, and the card processing fee, all of it theirs since 2026-12-31, charged whatever the way of paying, so not an
 * exempt card surcharge) are taxed for anyone living in Canada; the artist's price as priceTaxedBy says.
 */
export function learnerTax(
  learner: TaxPlace | null,
  seller: SellerTax,
  fees: { priceCents: number; userFeeCents: number; userCardCents: number },
  kind: "video" | "live",
): LearnerTax | null {
  if (!canadian(learner)) return null;
  const gst = chargesGstHst();
  const own = fees.userFeeCents + fees.userCardCents;
  const by = priceTaxedBy(seller);
  const base = own + (by === "blurbule" ? fees.priceCents : 0);
  const cents = gst ? taxIn(learner.province, own) + (by === "blurbule" ? taxIn(learner.province, fees.priceCents) : 0) : 0;
  // A registered artist's own, on top of their price (option B).
  const artistCents = gst && by === "artist" ? taxIn(learner.province, fees.priceCents) : 0;
  // The province's own tax: QST on what GST/HST is on; PST and RST on all a tutorial costs (PROVINCIAL_TAX).
  const pt = provincialTaxFor(learner.province, kind);
  const ptaxBaseCents = !pt ? 0 : pt.name === "QST" ? base : fees.priceCents + own;
  const ptaxCents = pt ? Math.round(ptaxBaseCents * pt.rate) : 0;
  if (cents <= 0 && artistCents <= 0 && ptaxCents <= 0) return null;
  return {
    cents,
    baseCents: gst ? base : 0,
    artistCents,
    province: learner.province,
    rate: gst ? GST_HST[learner.province].rate : 0,
    ptaxCents,
    ptaxBaseCents: ptaxCents > 0 ? ptaxBaseCents : 0,
    ptaxName: ptaxCents > 0 ? pt!.name : null,
    ptaxRate: ptaxCents > 0 ? pt!.rate : null,
  };
}

/**
 * GST/HST on what Blurbule charges an artist on a sale (its platform fee, and on a sale made before 2026-12-31 their half
 * of the card processing, which its stored columns say: payments.applyArtistFeeTax), when they live in Canada: their province's rate. None for an artist who lives elsewhere (a service exported), or who hasn't
 * given their tax information yet (it's worked out again when they do: lib/payments.ts).
 */
export function artistFeeTax(seller: SellerTax, fees: { expertFeeCents: number; expertCardCents: number }) {
  if (!chargesGstHst() || !seller || !canadian(seller.place)) return null;
  const base = fees.expertFeeCents + fees.expertCardCents;
  const cents = taxIn(seller.place.province, base);
  return cents > 0 ? { cents, baseCents: base, province: seller.place.province, rate: GST_HST[seller.place.province].rate } : null;
}

/**
 * GST/HST on a fee Blurbule charges an artist for a session they cancelled or didn't join (the user, 2026-12-15: "GST/HST
 * on artists' cancel fees"), when they live in Canada: their province's rate, added to the fee. None for an artist who
 * lives elsewhere (a service to someone outside Canada isn't taxed in Canada), as for the GST/HST on our fees above.
 */
export function artistChargeTax(seller: SellerTax, feeCents: number) {
  if (!chargesGstHst() || !seller || !canadian(seller.place) || feeCents <= 0) return null;
  const cents = taxIn(seller.place.province, feeCents);
  return cents > 0 ? { cents, province: seller.place.province, rate: GST_HST[seller.place.province].rate } : null;
}

/**
 * A charge to an artist's saved card for `cents`, with the card fee on top and, for an artist who lives in Canada, GST/HST
 * at their province's rate (artistChargeTax) on what it pays for and on its card fee (look spots, our team's check), or
 * on the card fee alone (`feeOnly`: what they owe already has the GST/HST on each fee in it) (the user, 2026-12-19: the
 * card fee taxed "where applicable"). The card fee covers the processor's fee on the tax too, and the charge is never
 * under `min`. `base`: what the tax is on.
 */
export function artistCardCharge(seller: SellerTax, cents: number, opts: { feeOnly?: boolean; min?: number } = {}) {
  const taxed = (cardFee: number) => (opts.feeOnly ? cardFee : cents + cardFee);
  const c = cardTotal(cents, (cardFee) => artistChargeTax(seller, taxed(cardFee))?.cents ?? 0, opts.min);
  const t = c.tax > 0 ? artistChargeTax(seller, taxed(c.cardFee)) : null;
  return { cardFee: c.cardFee, total: c.total, base: taxed(c.cardFee), tax: t ? { ...t, cents: c.tax } : null };
}

/**
 * The part of a registered artist's own GST/HST that goes back with a refund taking `reversedCents` of what's left of
 * their share of the sale (`shareLeftCents`, their GST/HST in it): all that's left of it when all of their share goes
 * back, else the same part of it.
 */
export const artistTaxInRefund = (artistTaxLeftCents: number, reversedCents: number, shareLeftCents: number) =>
  artistTaxLeftCents <= 0 || reversedCents <= 0
    ? 0
    : reversedCents >= shareLeftCents
      ? artistTaxLeftCents
      : Math.min(artistTaxLeftCents, Math.round((artistTaxLeftCents * reversedCents) / shareLeftCents));

/**
 * The provincial part (QST, PST or RST) of the tax a refund gives back (`taxBackCents`, a payment's sales tax being
 * `taxCents` with `ptaxCents` of it provincial): the same part, and all that's left of it with the last of the tax.
 */
export const ptaxInRefund = (p: { taxCents: number; ptaxCents: number; ptaxBackCents: number; taxLeftCents: number }, taxBackCents: number) =>
  p.ptaxCents <= 0 || taxBackCents <= 0
    ? 0
    : taxBackCents >= p.taxLeftCents
      ? Math.max(0, p.ptaxCents - p.ptaxBackCents)
      : Math.min(Math.max(0, p.ptaxCents - p.ptaxBackCents), Math.round((p.ptaxCents * taxBackCents) / p.taxCents));

/** The part of a payment's GST/HST that goes back with a refund of `refundCents` of its `totalCents`. */
export const taxInRefund = (taxCents: number, refundCents: number, totalCents: number) =>
  totalCents > 0 && taxCents > 0 ? Math.min(taxCents, Math.round((taxCents * refundCents) / totalCents)) : 0;

/** A learner's payment's own tax rates, as kept with it: GST/HST in basis points, and the province's own in millionths. */
export type PaidRates = { tax_rate_bp?: number | null; ptax_cents?: number | null; ptax_rate_ppm?: number | null };

const paidRates = (p: PaidRates) => ({
  gst: Math.max(0, Number(p.tax_rate_bp ?? 0)) / 10_000,
  ptax: Number(p.ptax_cents ?? 0) > 0 ? Math.max(0, Number(p.ptax_rate_ppm ?? 0)) / 1_000_000 : 0,
});

/**
 * Our sales tax on a fee of `feeCents` Blurbule keeps from a learner's payment when the rest goes back (a cancellation
 * fee, or the fees kept when nobody joined): at the rates the learner paid, GST/HST and the province's own, on all of
 * the fee, so it's the same for every learner whoever the artist is (the user, 2026-12-20: "yes" to every cancel keeping
 * the full tax on the fee Blurbule keeps, so Blurbule loses nothing; before, a learner whose artist charges their own
 * GST/HST, or isn't registered, lost only part of the tax Blurbule had charged on its own fees). The fee is Blurbule's,
 * so the tax on it is ours; a registered artist's own GST/HST all goes back, as they aren't paid. None outside Canada.
 */
export function taxOnFee(p: PaidRates, feeCents: number) {
  const r = paidRates(p);
  const gst = Math.round(feeCents * r.gst);
  const ptax = Math.round(feeCents * r.ptax);
  return { gst, ptax, total: gst + ptax };
}

/**
 * The same read back from what Blurbule keeps of a payment once the rest is refunded (`keptCents`, tax in it): the fee
 * before tax whose tax (taxOnFee) brings it to that, and the tax in it. The three always add up to `keptCents`.
 */
export function taxInKept(p: PaidRates, keptCents: number) {
  const r = paidRates(p);
  const near = Math.round(keptCents / (1 + r.gst + r.ptax));
  // The nearest, or one either side of it when the two taxes' roundings move it.
  const fee = [near, near - 1, near + 1].find((f) => f >= 0 && f + taxOnFee(p, f).total === keptCents) ?? near;
  const ptax = Math.min(Math.max(0, keptCents - fee), Math.round(fee * r.ptax));
  return { fee, gst: keptCents - fee - ptax, ptax };
}

/**
 * What a learner's receipt says about GST/HST, when any was charged: Blurbule's, and a registered artist's own added on
 * top of their price (Excise Tax Act 223: the tax, shown apart from the price, and the seller's name and registration
 * number). Null when none was.
 */
export function receiptTax(p: {
  total_cents: number;
  tax_cents: number;
  tax_province: string | null;
  tax_artist_cents: number;
  ptax_cents?: number | null;
  ptax_name?: string | null;
}) {
  if (!(p.tax_cents > 0) && !(p.tax_artist_cents > 0)) return null;
  const ptax = Math.max(0, Number(p.ptax_cents ?? 0));
  const number = gstHstNumber();
  // The province's own tax, with MAPL TECH's number for it (PROVINCIAL_TAX).
  const provincial = ptax > 0 && p.tax_province
    ? { cents: ptax, label: provincialLabel(p.tax_province, p.ptax_name), number: provincialNumber(p.tax_province), name: p.ptax_name ?? "Provincial sales tax" }
    : null;
  const numbers = [
    number ? `GST/HST registration number ${number}` : null,
    provincial?.number ? `${provincial.name} registration number ${provincial.number}` : null,
  ].filter(Boolean);
  return {
    beforeTaxCents: p.total_cents - p.tax_cents - p.tax_artist_cents,
    /** Blurbule's GST/HST alone. */
    taxCents: p.tax_cents - ptax,
    label: p.tax_province ? taxLabel(p.tax_province) : "GST/HST",
    provincial,
    seller: numbers.length ? `${SELLER_NAME}, ${numbers.join(", ")}` : SELLER_NAME,
    artistTaxCents: p.tax_artist_cents,
  };
}
