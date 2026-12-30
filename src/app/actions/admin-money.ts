"use server";

import { refresh } from "@/lib/refresh";
import { requireUser } from "@/lib/auth";
import { one, run, tx, newId, nowIso } from "@/lib/db";
import { artistCard, artistDebt, closeCheckouts, collectArtistDebt, learnerOwes } from "@/lib/payments";
import { notifyPayout } from "@/lib/notifications";
import { claimReminder, forgetUnsent } from "@/lib/reminders";
import { logAdmin } from "@/lib/admin-log";
import { formatUsd } from "@/lib/money";
import type { MoneyState } from "./admin";
import { asTyped } from "@/lib/form-text";

/**
 * Charges an artist's saved card again for what they owe (after a decline, once they've updated their card, say). The
 * artist is told either way, as when it's charged by itself (payments.collectArtistDebt).
 */
export async function chargeCardAgain(expertId: string, _prev: MoneyState): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  if (await artistDebt(expertId) <= 0) return { error: "They don’t owe anything now." };
  if (!await artistCard(expertId)) return { error: "They haven’t saved a card, so it comes off their next payouts." };
  const charged = await collectArtistDebt(expertId);
  refresh();
  if (charged <= 0) return { error: "Their card wasn’t charged: it was declined (they’ve been told), or a charge is already going through." };
  await logAdmin(me.id, "artist_card_charged", `Charged an artist’s card ${formatUsd(charged)} for what they owe, plus the card processing fee`, { type: "user", id: expertId });
  return { done: `Charged ${formatUsd(charged)}, plus the card processing fee.` };
}

// --- Chasing what's owed (the user, 2026-12-13: when a card can't be charged, "record the outstanding debt and recover
// it from future bookings or pursue reimbursement"). Reminders go once a day at most; every step is logged.

const REMIND_HOURS = 24;
const remindedLately = (at: string | null | undefined) => !!at && Date.parse(at) > Date.now() - REMIND_HOURS * 3_600_000;

/** Dollars typed in a form, as cents: null unless it's a positive amount like 12.50. */
function cents(value: FormDataEntryValue | null) {
  const text = String(value ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const c = Math.round(Number(text) * 100);
  return c > 0 ? c : null;
}

/** Reminds an artist what they owe Blurbule, by email and on their Notifications page, and how to pay it. */
export async function remindArtistToPay(expertId: string, _prev: MoneyState): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  const owed = await artistDebt(expertId);
  if (owed <= 0) return { error: "They don’t owe anything now." };
  if (remindedLately((await one<{ at: string | null }>("SELECT debt_reminded_at AS at FROM expert_profiles WHERE user_id = ?", expertId))?.at)) {
    return { error: "You reminded them in the last day. Wait a day before reminding them again." };
  }
  await run("UPDATE expert_profiles SET debt_reminded_at = ? WHERE user_id = ?", nowIso(), expertId);
  const card = await artistCard(expertId);
  const reminder = await claimReminder({ kind: "artist_debt", refId: expertId, userId: expertId, step: nowIso() });
  await notifyPayout(expertId, {
    reminder: reminder ?? undefined,
    title: `A reminder: you owe Blurbule ${formatUsd(owed)}`,
    body:
      `You owe Blurbule ${formatUsd(owed)}, and your Payouts page shows what it’s for. ` +
      `${card ? "If you update your card there" : "If you save a card there"}, we’ll charge it straight away; otherwise it comes off your next payouts. ` +
      "If something about it looks wrong, write to us from the Contact page.",
    path: "/studio/payouts?tab=card#owed",
  });
  await forgetUnsent(reminder);
  await logAdmin(me.id, "debt_reminded", `Reminded an artist they owe ${formatUsd(owed)}`, { type: "user", id: expertId });
  refresh();
  return { done: "Reminder sent." };
}

/**
 * Takes some or all of what an artist owes off their balance: they paid Blurbule another way (a bank transfer, say), or
 * our team writes it off. With a note for the records.
 */
export async function clearArtistDebt(expertId: string, _prev: MoneyState, formData: FormData): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  const amount = cents(formData.get("amount"));
  if (amount === null) return { error: "Enter the amount, such as 12.50." };
  const how = formData.get("how");
  if (how !== "paid" && how !== "waived") return { error: "Choose whether they paid it another way or you’re writing it off." };
  const note = asTyped(String(formData.get("note") ?? "")).trim().slice(0, 600);
  if (note.length < 3) return { error: "Say why, for the records." };
  // Checked and taken off together, so a second click can't take off more than they owe.
  const res = await tx(async () => {
    const owed = await artistDebt(expertId);
    if (owed <= 0) return "They don’t owe anything now.";
    if (amount > owed) return `They owe ${formatUsd(owed)}, so enter that much at most.`;
    await run(
      "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at, charge_key) VALUES (?, ?, NULL, 'payout', ?, ?, ?, ?)",
      newId(), expertId, amount,
      how === "paid" ? "You paid Blurbule another way" : amount === owed ? "Blurbule wrote off what you owed" : "Blurbule wrote off part of what you owed",
      nowIso(), `${how}:${newId()}`,
    );
    return null;
  });
  if (res) return { error: res };
  // A card checkout they opened for the old amount closes, here and at Stripe, so it can't be paid as well (logic audit
  // 2026-12-18, #3, #19); paying now starts one for what's left (payments.createSettlement).
  await closeCheckouts("kind = 'settle' AND user_id = ? AND COALESCE(settle_side, 'artist') = 'artist'", expertId);
  await logAdmin(
    me.id,
    how === "paid" ? "debt_paid_another_way" : "debt_written_off",
    `${how === "paid" ? "Recorded an artist paying" : "Wrote off"} ${formatUsd(amount)} of what they owed: ${note}`,
    { type: "user", id: expertId },
  );
  refresh();
  return { done: how === "paid" ? `Recorded ${formatUsd(amount)} as paid.` : `Wrote off ${formatUsd(amount)}.` };
}

/** Reminds a learner what they owe after a bank dispute that was theirs, and that they can't buy or book until it's paid. */
export async function remindLearnerToPay(chargeId: string, _prev: MoneyState): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  const c = await one<{ user_id: string; payment_id: string | null; reason: string; reminded_at: string | null; paid_at: string | null }>(
    "SELECT user_id, payment_id, reason, reminded_at, paid_at FROM learner_charges WHERE id = ?",
    chargeId,
  );
  if (!c || c.paid_at) return { error: "It’s been paid or written off already." };
  if (remindedLately(c.reminded_at)) return { error: "You reminded them in the last day. Wait a day before reminding them again." };
  await run("UPDATE learner_charges SET reminded_at = ? WHERE id = ?", nowIso(), chargeId);
  const owes = await learnerOwes(c.user_id);
  // Kept beside the disputed sale (its case file), so the record shows they were told.
  const reminder = await claimReminder({ kind: "learner_debt", refId: c.payment_id ?? chargeId, userId: c.user_id, step: nowIso() });
  await notifyPayout(c.user_id, {
    title: `A reminder: you owe Blurbule ${formatUsd(owes)}`,
    body: `${c.reason.replace(/\.$/, "")}. Please pay it on your Payments page; until then you can’t buy tutorials or book sessions. If your card was used without your permission, your bank can help you get the money back.`,
    path: "/payments",
    ref: c.payment_id,
    reminder: reminder ?? undefined,
  });
  await forgetUnsent(reminder);
  await logAdmin(me.id, "debt_reminded", `Reminded a learner they owe ${formatUsd(owes)}`, { type: "user", id: c.user_id });
  refresh();
  return { done: "Reminder sent." };
}

/** Writes off what a learner owes for one dispute, with a note for the records: they can buy and book again if it was all. */
export async function writeOffLearnerCharge(chargeId: string, _prev: MoneyState, formData: FormData): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  const note = asTyped(String(formData.get("note") ?? "")).trim().slice(0, 600);
  if (note.length < 3) return { error: "Say why, for the records." };
  const c = await one<{ user_id: string; amount_cents: number }>("SELECT user_id, amount_cents FROM learner_charges WHERE id = ?", chargeId);
  const done =
    !!c &&
    Number(
      (await run(
        "UPDATE learner_charges SET paid_at = ?, written_off_at = ?, written_off_by = ?, written_off_note = ? WHERE id = ? AND paid_at IS NULL",
        nowIso(), nowIso(), me.id, note, chargeId,
      )).changes,
    ) > 0;
  if (!done) return { error: "It’s been paid or written off already." };
  // A card checkout they opened for the old amount closes, here and at Stripe, so it can't be paid and kept (logic
  // audit 2026-12-18, #19); anything still owed is paid from a new one (payments.createSettlement).
  await closeCheckouts("kind = 'settle' AND user_id = ? AND settle_side = 'learner'", c.user_id);
  await logAdmin(me.id, "debt_written_off", `Wrote off ${formatUsd(c.amount_cents)} a learner owed: ${note}`, { type: "user", id: c.user_id });
  refresh();
  return { done: `Wrote off ${formatUsd(c.amount_cents)}.` };
}

/**
 * Apple has paid Blurbule for the iPhone app's sales up to a day (the end of the month its payment covers, from Apple's
 * payment email or App Store Connect's Payments page): the artists' shares of those sales can be sent now
 * (lib/app-tutorials.ts; the user, 2026-12-22: artists are paid for app sales "After Apple pays").
 */
export async function markApplePaid(_prev: MoneyState, formData: FormData): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  const day = String(formData.get("upTo") ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return { error: "Choose the last day Apple’s payment covers." };
  if (day > nowIso().slice(0, 10)) return { error: "That day hasn’t come yet: choose the last day Apple’s payment covers." };
  const { applePaidUpTo } = await import("@/lib/app-tutorials");
  const n = await applePaidUpTo(day);
  refresh();
  if (n === 0) return { error: "No app sales up to that day were waiting for Apple." };
  await logAdmin(me.id, "apple_paid", `Apple paid for the app’s sales up to ${day}: ${n} sale${n === 1 ? "" : "s"} let go to their artists`);
  const { releaseDuePayouts } = await import("@/lib/payouts");
  await releaseDuePayouts().catch((err) => console.error("[admin] Couldn't send payouts after Apple paid.", err));
  return { done: `${n === 1 ? "1 sale" : `${n} sales`} let go. Their artists’ shares go with the next payout run, once nothing else holds them.` };
}
