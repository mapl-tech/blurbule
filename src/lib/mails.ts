import "server-only";
import { all, one } from "./db";
import { sendEmail } from "./email";
import { formatUsd, itemised } from "./money";
import { orderNumber } from "./order-number";
import { receiptTax, SELLER_NAME, gstHstNumber, provincialLabel, provincialNumber, taxLabel } from "./sales-tax";
import { artistTaxNumberFor } from "./tax";
import { siteOrigin } from "./site";
import { formatInZone } from "./zones";
import { CONTACT_EMAIL, inboxFor, ORDERS_EMAIL, CONTACT_TOPICS, describeBrowser, type ContactTopic } from "./contact";
import { CONFIRM_HOURS, CUTOFF_HOURS, JOIN_EARLY_MINUTES, JOIN_GRACE_MINUTES, REPORT_HOURS, learnerFeeWords, lengthWords } from "./booking-rules";
import { FREE_LOOKS, looksWords } from "./look-spot-rules";

// The emails that follow something happening: receipts, refunds, booking notices and Contact us messages. Each is
// sent after the page has answered; a failure is logged and never stops what triggered it.

/** "Tue, Dec 8, 10:00 AM EST": when a session is, in the reader's own time zone. */
export const sessionTime = (iso: string, timezone: string) =>
  formatInZone(iso, timezone, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

const longDay = (iso: string, timezone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "long", day: "numeric", year: "numeric" }).format(new Date(iso));

async function origin() {
  try {
    return await siteOrigin();
  } catch {
    return (process.env.SITE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  }
}

type Person = { email: string; display_name: string; timezone: string };
const person = async (id: string) => await one<Person>("SELECT email, display_name, timezone FROM users WHERE id = ? AND password_hash != 'deleted'", id);
/** The payment a booking was paid with. */
const paymentOf = async (bookingId: string) => (await one<{ id: string | null }>("SELECT payment_id AS id FROM bookings WHERE id = ?", bookingId))?.id;
/** A learner's cancellation fees in words, by the prices their session was paid at (booking-rules.learnerFeeWords). */
const feeWordsOf = async (bookingId: string) =>
  learnerFeeWords(await one<{ user_fee_cents: number; price_cents: number }>(
    "SELECT p.user_fee_cents, p.price_cents FROM bookings b JOIN payments p ON p.id = b.payment_id WHERE b.id = ?",
    bookingId,
  ));
/** Someone's first and last name, for a receipt or a credit note made out to them. */
const fullName = async (id: string) => (await one<{ name: string }>("SELECT name FROM users WHERE id = ?", id))?.name || "you";

/**
 * The GST/HST in what an artist paid towards what they owed (a 'settle' payment), for its receipt: the GST/HST lines of
 * the fees it paid off (payments.chargeArtistFee). What they owe is paid off oldest first, so a payment of all they owed
 * paid off the newest of their debts from before it (payments.artistDebtItems, as it read then). Read from the ledger,
 * which the tax reports count, so it's never kept on the payment as well. Null when there was none.
 */
async function taxInSettlement(p: { user_id: string; price_cents: number; created_at: string }) {
  const rows = await all<{ amount_cents: number; charge_key: string | null; tax_province: string | null }>(
    `SELECT l.amount_cents, l.charge_key, l.tax_province FROM ledger l LEFT JOIN payments lp ON lp.id = l.payment_id
      WHERE l.expert_id = ? AND l.amount_cents < 0 AND l.created_at <= ?
        AND (l.type = 'charge' OR (l.type = 'reversal' AND lp.transfer_ref IS NOT NULL AND lp.transfer_ref != 'none'))
      ORDER BY l.created_at DESC, l.seq DESC`,
    p.user_id, p.created_at,
  );
  let left = p.price_cents;
  let cents = 0;
  const provinces = new Set<string | null>();
  for (const r of rows) {
    if (left <= 0) break;
    const part = Math.min(-r.amount_cents, left);
    if (r.charge_key?.startsWith("gst-charge:")) {
      cents += part;
      provinces.add(r.tax_province);
    }
    left -= part;
  }
  if (cents <= 0) return null;
  const [only] = provinces;
  return { cents, label: provinces.size === 1 && only ? taxLabel(only) : "GST/HST" };
}

/**
 * A refund that gave GST/HST back is also a credit note (Excise Tax Act 232(3)): the email says so, with what a credit note
 * has to show (who it's from and their GST/HST number, who it's to, the date, the amount and the tax). Nothing for a
 * refund without GST/HST in it. A session's refund that kept a fee (a cancellation, or the fees kept when nobody joined;
 * payments.keptFeeTax) credits all the tax the learner paid, and the fee kept has our tax in it at the same rates (the
 * user, 2026-12-20): it says both.
 */
async function creditNote(paymentId: string | null | undefined, timezone: string): Promise<string[]> {
  if (!paymentId) return [];
  const r = await one<{
    amount_cents: number; tax_cents: number; artist_tax_cents: number; created_at: string; tax_province: string | null; user_id: string; artist: string | null;
    expert_id: string; ptax_cents: number; ptax_name: string | null; admin_id: string | null; kind: string; total_cents: number; refunded_cents: number;
    paid_tax: number; paid_ptax: number; paid_artist_tax: number; back_tax: number; back_ptax: number;
  }>(
    `SELECT r.amount_cents, r.tax_cents, r.artist_tax_cents, r.created_at, p.tax_province, p.user_id, u.display_name AS artist, p.expert_id,
            r.ptax_cents, p.ptax_name, r.admin_id, p.kind, p.total_cents, p.refunded_cents, p.tax_cents AS paid_tax, p.ptax_cents AS paid_ptax,
            p.tax_artist_cents AS paid_artist_tax,
            (SELECT COALESCE(SUM(x.tax_cents), 0) FROM refunds x WHERE x.payment_id = p.id) AS back_tax,
            (SELECT COALESCE(SUM(x.ptax_cents), 0) FROM refunds x WHERE x.payment_id = p.id) AS back_ptax
       FROM refunds r JOIN payments p ON p.id = r.payment_id LEFT JOIN users u ON u.id = p.expert_id
      WHERE r.payment_id = ? ORDER BY r.created_at DESC LIMIT 1`,
    paymentId,
  );
  if (!r) return [];
  const feeKept = r.kind === "live" && !r.admin_id && Number(r.refunded_cents) > 0 && Number(r.refunded_cents) < Number(r.total_cents);
  if (feeKept && (Number(r.paid_tax) > 0 || Number(r.paid_artist_tax) > 0)) return feeKeptNote(r, paymentId, timezone);
  if (!(r.tax_cents > 0 || r.artist_tax_cents > 0)) return [];
  const number = gstHstNumber();
  const label = r.tax_province ? taxLabel(r.tax_province) : "GST/HST";
  // The artist's number as it was at the sale, not as it is now (tax.artistTaxNumberFor).
  const artistNumber = r.artist_tax_cents > 0 ? await artistTaxNumberFor({ id: paymentId, expert_id: r.expert_id }) : null;
  // A registered artist's own GST/HST goes back with their share (option B): theirs, with their number, then ours.
  // Our tax that went back: GST/HST, then the province's own (QST, PST or RST), with its number (sales-tax.PROVINCIAL_TAX).
  const ptax = Math.max(0, Number(r.ptax_cents ?? 0));
  const gst = r.tax_cents - ptax;
  const pNumber = ptax > 0 && r.tax_province ? provincialNumber(r.tax_province) : null;
  const parts = [
    ...(r.artist_tax_cents > 0 ? [`${formatUsd(r.artist_tax_cents)} of ${r.artist ?? "the artist"}’s ${label}${artistNumber ? ` (registration number ${artistNumber})` : ""}`] : []),
    ...(gst > 0 ? [`${formatUsd(gst)} of ${r.artist_tax_cents > 0 ? "our " : ""}${label}`] : []),
    ...(ptax > 0 && r.tax_province ? [`${formatUsd(ptax)} of ${provincialLabel(r.tax_province, r.ptax_name)}`] : []),
  ];
  const numbers = [number ? `GST/HST registration number ${number}` : null, pNumber ? `${r.ptax_name ?? "QST"} registration number ${pNumber}` : null].filter(Boolean);
  return [
    [
      `Credit note for order ${orderNumber(paymentId)}, from ${SELLER_NAME}${numbers.length ? `, ${numbers.join(", ")}` : ""}, to ${await fullName(r.user_id)}, on ${longDay(r.created_at, timezone)}`,
      `Refunded: ${formatUsd(r.amount_cents)}, including ${parts.join(" and ")}`,
    ].join("\n"),
  ];
}

/**
 * creditNote for a session's refund that kept a fee: credited, all the tax the learner paid (a registered artist's own
 * with their number, then ours, then the province's own); kept, the fee, with our tax in it.
 */
async function feeKeptNote(
  r: {
    amount_cents: number; created_at: string; tax_province: string | null; user_id: string; artist: string | null; expert_id: string; ptax_name: string | null;
    total_cents: number; refunded_cents: number; paid_tax: number; paid_ptax: number; paid_artist_tax: number; back_tax: number; back_ptax: number;
  },
  paymentId: string,
  timezone: string,
): Promise<string[]> {
  const number = gstHstNumber();
  const label = r.tax_province ? taxLabel(r.tax_province) : "GST/HST";
  const artistTax = Number(r.paid_artist_tax);
  const paidPtax = Number(r.paid_ptax);
  const paidGst = Number(r.paid_tax) - paidPtax;
  const artistNumber = artistTax > 0 ? await artistTaxNumberFor({ id: paymentId, expert_id: r.expert_id }) : null;
  const pNumber = paidPtax > 0 && r.tax_province ? provincialNumber(r.tax_province) : null;
  const ours = `${artistTax > 0 ? "our " : ""}${label}`;
  const provincial = r.tax_province ? provincialLabel(r.tax_province, r.ptax_name) : "provincial sales tax";
  // Ours in what's kept: all we charged, less what went back (less than none can go back: payments.keptFeeTax).
  const keptPtax = paidPtax - Number(r.back_ptax);
  const keptGst = paidGst - (Number(r.back_tax) - Number(r.back_ptax));
  const credited = [
    ...(artistTax > 0 ? [`${formatUsd(artistTax)} of ${r.artist ?? "the artist"}’s ${label}${artistNumber ? ` (registration number ${artistNumber})` : ""}`] : []),
    ...(paidGst > 0 ? [`${formatUsd(paidGst)} of ${ours}`] : []),
    ...(paidPtax > 0 ? [`${formatUsd(paidPtax)} of ${provincial}`] : []),
  ];
  const keptTax = [...(keptGst > 0 ? [`${formatUsd(keptGst)} of ${ours}`] : []), ...(keptPtax > 0 ? [`${formatUsd(keptPtax)} of ${provincial}`] : [])];
  const numbers = [number ? `GST/HST registration number ${number}` : null, pNumber ? `${r.ptax_name ?? "QST"} registration number ${pNumber}` : null].filter(Boolean);
  return [
    [
      `Credit note for order ${orderNumber(paymentId)}, from ${SELLER_NAME}${numbers.length ? `, ${numbers.join(", ")}` : ""}, to ${await fullName(r.user_id)}, on ${longDay(r.created_at, timezone)}`,
      `Refunded: ${formatUsd(r.amount_cents)}, crediting all the tax you paid: ${credited.join(" and ")}`,
      `Kept: ${formatUsd(Number(r.total_cents) - Number(r.refunded_cents))}${keptTax.length ? `, with ${keptTax.join(" and ")} in it` : ""}`,
    ].join("\n"),
  ];
}

/** The learner's receipt once a payment goes through: for a tutorial, or for a live session they booked. */
export async function mailReceipt(paymentId: string) {
  const p = await one<{
    user_id: string; expert_id: string; kind: "video" | "live" | "settle"; ref_id: string; total_cents: number; paid_at: string; instant_access_at: string | null;
    authorized_at: string | null; settle_side: string | null; provider_ref: string | null; tax_cents: number; tax_province: string | null;
    tax_artist_cents: number; price_cents: number; user_fee_cents: number; created_at: string; ptax_cents: number; ptax_name: string | null;
  }>(
    `SELECT user_id, expert_id, kind, ref_id, total_cents, paid_at, instant_access_at, authorized_at, settle_side, provider_ref, tax_cents,
            tax_province, tax_artist_cents, price_cents, user_fee_cents, created_at, ptax_cents, ptax_name FROM payments WHERE id = ? AND status = 'paid'`,
    paymentId,
  );
  const learner = p && await person(p.user_id);
  const artist = p && await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", p.expert_id);
  if (!p || !learner || !artist) return;
  const site = await origin();
  // GST/HST, when any was charged (lib/sales-tax.ts): apart from the price, with who sold it and their number.
  const tax = receiptTax(p);
  // The artist's number as it was at the sale (tax.artistTaxNumberFor), on a receipt sent again later too.
  const artistGst = tax?.artistTaxCents ? await artistTaxNumberFor({ id: paymentId, expert_id: p.expert_id }) : null;
  const buyer = tax ? await fullName(p.user_id) : "";
  // Itemised as checkout and the Payments page itemise it (learner-payments.costLines; the user, 2026-12-19: "yes"): the
  // price, the platform and processing fees, a subtotal and the taxes; or what they owed and the card fee.
  const fees = Math.max(0, p.total_cents - p.tax_cents - p.tax_artist_cents - p.price_cents);
  const lines = [
    ...(p.kind === "settle"
      ? [`What you owed Blurbule: ${formatUsd(p.price_cents)}`, ...(fees > 0 ? [`Card processing fee: ${formatUsd(fees)}`] : [])]
      : [
          `${p.kind === "video" ? "Tutorial" : "Live session"}: ${formatUsd(itemised(p).itemCents)}`,
          ...(itemised(p).feeCents > 0 ? [`${itemised(p).feeLabel}: ${formatUsd(itemised(p).feeCents)}`] : []),
          ...(tax ? [`Subtotal: ${formatUsd(itemised(p).subtotalCents)}`] : []),
        ]),
    ...(tax
      ? [
          // A registered artist's own GST/HST on their price (option B), then ours on our fees.
          ...(tax.artistTaxCents > 0 ? [`${artist.name}’s ${tax.label}: ${formatUsd(tax.artistTaxCents)}${artistGst ? ` (registration number ${artistGst})` : ""}`] : []),
          ...(tax.taxCents > 0 ? [`${tax.label}: ${formatUsd(tax.taxCents)}`] : []),
          // The province's own: QST, PST or RST (sales-tax.PROVINCIAL_TAX).
          ...(tax.provincial ? [`${tax.provincial.label}: ${formatUsd(tax.provincial.cents)}`] : []),
        ]
      : []),
    `Total paid: ${formatUsd(p.total_cents)}`,
    // How and when it was paid, on every receipt (the user, 2026-12-15: the payment terms a receipt of $500 or more needs).
    `Paid in full by card on ${longDay(p.paid_at, learner.timezone)}`,
    ...(tax
      ? [
          tax.artistTaxCents > 0
            ? `${artist.name} sells the ${p.kind === "video" ? "tutorial" : "session"} and charges their own GST/HST. Our fees are charged by ${tax.seller}, to ${buyer}`
            : `Sold by ${tax.seller}, to ${buyer}`,
        ]
      : []),
    `Order number: ${orderNumber(paymentId)}`,
  ].join("\n");

  if (p.kind === "settle") {
    // What someone owed Blurbule, paid: a learner after a bank dispute, an artist to delete their artist profile
    // (payments.createSettlement), or an artist's saved card charged for it (chargeArtistCard), which is no step to deleting.
    const learnerSide = p.settle_side === "learner";
    const cardOnFile = p.provider_ref === "card-on-file";
    // An artist's, with GST/HST on fees in it (payments.chargeArtistFee): shown as their other receipts show it (look
    // spots, our team's check), with Blurbule's registration number and who it's to (logic audit 2026-12-18).
    const owedTax = learnerSide ? null : await taxInSettlement(p);
    // And GST/HST on the card fee for an artist in Canada (payments.settleCharge; the user, 2026-12-19), kept on the payment.
    const cardTax = learnerSide ? 0 : p.tax_cents;
    const number = gstHstNumber();
    const settled = owedTax || cardTax > 0
      ? [
          ...(owedTax
            ? [`What you owed Blurbule, before tax: ${formatUsd(p.price_cents - owedTax.cents)}`, `${owedTax.label}: ${formatUsd(owedTax.cents)}`]
            : [`What you owed Blurbule: ${formatUsd(p.price_cents)}`]),
          `Card processing fee: ${formatUsd(p.total_cents - p.price_cents - cardTax)}`,
          ...(cardTax > 0 ? [`${p.tax_province ? taxLabel(p.tax_province) : "GST/HST"} on the card processing fee: ${formatUsd(cardTax)}`] : []),
          `Total paid: ${formatUsd(p.total_cents)}`,
          `Paid in full by card on ${longDay(p.paid_at, learner.timezone)}`,
          `Charged by ${number ? `${SELLER_NAME}, GST/HST registration number ${number}` : SELLER_NAME}, to ${await fullName(p.user_id)}`,
          `Order number: ${orderNumber(paymentId)}`,
        ].join("\n")
      : lines;
    await sendEmail({
      ref: paymentId,
      to: learner.email,
      subject: `Your receipt: ${formatUsd(p.total_cents)} paid to Blurbule`,
      paragraphs: [
        `Hi ${learner.display_name},`,
        learnerSide
          ? "Thanks. What you owed Blurbule is settled, so you can buy tutorials and book sessions again."
          : cardOnFile
            ? "Your card on file was charged for what you owed Blurbule, with the card processing fee added. It’s settled, so nothing more will come off your earnings for it."
            : "Thanks. What you owed Blurbule is settled, so nothing more will come off your earnings for it.",
        settled,
      ],
      action: learnerSide
        ? { label: "See your payments", url: `${site}/payments` }
        : cardOnFile
          ? { label: "See your Payouts page", url: `${site}/studio/payouts?tab=card#owed` }
          : { label: "Back to your account", url: `${site}/account#delete` },
      footnote: "Keep this email as your receipt.",
      orders: true,
      replyTo: ORDERS_EMAIL,
    });
    return;
  }

  if (p.kind === "video") {
    const look = await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id);
    if (!look) return;
    await sendEmail({
      ref: paymentId,
      to: learner.email,
      subject: `Your receipt: ${look.title}`,
      paragraphs: [
        `Hi ${learner.display_name},`,
        `Thanks for unlocking ${look.title} by ${artist.name}. It’s in your library to watch whenever you like.`,
        // The tutorial's checklist (lib/learner-checks.ts), sent with the receipt (the user, 2026-12-12).
        `Once you’ve watched it, tick its checklist within ${REPORT_HOURS} hours, so we know it had everything. If something’s missing, tell us there, and the artist isn’t paid for it until our team has looked into it. Once it’s sent, you can’t report a problem with it later: ${site}/payments/${paymentId}#check`,
        lines,
        // Confirms, on a durable record, what they agreed to before paying.
        ...(p.instant_access_at ? ["You asked to watch it straight away, and agreed that you can’t cancel it for a refund once it’s unlocked."] : []),
      ],
      action: { label: "Watch the tutorial", url: `${site}/looks/${p.ref_id}#tutorial` },
      footnote: "Keep this email as your receipt.",
      orders: true,
      replyTo: ORDERS_EMAIL,
    });
    return;
  }

  const b = await one<{ starts_at: string; minutes: number }>("SELECT starts_at, minutes FROM bookings WHERE id = ?", p.ref_id);
  if (!b) return;
  // Held first, then charged when the artist confirmed (authorized_at); a checkout from before holds was charged outright.
  const confirmed = !!p.authorized_at;
  await sendEmail({
    ref: paymentId,
    to: learner.email,
    subject: `${confirmed ? "Confirmed" : "Booked"}: your live session with ${artist.name}`,
    paragraphs: [
      `Hi ${learner.display_name},`,
      `${confirmed ? `${artist.name} confirmed it: you’re` : "You’re"} booked with ${artist.name} on ${sessionTime(b.starts_at, learner.timezone)}, for ${lengthWords(b.minutes)}. The look you booked is done on ${artist.name}’s face, by them or by someone they work with, one to one on a video call while you watch and ask questions.`,
      `Join from your session page in Blurbule: the Join button appears ${JOIN_EARLY_MINUTES} minutes before the start.`,
      `More than ${CUTOFF_HOURS} hours before, you can move it once, or cancel and get back what you paid, less ${learnerFeeWords(p).early}, the card processing fee and any applicable taxes on them. After that it can’t be moved: you can have ${artist.name} record it for you to watch later, with no refund, or cancel and get back what you paid, less ${learnerFeeWords(p).late}, the card processing fee and any applicable taxes on them. If you don’t join within ${JOIN_GRACE_MINUTES} minutes of the start, ${artist.name} records it for you, with no refund. If nothing is recorded, you get back what you paid, less ${learnerFeeWords(p).missed}, the card processing fee and any applicable taxes on them. If ${artist.name} cancels, or doesn’t join when you do, you get everything back.`,
      `Trouble joining on the day? Tell us from your session page, and our team will help.`,
      lines,
    ],
    action: { label: "See your session", url: `${site}/sessions/${p.ref_id}` },
    footnote: "Keep this email as your receipt.",
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/**
 * The artist's receipt for look spots (lib/look-spots.ts), bought or renewed on their saved card: the spots, GST/HST for
 * an artist who lives in Canada with who sold them and Blurbule's registration number, the card fee, and the total.
 */
export async function mailSpotsReceipt(paymentId: string) {
  const p = await one<{ user_id: string; ref_id: string; price_cents: number; total_cents: number; tax_cents: number; tax_province: string | null; paid_at: string }>(
    "SELECT user_id, ref_id, price_cents, total_cents, tax_cents, tax_province, paid_at FROM payments WHERE id = ? AND kind = 'spots' AND status = 'paid'",
    paymentId,
  );
  const s = p && await one<{ kind: string; spots: number; cycle_end: string }>("SELECT kind, spots, cycle_end FROM look_spots WHERE id = ?", p.ref_id);
  const artist = p && await person(p.user_id);
  if (!p || !s || !artist) return;
  const site = await origin();
  const number = gstHstNumber();
  const until = longDay(s.cycle_end, artist.timezone);
  const renewed = s.kind === "renew";
  const lines = [
    `Look spots: ${renewed ? `${looksWords(s.spots)} above your ${FREE_LOOKS} free ones, for a month` : `${s.spots} more ${s.spots === 1 ? "look" : "looks"}`}, until ${until}: ${formatUsd(p.price_cents)}`,
    `Card processing fee: ${formatUsd(p.total_cents - p.price_cents - p.tax_cents)}`,
    // On the spots and the card fee (sales-tax.artistCardCharge; the user, 2026-12-19).
    ...(p.tax_cents > 0 ? [`${p.tax_province ? taxLabel(p.tax_province) : "GST/HST"}: ${formatUsd(p.tax_cents)}`] : []),
    `Total paid: ${formatUsd(p.total_cents)}`,
    `Paid in full by card on ${longDay(p.paid_at, artist.timezone)}`,
    ...(p.tax_cents > 0 ? [`Sold by ${number ? `${SELLER_NAME}, GST/HST registration number ${number}` : SELLER_NAME}, to ${await fullName(p.user_id)}`] : []),
    `Order number: ${orderNumber(paymentId)}`,
  ].join("\n");
  await sendEmail({
    ref: paymentId,
    to: artist.email,
    subject: renewed ? `Your receipt: look spots renewed until ${until}` : `Your receipt: look spots until ${until}`,
    paragraphs: [
      `Hi ${artist.display_name},`,
      renewed
        ? `Your look spots renewed for the next month, for every look you have above your ${FREE_LOOKS} free ones. To stop paying for a look, cancel its renewal on your Looks page before ${until}: it stays until then, and it’s deleted that day. Look spots aren’t refunded, used or not.`
        : `Thanks. You can now add ${s.spots === 1 ? "1 more look" : `${s.spots} more looks`} until ${until}. Then every look you have above your ${FREE_LOOKS} free ones renews on the same date each month on your card on file, until you cancel its renewal on your Looks page or delete it. Look spots aren’t refunded, used or not.`,
      lines,
    ],
    action: { label: "See your looks", url: `${site}/studio/looks#spots` },
    footnote: "Keep this email as your receipt.",
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/**
 * The artist's receipt for our team's check of their tutorials (lib/look-checks.ts), one or several paid for together
 * (the user, 2026-12-19: "one charge"), charged to their saved card: each check, GST/HST for an artist who lives in
 * Canada with who sold it and Blurbule's registration number, the card fee, and the total. What happens next, and that
 * checking it again after changes is free.
 */
export async function mailCheckReceipt(paymentId: string) {
  const p = await one<{ user_id: string; ref_id: string; price_cents: number; total_cents: number; tax_cents: number; tax_province: string | null; paid_at: string }>(
    "SELECT user_id, ref_id, price_cents, total_cents, tax_cents, tax_province, paid_at FROM payments WHERE id = ? AND kind = 'check' AND status = 'paid'",
    paymentId,
  );
  // The checks it paid for: those asked for together share its ref_id as their batch (lib/look-checks.ts IN_BATCH).
  const looks = p
    ? await all<{ id: string; title: string }>(
        "SELECT l.id, l.title FROM look_checks k JOIN looks l ON l.id = k.look_id WHERE (k.batch_id = ? OR (k.batch_id IS NULL AND k.id = ?)) ORDER BY k.created_at, k.id",
        p.ref_id, p.ref_id,
      )
    : [];
  const artist = p && await person(p.user_id);
  if (!p || !looks.length || !artist) return;
  const look = looks[0];
  const many = looks.length > 1;
  // Each check's price: the same for each, the last taking any cent left over.
  const each = Math.floor(p.price_cents / looks.length);
  const number = gstHstNumber();
  const lines = [
    ...looks.map((l, i) => `Our team’s check of your tutorial “${l.title}”: ${formatUsd(i === looks.length - 1 ? p.price_cents - each * (looks.length - 1) : each)}`),
    ...(p.tax_cents > 0 ? [`${p.tax_province ? taxLabel(p.tax_province) : "GST/HST"}: ${formatUsd(p.tax_cents)}`] : []),
    `Card processing fee: ${formatUsd(p.total_cents - p.price_cents - p.tax_cents)}`,
    `Total paid: ${formatUsd(p.total_cents)}`,
    `Paid in full by card on ${longDay(p.paid_at, artist.timezone)}`,
    ...(p.tax_cents > 0 ? [`Sold by ${number ? `${SELLER_NAME}, GST/HST registration number ${number}` : SELLER_NAME}, to ${await fullName(p.user_id)}`] : []),
    `Order number: ${orderNumber(paymentId)}`,
  ].join("\n");
  await sendEmail({
    ref: paymentId,
    to: artist.email,
    subject: many ? `Your receipt: our check of ${looks.length} tutorials` : `Your receipt: our check of “${look.title}”`,
    paragraphs: [
      `Hi ${artist.display_name},`,
      many
        ? "Thanks. Our team will watch each of your tutorials and tick the same checklist learners tick after buying one. Each one that meets every item gets the Verified badge. If something needs changing, we’ll tell you what, and check it again for free once you’ve changed it."
        : "Thanks. Our team will watch your tutorial and tick the same checklist learners tick after buying it. If every item is met, it gets the Verified badge. If something needs changing, we’ll tell you what, and check it again for free once you’ve changed it.",
      lines,
    ],
    action: many ? { label: "See your looks", url: `${await origin()}/studio/looks` } : { label: "Open the look", url: `${await origin()}/studio/looks/${look.id}#verified` },
    footnote: "Keep this email as your receipt.",
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/**
 * The learner asked an artist for a time and their card is held: what happens next, in writing. Sent once, when the
 * hold goes through (payments.authorizePayment).
 */
export async function mailRequestSent(bookingId: string) {
  const b = await one<{ user_id: string; expert_id: string; starts_at: string; minutes: number; total_cents: number; payment_id: string }>(
    `SELECT b.user_id, b.expert_id, b.starts_at, b.minutes, p.total_cents, b.payment_id FROM bookings b JOIN payments p ON p.id = b.payment_id
      WHERE b.id = ? AND b.status = 'requested'`,
    bookingId,
  );
  const learner = b && await person(b.user_id);
  const artist = b && await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id);
  if (!b || !learner || !artist) return;
  await sendEmail({
    ref: bookingId,
    to: learner.email,
    subject: `Requested: your live session with ${artist.name}`,
    paragraphs: [
      `Hi ${learner.display_name},`,
      `You asked ${artist.name} for ${sessionTime(b.starts_at, learner.timezone)}, for ${lengthWords(b.minutes)}. ${artist.name} has ${CONFIRM_HOURS} hours to confirm it, and nobody else can book that time meanwhile.`,
      `${formatUsd(b.total_cents)} is reserved on your card, not charged. It’s charged once ${artist.name} confirms. If they can’t make it, it’s released, nothing is charged, and you can choose another time.`,
      // Every payment carries its order number, one reserved but not charged too (the user, 2026-12-15).
      `Order number: ${orderNumber(b.payment_id)}`,
    ],
    action: { label: "See your request", url: `${await origin()}/sessions/${bookingId}` },
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/**
 * A booking notice by email, with the same words as the push message and the Notifications page. `order`: the order
 * number of the learner's payment, for theirs (the user, 2026-12-15: every payment carries it, one reserved but not
 * charged, or released, too).
 */
export async function mailBookingNotice(
  toUserId: string,
  notice: { title: string; body: string },
  path: string,
  keep: { ref?: string; reminder?: string; order?: string } = {},
) {
  const to = await person(toUserId);
  if (!to) return;
  await sendEmail({
    to: to.email,
    subject: notice.title,
    ref: keep.ref,
    reminder: keep.reminder,
    paragraphs: [`Hi ${to.display_name},`, notice.body, ...(keep.order ? [`Order number: ${keep.order}`] : [])],
    action: { label: "See the session", url: `${await origin()}${path}` },
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/** A payout notice (notifications.notifyPayout), by email, with the same words as the Notifications page. */
export async function mailPayoutNotice(toUserId: string, notice: { title: string; body: string; path: string; ref?: string | null; reminder?: string }) {
  const to = await person(toUserId);
  if (!to) return;
  await sendEmail({
    to: to.email,
    subject: notice.title,
    ref: notice.ref ?? undefined,
    reminder: notice.reminder,
    paragraphs: [`Hi ${to.display_name},`, notice.body],
    action: {
      label: notice.path.endsWith("#check")
        ? "Open the checklist"
        : notice.path.startsWith("/studio/earnings")
        ? "See your earnings"
        : notice.path.startsWith("/studio/payouts")
          ? "See your payouts"
          : notice.path.startsWith("/payments")
            ? "See your payments"
            : notice.path.startsWith("/studio/looks")
              ? "See your looks"
              : "Open Blurbule",
      url: `${await origin()}${notice.path}`,
    },
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/** Our team's check of an artist's video, by email, with the same words as the push message and the Notifications page. */
export async function mailLookReview(toUserId: string, notice: { title: string; body: string }, path: string) {
  const to = await person(toUserId);
  if (!to) return;
  await sendEmail({
    to: to.email,
    subject: notice.title,
    paragraphs: [`Hi ${to.display_name},`, notice.body],
    action: { label: "Open the look", url: `${await origin()}${path}` },
    replyTo: CONTACT_EMAIL,
  });
}

/** Our team acting on a report about an artist or one of their looks (notifications.notifyModeration), by email. */
export async function mailModerationNotice(toUserId: string, notice: { title: string; body: string }, path: string, label: string) {
  const to = await person(toUserId);
  if (!to) return;
  await sendEmail({
    to: to.email,
    subject: notice.title,
    paragraphs: [`Hi ${to.display_name},`, notice.body],
    action: { label, url: `${await origin()}${path}` },
    replyTo: CONTACT_EMAIL,
  });
}

/**
 * An alert for our team, such as the server's disk filling up (lib/storage-report.ts). Money matters (payouts, problem
 * reports, disputes) go to the orders inbox.
 */
export async function mailTeamAlert(
  subject: string,
  paragraphs: string[],
  path = "/admin/storage",
  inbox: "contact" | "orders" = "contact",
  /** A reminder for our team (lib/team-reminders.ts): the sale it's about and the reminder it is, kept with its copy. */
  keep: { ref?: string; reminder?: string; footnote?: string } = {},
): Promise<boolean> {
  return await sendEmail({
    to: inbox === "orders" ? ORDERS_EMAIL : CONTACT_EMAIL,
    subject,
    paragraphs,
    action: { label: "Open the admin page", url: `${await origin()}${path}` },
    ref: keep.ref,
    reminder: keep.reminder,
    footnote: keep.footnote,
  });
}

/**
 * What a session's payment gave back: `back`, its own refund (a cancel or a missed session: payments.refundPayment), and
 * `team`, what our team refunded before it, which that refund was less by (the user, 2026-12-19, #3).
 */
async function sessionRefunds(bookingId: string) {
  const r = await one<{ back: number; team: number; total: number }>(
    `SELECT COALESCE((SELECT SUM(r.amount_cents) FROM refunds r WHERE r.payment_id = p.id AND r.admin_id IS NULL), 0) AS back,
            COALESCE((SELECT SUM(r.amount_cents) FROM refunds r WHERE r.payment_id = p.id AND r.admin_id IS NOT NULL), 0) AS team,
            COALESCE(p.total_cents, 0) AS total
       FROM bookings b LEFT JOIN payments p ON p.id = b.payment_id WHERE b.id = ?`,
    bookingId,
  );
  return { back: Number(r?.back ?? 0), team: Number(r?.team ?? 0), total: Number(r?.total ?? 0) };
}

/** Confirms a learner's own cancellation and what they get back. */
export async function mailLearnerCancelled(bookingId: string) {
  const b = await one<{ user_id: string; expert_id: string; starts_at: string; status: string }>(
    "SELECT user_id, expert_id, starts_at, status FROM bookings WHERE id = ?",
    bookingId,
  );
  const learner = b && await person(b.user_id);
  const artist = b && await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id);
  if (!b || !learner || !artist) return;
  const { back, team, total } = await sessionRefunds(bookingId);
  // Within CUTOFF_HOURS, the late cancellation fee (CANCEL_PERCENT of the artist's price), else the early one (booking-rules,
  // each as learners read it: a share of the price they saw).
  const late = b.status === "cancelled_by_user_late";
  const fw = await feeWordsOf(bookingId);
  const fee = `${late ? fw.late : fw.early}, the card processing fee and any applicable taxes on them`;
  const feeName = late ? "late cancellation fee" : "cancellation fee";
  const note = back > 0 ? await creditNote(await paymentOf(bookingId), learner.timezone) : [];
  await sendEmail({
    ref: bookingId,
    to: learner.email,
    subject: `Cancelled: your session with ${artist.name}`,
    paragraphs: [
      `Hi ${learner.display_name},`,
      `Your session with ${artist.name} on ${sessionTime(b.starts_at, learner.timezone)} is cancelled.`,
      back > 0
        ? team > 0
          ? `Your refund of ${formatUsd(back)} is on its way back to your card: what you paid, less the ${feeName} (${fee}) and the ${formatUsd(team)} our team already refunded you. It can take 5 to 10 working days to show.`
          : `Your refund of ${formatUsd(back)}${back < total ? `, what you paid less the ${feeName} (${fee}),` : ""} is on its way back to your card. It can take 5 to 10 working days to show.`
        : team > 0
          ? `There’s nothing more to refund: our team has already refunded you ${formatUsd(team)}, and cancelling gives back what you paid, less the ${feeName} (${fee}).`
          : "There was nothing to refund.",
      ...note,
    ],
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/** Tells the learner they're getting everything back because the artist didn't join. */
export async function mailNoShowRefund(bookingId: string) {
  const b = await one<{ user_id: string; expert_id: string; starts_at: string }>("SELECT user_id, expert_id, starts_at FROM bookings WHERE id = ?", bookingId);
  const learner = b && await person(b.user_id);
  const artist = b && await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id);
  const { back, team } = b ? await sessionRefunds(bookingId) : { back: 0, team: 0 };
  if (!b || !learner || !artist || back + team <= 0) return;
  await sendEmail({
    ref: bookingId,
    to: learner.email,
    subject: `${artist.name} didn’t join, so you’re getting a full refund`,
    paragraphs: [
      `Hi ${learner.display_name},`,
      `${artist.name} didn’t join your session on ${sessionTime(b.starts_at, learner.timezone)}. We’re sorry.`,
      back <= 0
        ? `Our team had already refunded you ${formatUsd(team)}, everything you paid, so there’s nothing more to refund.`
        : team > 0
          ? `${formatUsd(back)} is on its way back to your card: with the ${formatUsd(team)} our team already refunded you, that’s everything you paid. It can take 5 to 10 working days to show.`
          : `${formatUsd(back)}, everything you paid, is on its way back to your card. It can take 5 to 10 working days to show.`,
      ...(back > 0 ? await creditNote(await paymentOf(bookingId), learner.timezone) : []),
    ],
    action: { label: "Find another session", url: `${await origin()}/matches` },
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/**
 * Neither of them joined (the user, 2026-12-13): the learner gets back what they paid less the card payment's cost and
 * their platform fee (booking-rules.missedByBothRefund).
 */
export async function mailMissedByBoth(bookingId: string) {
  const b = await one<{ user_id: string; expert_id: string; starts_at: string; expert_joined_at: string | null; learner_away_at: string | null }>(
    "SELECT user_id, expert_id, starts_at, expert_joined_at, learner_away_at FROM bookings WHERE id = ?",
    bookingId,
  );
  const learner = b && await person(b.user_id);
  const artist = b && await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id);
  if (!b || !learner || !artist) return;
  const { back, team, total } = await sessionRefunds(bookingId);
  // Nothing was recorded for the learner, who didn't join (the artist did) or asked for a recording (whether or not
  // the artist joined): it counts as neither joining (the user, 2026-12-15 and 2026-12-16).
  const unrecorded = !!b.expert_joined_at || !!b.learner_away_at;
  const fw = await feeWordsOf(bookingId);
  await sendEmail({
    ref: bookingId,
    to: learner.email,
    subject: unrecorded ? `Your session with ${artist.name} wasn’t recorded` : `Your session with ${artist.name} didn’t go ahead`,
    paragraphs: [
      `Hi ${learner.display_name},`,
      unrecorded
        ? `${b.learner_away_at ? "You couldn’t make" : "You didn’t join"} your session with ${artist.name} on ${sessionTime(b.starts_at, learner.timezone)}, and no recording of it was saved for you.`
        : `Neither you nor ${artist.name} joined your session on ${sessionTime(b.starts_at, learner.timezone)}, so it didn’t go ahead.`,
      back > 0
        ? `${formatUsd(back)} of the ${formatUsd(total)} you paid is on its way back to your card: everything except ${fw.missed}, the card processing fee${team > 0 ? `, any applicable taxes on them and the ${formatUsd(team)} our team already refunded you` : " and any applicable taxes on them"}. It can take 5 to 10 working days to show.`
        : team > 0
          ? `There’s nothing more to refund: our team has already refunded you ${formatUsd(team)}, and you’d get back everything you paid except ${fw.missed}, the card processing fee and any applicable taxes on them.`
          : "There was nothing to refund.",
      ...(back > 0 ? await creditNote(await paymentOf(bookingId), learner.timezone) : []),
    ],
    action: { label: "Book another time", url: `${await origin()}/sessions/${bookingId}` },
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/**
 * A refund our team made on the admin page (payments.staffRefund): how much, for what, and when it shows. The reason
 * stays with our team. To the card it was paid with.
 */
export async function mailRefund(paymentId: string, cents: number, note?: string) {
  const p = await one<{ user_id: string; expert_id: string; kind: "video" | "live"; ref_id: string; total_cents: number; refunded_cents: number }>(
    "SELECT user_id, expert_id, kind, ref_id, total_cents, refunded_cents FROM payments WHERE id = ?",
    paymentId,
  );
  const learner = p && await person(p.user_id);
  const artist = p && await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", p.expert_id);
  if (!p || !learner || !artist || cents <= 0) return;
  const what =
    p.kind === "video"
      ? `${(await one<{ title: string }>("SELECT title FROM looks WHERE id = ?", p.ref_id))?.title ?? "your tutorial"} by ${artist.name}`
      : `your live session with ${artist.name}`;
  const all = p.refunded_cents >= p.total_cents;
  await sendEmail({
    ref: paymentId,
    to: learner.email,
    subject: `Your refund from Blurbule: ${formatUsd(cents)}`,
    paragraphs: [
      `Hi ${learner.display_name},`,
      `We’ve refunded ${formatUsd(cents)}${all && cents === p.total_cents ? ", everything you paid," : ""} for ${what}.`,
      ...(note ? [note] : []),
      "It’s on its way back to your card. It can take 5 to 10 working days to show.",
      `Order number: ${orderNumber(paymentId)}`,
      ...(await creditNote(paymentId, learner.timezone)),
    ],
    action: { label: "See your payments", url: `${await origin()}/payments/${paymentId}` },
    footnote: "Keep this email for your records.",
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/** A Contact us message, sent on to the team's inbox so a reply goes straight back to the sender. */
export async function mailContactMessage(m: { name: string; email: string; topic: ContactTopic; message: string; page: string | null; browser: string | null }) {
  const site = await origin();
  const sentFrom = [m.page && `Sent from ${site}${m.page}`, describeBrowser(m.browser) && `Using ${describeBrowser(m.browser)}`].filter(Boolean).join("\n");
  await sendEmail({
    to: inboxFor(m.topic),
    subject: `Contact us: ${CONTACT_TOPICS[m.topic]}, from ${m.name}`,
    paragraphs: [`${m.name} (${m.email}) wrote:`, m.message, ...(sentFrom ? [sentFrom] : [])],
    action: { label: "See all messages", url: `${site}/admin/messages` },
    footnote: "Reply to this email to answer them directly.",
    replyTo: m.email,
  });
}
