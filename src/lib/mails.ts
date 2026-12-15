import "server-only";
import { one } from "./db";
import { sendEmail } from "./email";
import { formatUsd } from "./money";
import { receiptTax, SELLER_NAME, gstHstNumber, taxLabel } from "./sales-tax";
import { siteOrigin } from "./site";
import { formatInZone } from "./zones";
import { CONTACT_EMAIL, inboxFor, ORDERS_EMAIL, CONTACT_TOPICS, describeBrowser, type ContactTopic } from "./contact";
import { CANCEL_PERCENT, CONFIRM_HOURS, CUTOFF_HOURS, JOIN_EARLY_MINUTES, JOIN_GRACE_MINUTES, REPORT_HOURS, lengthWords } from "./booking-rules";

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
/** Someone's first and last name, for a receipt or a credit note made out to them. */
const fullName = async (id: string) => (await one<{ name: string }>("SELECT name FROM users WHERE id = ?", id))?.name || "you";

/**
 * A refund that gave GST/HST back is also a credit note (Excise Tax Act 232(3)): the email says so, with what a credit note
 * has to show (who it's from and their GST/HST number, who it's to, the date, the amount and the tax). Nothing for a
 * refund without GST/HST in it.
 */
async function creditNote(paymentId: string | null | undefined, timezone: string): Promise<string[]> {
  if (!paymentId) return [];
  const r = await one<{ amount_cents: number; tax_cents: number; created_at: string; tax_province: string | null; user_id: string }>(
    `SELECT r.amount_cents, r.tax_cents, r.created_at, p.tax_province, p.user_id FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE r.payment_id = ? ORDER BY r.created_at DESC LIMIT 1`,
    paymentId,
  );
  if (!r || !(r.tax_cents > 0)) return [];
  const number = gstHstNumber();
  return [
    [
      `Credit note for order ${paymentId.slice(0, 8).toUpperCase()}, from ${SELLER_NAME}${number ? `, GST/HST registration number ${number}` : ""}, to ${await fullName(r.user_id)}, on ${longDay(r.created_at, timezone)}`,
      `Refunded: ${formatUsd(r.amount_cents)}, including ${formatUsd(r.tax_cents)} of ${r.tax_province ? taxLabel(r.tax_province) : "GST/HST"}`,
    ].join("\n"),
  ];
}

/** The learner's receipt once a payment goes through: for a tutorial, or for a live session they booked. */
export async function mailReceipt(paymentId: string) {
  const p = await one<{
    user_id: string; expert_id: string; kind: "video" | "live" | "settle"; ref_id: string; total_cents: number; paid_at: string; instant_access_at: string | null;
    authorized_at: string | null; settle_side: string | null; provider_ref: string | null; tax_cents: number; tax_province: string | null; tax_artist_cents: number;
  }>(
    `SELECT user_id, expert_id, kind, ref_id, total_cents, paid_at, instant_access_at, authorized_at, settle_side, provider_ref, tax_cents, tax_province,
            tax_artist_cents FROM payments WHERE id = ? AND status = 'paid'`,
    paymentId,
  );
  const learner = p && await person(p.user_id);
  const artist = p && await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", p.expert_id);
  if (!p || !learner || !artist) return;
  const site = await origin();
  // GST/HST, when any was charged (lib/sales-tax.ts): apart from the price, with who sold it and their number.
  const tax = receiptTax(p);
  const artistGst = tax?.artistTaxCents
    ? (await one<{ gst_number: string | null }>("SELECT gst_number FROM tax_profiles WHERE expert_id = ?", p.expert_id))?.gst_number
    : null;
  const lines = [
    ...(tax ? [`Before tax: ${formatUsd(tax.beforeTaxCents)}`, ...(tax.taxCents > 0 ? [`${tax.label}: ${formatUsd(tax.taxCents)}`] : [])] : []),
    `Total paid: ${formatUsd(p.total_cents)}, on ${longDay(p.paid_at, learner.timezone)}`,
    ...(tax?.artistTaxCents
      ? [`${artist.name}’s price includes their own GST/HST: ${formatUsd(tax.artistTaxCents)}${artistGst ? ` (registration number ${artistGst})` : ""}`]
      : []),
    ...(tax ? [`Sold by ${tax.seller}, to ${await fullName(p.user_id)}`] : []),
    `Order number: ${paymentId.slice(0, 8).toUpperCase()}`,
  ].join("\n");

  if (p.kind === "settle") {
    // What someone owed Blurbule, paid: a learner after a bank dispute, an artist to delete their artist profile
    // (payments.createSettlement), or an artist's saved card charged for it (chargeArtistCard), which is no step to deleting.
    const learnerSide = p.settle_side === "learner";
    const cardOnFile = p.provider_ref === "card-on-file";
    await sendEmail({
      ref: paymentId,
      to: learner.email,
      subject: `Your receipt: ${formatUsd(p.total_cents)} paid to Blurbule`,
      paragraphs: [
        `Hi ${learner.display_name},`,
        learnerSide
          ? "Thanks. What you owed Blurbule is settled, so you can buy tutorials and book sessions again."
          : cardOnFile
            ? "Your saved card was charged for what you owed Blurbule, with the card fee added. It’s settled, so nothing more will come off your earnings for it."
            : "Thanks. What you owed Blurbule is settled, so nothing more will come off your earnings for it.",
        lines,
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
        `Once you’ve watched it, tick its checklist within ${REPORT_HOURS} hours, so we know it had everything. If something’s missing, tell us there, and the artist isn’t paid for it until our team has looked into it: ${site}/payments/${paymentId}#check`,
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
      `${confirmed ? `${artist.name} confirmed it: you’re` : "You’re"} booked with ${artist.name} on ${sessionTime(b.starts_at, learner.timezone)}, for ${lengthWords(b.minutes)}. The look you booked is done on ${artist.name}’s own face, by them or by someone they work with, while you watch and ask questions.`,
      `Join from your session page in Blurbule: the Join button appears ${JOIN_EARLY_MINUTES} minutes before the start.`,
      `Up to ${CUTOFF_HOURS} hours before, you can move it once, or cancel for a fee of ${CANCEL_PERCENT}% of the session price, plus processing fees and any applicable taxes, and get the rest back. After that it can’t be moved or cancelled: if you can’t make it, or don’t join within ${JOIN_GRACE_MINUTES} minutes of the start, ${artist.name} records the session for you to watch later, and there’s no refund.`,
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
 * The learner asked an artist for a time and their card is held: what happens next, in writing. Sent once, when the
 * hold goes through (payments.authorizePayment).
 */
export async function mailRequestSent(bookingId: string) {
  const b = await one<{ user_id: string; expert_id: string; starts_at: string; minutes: number; total_cents: number }>(
    `SELECT b.user_id, b.expert_id, b.starts_at, b.minutes, p.total_cents FROM bookings b JOIN payments p ON p.id = b.payment_id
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
    ],
    action: { label: "See your request", url: `${await origin()}/sessions/${bookingId}` },
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/** A booking notice by email, with the same words as the push message and the Notifications page. */
export async function mailBookingNotice(toUserId: string, notice: { title: string; body: string }, path: string, keep: { ref?: string; reminder?: string } = {}) {
  const to = await person(toUserId);
  if (!to) return;
  await sendEmail({
    to: to.email,
    subject: notice.title,
    ref: keep.ref,
    reminder: keep.reminder,
    paragraphs: [`Hi ${to.display_name},`, notice.body],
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

/** Confirms a learner's own cancellation and what they get back. */
export async function mailLearnerCancelled(bookingId: string) {
  const b = await one<{ user_id: string; expert_id: string; starts_at: string; status: string; refunded_cents: number; total_cents: number }>(
    `SELECT b.user_id, b.expert_id, b.starts_at, b.status,
            COALESCE((SELECT r.amount_cents FROM refunds r WHERE r.payment_id = p.id AND r.admin_id IS NULL), p.refunded_cents, 0) AS refunded_cents,
            COALESCE(p.total_cents, 0) AS total_cents
       FROM bookings b LEFT JOIN payments p ON p.id = b.payment_id WHERE b.id = ?`,
    bookingId,
  );
  const learner = b && await person(b.user_id);
  const artist = b && await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id);
  if (!b || !learner || !artist) return;
  const note = b.refunded_cents > 0 ? await creditNote(await paymentOf(bookingId), learner.timezone) : [];
  await sendEmail({
    ref: bookingId,
    to: learner.email,
    subject: `Cancelled: your session with ${artist.name}`,
    paragraphs: [
      `Hi ${learner.display_name},`,
      `Your session with ${artist.name} on ${sessionTime(b.starts_at, learner.timezone)} is cancelled.`,
      b.refunded_cents > 0
        ? `Your refund of ${formatUsd(b.refunded_cents)}${b.refunded_cents < b.total_cents ? `, what you paid less the cancellation fee (${CANCEL_PERCENT}% of the price and the card payment’s cost),` : ""} is on its way back to your card. It can take 5 to 10 working days to show.`
        : "There was nothing to refund.",
      ...note,
    ],
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/** Tells the learner they're getting everything back because the artist didn't join. */
export async function mailNoShowRefund(bookingId: string) {
  const b = await one<{ user_id: string; expert_id: string; starts_at: string; refunded_cents: number }>(
    "SELECT b.user_id, b.expert_id, b.starts_at, COALESCE(p.refunded_cents, 0) AS refunded_cents FROM bookings b LEFT JOIN payments p ON p.id = b.payment_id WHERE b.id = ?",
    bookingId,
  );
  const learner = b && await person(b.user_id);
  const artist = b && await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id);
  if (!b || !learner || !artist || b.refunded_cents <= 0) return;
  await sendEmail({
    ref: bookingId,
    to: learner.email,
    subject: `${artist.name} didn’t join, so you’re getting a full refund`,
    paragraphs: [
      `Hi ${learner.display_name},`,
      `${artist.name} didn’t join your session on ${sessionTime(b.starts_at, learner.timezone)}. We’re sorry.`,
      `${formatUsd(b.refunded_cents)}, everything you paid, is on its way back to your card. It can take 5 to 10 working days to show.`,
      ...(await creditNote(await paymentOf(bookingId), learner.timezone)),
    ],
    action: { label: "Find another session", url: `${await origin()}/matches` },
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/**
 * Neither of them joined (the user, 2026-12-13): the learner gets back what they paid less the card payment's cost and
 * their service fee (booking-rules.missedByBothRefund).
 */
export async function mailMissedByBoth(bookingId: string) {
  const b = await one<{ user_id: string; expert_id: string; starts_at: string; refunded_cents: number; total_cents: number }>(
    `SELECT b.user_id, b.expert_id, b.starts_at, COALESCE(p.refunded_cents, 0) AS refunded_cents, COALESCE(p.total_cents, 0) AS total_cents
       FROM bookings b LEFT JOIN payments p ON p.id = b.payment_id WHERE b.id = ?`,
    bookingId,
  );
  const learner = b && await person(b.user_id);
  const artist = b && await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", b.expert_id);
  if (!b || !learner || !artist) return;
  await sendEmail({
    ref: bookingId,
    to: learner.email,
    subject: `Your session with ${artist.name} didn’t go ahead`,
    paragraphs: [
      `Hi ${learner.display_name},`,
      `Neither you nor ${artist.name} joined your session on ${sessionTime(b.starts_at, learner.timezone)}, so it didn’t go ahead.`,
      b.refunded_cents > 0
        ? `${formatUsd(b.refunded_cents)} of the ${formatUsd(b.total_cents)} you paid is on its way back to your card: everything except the card processing fee and the service fee. It can take 5 to 10 working days to show.`
        : "There was nothing to refund.",
      ...(b.refunded_cents > 0 ? await creditNote(await paymentOf(bookingId), learner.timezone) : []),
    ],
    action: { label: "Book another time", url: `${await origin()}/sessions/${bookingId}` },
    orders: true,
    replyTo: ORDERS_EMAIL,
  });
}

/**
 * A refund our team made on the admin page (payments.staffRefund): how much, for what, and when it shows. The reason
 * stays with our team. To the card it was paid with (or PayPal, for payments from before Blurbule stopped taking it).
 */
export async function mailRefund(paymentId: string, cents: number) {
  const p = await one<{ user_id: string; expert_id: string; kind: "video" | "live"; ref_id: string; total_cents: number; refunded_cents: number; provider: string }>(
    "SELECT user_id, expert_id, kind, ref_id, total_cents, refunded_cents, provider FROM payments WHERE id = ?",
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
      `It’s on its way back to your ${p.provider === "paypal" ? "PayPal account" : "card"}. It can take 5 to 10 working days to show.`,
      `Order number: ${paymentId.slice(0, 8).toUpperCase()}`,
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
