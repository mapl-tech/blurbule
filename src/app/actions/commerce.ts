"use server";

import { suspendedNote } from "@/lib/admin-moderate";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { authorizePayment, createPayment, createSettlement, failPayment, fulfillPayment, getPayment, learnerOwes, needsTaxPlace } from "@/lib/payments";
import { formatUsd } from "@/lib/money";
import { run, nowIso } from "@/lib/db";
import { logEvent } from "@/lib/events";
import { CANCEL_POLICY_VERSION } from "@/lib/legal";
import {
  answerRequest,
  askToMove,
  createBooking,
  cancelBooking,
  cantMakeIt,
  declineRequest,
  notFreeForMove,
  pickFreeTime,
  rescheduleBooking,
  sendFreeTimes,
  expireLapsedHold,
  BookingError,
} from "@/lib/bookings";
import { getLook, hasPurchased } from "@/lib/queries";
import { snapshotLook } from "@/lib/snapshots";

export async function buyLook(lookId: string, formData: FormData) {
  const user = await requireUser(["learner"], `/looks/${lookId}`);
  const look = await getLook(lookId);
  // Not on sale while its artist is hidden (bookings.hideArtist).
  const hidden = !!look && !!await one("SELECT 1 FROM expert_profiles WHERE user_id = ? AND hidden_at IS NOT NULL", look.expert_id);
  if (!look || look.status !== "published" || hidden) redirect("/matches");
  // A look taught only live has no tutorial to buy: its page offers the session instead.
  if (!look.sell_tutorial || !look.video_file) redirect(`/looks/${lookId}`);
  // Paying waits until the email is confirmed; the look page says so and offers the link again.
  if (await hasPurchased(user.id, lookId) || look.expert_id === user.id || !user.email_verified_at) redirect(`/looks/${lookId}`);
  // The box agreeing to start straight away (and so giving up the right to cancel) must be ticked.
  if (formData.get("startNow") !== "yes") redirect(`/looks/${lookId}?agree=1#buy-h`);
  // Owing after a bank dispute our team ruled wasn't valid: that's paid first (the user, 2026-12-12).
  if (await learnerOwes(user.id) > 0) redirect("/payments?owe=1");
  // Suspended by our team: the look page says so (lib/admin-moderate.ts).
  if (await suspendedNote(user.id)) redirect(`/looks/${lookId}`);

  // A checkout they already have open for it (another tab, or Back and Buy again), at today's price, is the one they
  // pay: two open at once could both be paid (payments.markPaid gives the second back, but better not to take it).
  const open = await one<{ id: string }>(
    `SELECT id FROM payments WHERE user_id = ? AND kind = 'video' AND ref_id = ? AND status = 'pending' AND price_cents = ?
        AND (provider_ref IS NULL OR provider_ref <> 'card-on-file') AND created_at > ? ORDER BY created_at DESC LIMIT 1`,
    user.id, look.id, look.price_cents, new Date(Date.now() - 23 * 3_600_000).toISOString(),
  );
  // The look as it is now is what they're buying (lib/snapshots.ts): kept with the payment, and brought up to date on
  // a checkout they open again, since they've just seen it as it is now.
  const snapshotId = await snapshotLook(look.id);
  if (open) {
    await run("UPDATE payments SET snapshot_id = ? WHERE id = ? AND status = 'pending'", snapshotId, open.id);
    redirect(`/checkout/${open.id}`);
  }
  const payment = await createPayment({
    userId: user.id,
    expertId: look.expert_id,
    kind: "video",
    refId: look.id,
    priceCents: look.price_cents,
    instantAccess: true,
    snapshotId,
  });
  // Paid on Blurbule's own checkout page, by card (Stripe's form).
  redirect(`/checkout/${payment.id}`);
}

export type BookState = { error?: string } | undefined;

/**
 * The time zone the form was shown in (ZoneFirst, the user, 2026-12-12) must still be the person's own: confirmed just
 * before, and kept with the booking so a mix-up over times can be checked later.
 */
function zoneChanged(formData: FormData, user: { timezone: string }) {
  return formData.get("timezone") !== user.timezone ? "Your time zone changed after this page opened. Check the times, then try again." : null;
}

/** Books a live session of one look (the user, 2026-12-12), at the look's own length and price. */
export async function bookSlot(lookId: string, _prev: BookState, formData: FormData): Promise<BookState> {
  const expertId = (await one<{ expert_id: string }>("SELECT expert_id FROM looks WHERE id = ?", lookId))?.expert_id ?? "";
  const user = await requireUser(["learner"], `/experts/${expertId}/book?look=${lookId}`);
  const zoneError = zoneChanged(formData, user);
  if (zoneError) return { error: zoneError };
  if (expertId === user.id) return { error: "That’s you! Live sessions are booked with other artists." };
  if (!user.email_verified_at) return { error: `Confirm your email first: follow the link we sent to ${user.email}.` };
  const startsAt = String(formData.get("startsAt") ?? "");
  if (!startsAt) return { error: "Choose a time first." };
  const suspended = await suspendedNote(user.id);
  if (suspended) return { error: suspended };
  const owes = await learnerOwes(user.id);
  if (owes > 0) return { error: `First pay the ${formatUsd(owes)} you owe after a bank dispute, on your Payments page.` };
  // The cancellation rules, with this booking's own amounts, agreed before booking: kept with the time and wording's date.
  if (formData.get("cancelPolicy") !== "on") return { error: "Tick the box to agree to the cancellation rules." };
  let result;
  try {
    result = await createBooking({
      lookId,
      userId: user.id,
      startsAt,
      recordingConsent: formData.get("recordingConsent") === "on",
    });
  } catch (err) {
    if (err instanceof BookingError) return { error: err.message };
    throw err;
  }
  await run("UPDATE bookings SET policy_accepted_at = ?, policy_version = ?, learner_timezone = ? WHERE id = ?", nowIso(), CANCEL_POLICY_VERSION, user.timezone, result.bookingId);
  // What they agreed to, when, from where, and the time zone the time was shown in: for any dispute about it later.
  await logEvent("booking", result.bookingId, "booked", user.id, {
    starts_at: startsAt,
    policy_version: CANCEL_POLICY_VERSION,
    recording_consent: formData.get("recordingConsent") === "on",
    learner_timezone: user.timezone,
  });
  redirect(`/checkout/${result.payment.id}`);
}

/** A learner pays what they owe after a bank dispute our team ruled wasn't valid, by card, Stripe's fee added. */
export async function payWhatYouOwe() {
  const user = await requireUser(undefined, "/payments");
  const p = await createSettlement(user.id, "learner");
  redirect(p ? `/checkout/${p.id}` : "/payments");
}

export type CheckoutState = { error?: string } | undefined;

/** Built-in test checkout. Mirrors Stripe's test cards so the flow can be tried without real money. */
export async function payWithTestCard(paymentId: string, _prev: CheckoutState, formData: FormData): Promise<CheckoutState> {
  const user = await requireUser();
  const p = await getPayment(paymentId);
  if (!p || p.user_id !== user.id || p.provider !== "test") return { error: "This checkout isn’t available." };
  if (needsTaxPlace(p)) return { error: "Tell us where you live first, for sales tax." };
  if (p.status !== "pending") {
    return {
      error: p.status === "paid" ? "You’ve already paid for this." : p.status === "authorized" ? "You’ve already sent this request." : "This checkout has expired. Please start again.",
    };
  }
  if (p.kind === "live") {
    // Its PAYMENT_HOLD_MINUTES are up: the time is let go now, and can't be paid for (2026-12-15).
    const lapsed = await expireLapsedHold(p.ref_id);
    const b = await one<{ status: string }>("SELECT status FROM bookings WHERE id = ?", p.ref_id);
    if (lapsed || b?.status !== "pending_payment") return { error: "This time slot is no longer reserved for you. Please choose a time again." };
  }

  const card = String(formData.get("card") ?? "").replace(/\s/g, "");
  if (card === "4000000000000002") {
    await failPayment(p.id);
    return { error: "Your card was declined (test card for a decline). Start again to try another card." };
  }
  if (card !== "4242424242424242") {
    return { error: "In test mode, use card 4242 4242 4242 4242 with any future date and any CVC." };
  }
  if (p.kind === "video") {
    await fulfillPayment(p.id, `test_${Date.now()}`);
    redirect(`/looks/${p.ref_id}?purchased=1`);
  }
  if (p.kind === "settle") {
    await fulfillPayment(p.id, `test_${Date.now()}`);
    redirect(p.settle_side === "learner" ? "/payments?settled=1" : "/account?settled=1#delete");
  }
  // A live session: the amount is held on the card until the artist confirms (payments.authorizePayment).
  const held = await authorizePayment(p.id, `test_${Date.now()}`);
  if (held === "late") return { error: "This time slot is no longer reserved for you, so nothing was reserved on your card. Please choose a time again." };
  redirect(`/sessions/${p.ref_id}?requested=1`);
}

/** The learner can't make it: the session moves at once to the artist's free time they picked (once, never again). */
export async function rescheduleSlot(bookingId: string, _prev: BookState, formData: FormData): Promise<BookState> {
  const user = await requireUser(["learner"], `/sessions/${bookingId}/reschedule`);
  const zoneError = zoneChanged(formData, user);
  if (zoneError) return { error: zoneError };
  const startsAt = String(formData.get("startsAt") ?? "");
  if (!startsAt) return { error: "Choose a time first." };
  try {
    await rescheduleBooking(bookingId, user.id, startsAt);
    await run("UPDATE bookings SET learner_timezone = ? WHERE id = ?", user.timezone, bookingId);
  } catch (err) {
    if (err instanceof BookingError) return { error: err.message };
    throw err;
  }
  redirect(`/sessions/${bookingId}?moved=1`);
}

export type CancelState = { error?: string; done?: string } | undefined;

/** The artist can't make it: the learner is asked for the times they're free over the next 14 days. */
export async function askToMoveSession(bookingId: string, _prev: CancelState): Promise<CancelState> {
  const user = await requireUser(["expert"], `/sessions/${bookingId}`);
  try {
    await askToMove(bookingId, user.id);
  } catch (err) {
    if (err instanceof BookingError) return { error: err.message };
    throw err;
  }
  redirect(`/sessions/${bookingId}?asked=1`);
}

/**
 * `intent`: what the page offered, "withdraw" a request or "cancel" a booked session: a withdraw from a page shown before
 * the artist confirmed is refused, never turned into a paid cancellation (bookings.cancelBooking).
 */
export async function cancelSession(bookingId: string, intent: string, _prev: CancelState): Promise<CancelState> {
  const user = await requireUser();
  let result;
  try {
    result = await cancelBooking(bookingId, user.id, intent === "withdraw" ? "withdraw" : "cancel");
  } catch (err) {
    if (err instanceof BookingError) return { error: err.message };
    throw err;
  }
  redirect(`/sessions/${bookingId}?${result === "withdrawn" ? "withdrawn" : "cancelled"}=1`);
}

/**
 * The learner can't make a session that starts within 24 hours (the user, 2026-12-13): it's too late to cancel, so the
 * artist records it for them, and there's no refund.
 */
export async function cantMakeItAction(bookingId: string, _prev: CancelState): Promise<CancelState> {
  const user = await requireUser(["learner"], `/sessions/${bookingId}`);
  try {
    await cantMakeIt(bookingId, user.id);
  } catch (err) {
    if (err instanceof BookingError) return { error: err.message };
    throw err;
  }
  redirect(`/sessions/${bookingId}?away=1`);
}

/** An artist's answer to a time a learner asked for: a new booking (a request), or a new time for one. */
async function answer(bookingId: string, act: (bookingId: string, artistId: string) => Promise<void>, done: string): Promise<CancelState> {
  const user = await requireUser(["expert"], `/sessions/${bookingId}`);
  try {
    await act(bookingId, user.id);
  } catch (err) {
    if (err instanceof BookingError) return { error: err.message };
    throw err;
  }
  redirect(`/sessions/${bookingId}?${done}=1`);
}

export async function confirmRequest(bookingId: string, _prev: CancelState): Promise<CancelState> {
  return answer(bookingId, answerRequest, "confirmed");
}

export async function declineRequestAction(bookingId: string, _prev: CancelState): Promise<CancelState> {
  return answer(bookingId, declineRequest, "declined");
}

/** The learner sends the times they're free (the artist can't make it): the artist then picks one. */
export async function sendFreeTimesAction(bookingId: string, _prev: CancelState, formData: FormData): Promise<CancelState> {
  const user = await requireUser(["learner"], `/sessions/${bookingId}/free-times`);
  const zoneError = zoneChanged(formData, user);
  if (zoneError) return { error: zoneError };
  try {
    await sendFreeTimes(bookingId, user.id, formData.getAll("time").map(String));
    await run("UPDATE bookings SET learner_timezone = ? WHERE id = ?", user.timezone, bookingId);
  } catch (err) {
    if (err instanceof BookingError) return { error: err.message };
    throw err;
  }
  redirect(`/sessions/${bookingId}?timesSent=1`);
}

/** The learner isn't free in the next 14 days: the session stays as booked, and the artist decides to keep it or cancel. */
export async function notFreeAction(bookingId: string, _prev: CancelState): Promise<CancelState> {
  const user = await requireUser(["learner"], `/sessions/${bookingId}`);
  try {
    await notFreeForMove(bookingId, user.id);
  } catch (err) {
    if (err instanceof BookingError) return { error: err.message };
    throw err;
  }
  redirect(`/sessions/${bookingId}?notFree=1`);
}

/** The artist picks one of the learner's free times: the session moves there, for good. */
export async function pickFreeTimeAction(bookingId: string, _prev: CancelState, formData: FormData): Promise<CancelState> {
  const user = await requireUser(["expert"], `/sessions/${bookingId}`);
  const zoneError = zoneChanged(formData, user);
  if (zoneError) return { error: zoneError };
  const startsAt = String(formData.get("startsAt") ?? "");
  if (!startsAt) return { error: "Choose one of the times first." };
  try {
    await pickFreeTime(bookingId, user.id, startsAt);
    await run("UPDATE bookings SET artist_timezone = ? WHERE id = ?", user.timezone, bookingId);
  } catch (err) {
    if (err instanceof BookingError) return { error: err.message };
    throw err;
  }
  redirect(`/sessions/${bookingId}?picked=1`);
}
