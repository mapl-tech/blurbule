import "server-only";
import { all, nowIso, one, run } from "./db";
import { logAdmin } from "./admin-log";
import { formatUsd } from "./money";
import { notifyModeration } from "./notifications";
import { lookLeftSale } from "./off-sale";
import { collectArtistDebt, staffRefund } from "./payments";
import { lookRemovableSql } from "./studio";

// "Remove for everyone and refund" (the user, 2026-12-12: "build it; what the artist earned from those sales is charged
// to the artist's card, else taken from the next payout"): a tutorial the law makes us remove, after a valid copyright
// complaint, say. The terms promise it: "If the law makes us remove one you bought … we'll refund what you paid for it".
// It's taken down, every buyer is refunded what's left of what they paid and can't watch it any more, and it's the
// artist's to pay, as for any refund that's their fault (their own content, terms: "Upload only content you made or have
// every right to use"): their share isn't sent, or is charged to their card (else off their next payouts), with the card
// processing fee on each sale and any applicable taxes (payments.staffRefund). Their card is charged once, after them all.

/** What the learner's refund email says. */
const LEARNER_NOTE = "We had to remove this tutorial from Blurbule for a legal reason, so it’s no longer in your library.";

export type Removal = {
  title: string;
  /** Sales refunded now, and how much went back in all. */
  refunded: number;
  cents: number;
  /** Sales that couldn't be refunded here (a bank dispute, say): our team refunds them by hand. */
  failed: { paymentId: string; error: string }[];
};

/** Removes a tutorial for everyone and refunds every buyer. `note` is our team's, for the artist and the records. */
export async function removeForEveryone(lookId: string, note: string, adminId: string): Promise<Removal | { error: string }> {
  const l = await one<{ expert_id: string; title: string; removed_at: string | null; removable: number }>(
    `SELECT expert_id, title, removed_at, ${lookRemovableSql("looks.id")} AS removable FROM looks WHERE id = ?`,
    lookId,
  );
  if (!l) return { error: "That tutorial isn’t on Blurbule any more." };
  if (!l.removable) return { error: "Nobody can watch it, and every sale of it is refunded already: there’s nothing left to remove." };
  // Off show and off sale first, so nobody buys it while the refunds go through. Waiting requests for it are declined.
  if (!l.removed_at) await run("UPDATE looks SET status = 'draft', removed_at = ?, removed_note = ? WHERE id = ?", nowIso(), note, lookId);
  await lookLeftSale(lookId, { tellArtist: true, actorId: adminId });

  const out: Removal = { title: l.title, refunded: 0, cents: 0, failed: [] };
  const sales = await all<{ id: string; total_cents: number; refunded_cents: number }>(
    "SELECT id, total_cents, refunded_cents FROM payments WHERE kind = 'video' AND ref_id = ? AND status = 'paid' AND refunded_cents < total_cents ORDER BY paid_at",
    lookId,
  );
  for (const s of sales) {
    const left = s.total_cents - s.refunded_cents;
    const res = await staffRefund(s.id, {
      amountCents: left,
      artistCents: left,
      reason: `Removed for everyone: ${note}`,
      adminId,
      removeAccess: true,
      artistFault: true,
      fault: "artist",
      learnerNote: LEARNER_NOTE,
      batch: true,
    });
    if ("error" in res) out.failed.push({ paymentId: s.id, error: res.error });
    else {
      out.refunded += 1;
      out.cents += res.cents;
    }
  }
  // Nobody watches it any more, whatever happened to their payment: refunded before with it kept, given by our team, or
  // one that couldn't be refunded here (our team refunds that by hand).
  await run("DELETE FROM purchases WHERE look_id = ?", lookId);
  // Once for all of it: what's owed is charged to their card, or comes off their next payouts if it can't be.
  await collectArtistDebt(l.expert_id).catch((err) => console.error(`[legal-removal] Charging artist ${l.expert_id}'s card failed.`, err));

  await notifyModeration(l.expert_id, {
    title: `Our team removed “${l.title}” for everyone`,
    body:
      `${note} It’s off Blurbule, and learners who bought it can’t watch it any more: ` +
      `${out.refunded === 1 ? "its buyer was" : "each buyer was"} refunded what they paid. ` +
      "Those refunds are yours to pay, as for any refund that was your fault: what you earned from those sales isn’t paid, or is charged to your card if it was paid already (or comes off your next payouts if your card can’t be charged), with the card processing fee on each sale and any applicable taxes. Your Earnings page lists each one. If you think we got this wrong, reply to our email.",
    path: "/studio/earnings",
    lookId,
  });
  await logAdmin(
    adminId,
    "look_removed_for_everyone",
    `“${l.title}” removed for everyone: ${note} ${out.refunded} sale${out.refunded === 1 ? "" : "s"} refunded (${formatUsd(out.cents)})` +
      (out.failed.length ? `; ${out.failed.length} couldn’t be refunded here` : ""),
    { type: "look", id: lookId },
  );
  return out;
}
