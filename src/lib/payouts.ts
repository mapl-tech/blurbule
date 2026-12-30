import "server-only";
import { randomUUID } from "node:crypto";
import { all, one, run, tx, newId, nowIso } from "./db";
import { formatUsd } from "./money";
import { notifyPayout } from "./notifications";
import { mailTeamAlert } from "./mails";
import { applyArtistFeeTax, artistDebt, cardChargeGoing, chargeArtist, closeCheckouts, otherBalance, shareLeft } from "./payments";
import { accountProblem, accountWords, inSentence, payoutAccount } from "./payout-account";
import { taxReady, taxWait } from "./tax";
import { cancelTransfer, isPaidOut, isReturned, sendPayout, transferStatus, WiseError, WISE_LIVE, WISE_SANDBOX } from "./wise";
import { currencyPlural, formatMoney, rateWords, wiseFeeCents } from "./payout-routes";
import { AFTER_FORM_MISSING_SQL, remindAfterChecklists } from "./checklists";
import { runJob, timeUp } from "./job-runs";

// ---------------------------------------------------------------------------------------------
// Paying artists (the user, 2026-12-12). Each sale or session is its own payout, sent by Wise from Blurbule's balance
// once the learner's 72 hours to report a problem are up, and nothing is open on it (a problem report, a bank dispute).
// It's sent to the account they saved (a US bank account, a Wise account, or since 2026-12-15 a bank account in their
// own currency, which Wise changes it into), less anything they owe Blurbule, and they pay Wise's fee out of it. Once
// sent it can't be taken back: a later refund that was their fault is something they owe (payments.chargeArtist).
//
// There's no minimum payout (the user, 2026-12-13), but a share that wouldn't cover Wise's fee can't be sent on its own:
// it waits and goes with the next one. Shares of an artist who hasn't saved their account details, or signed their tax
// form (lib/tax.ts), wait for them.
// ---------------------------------------------------------------------------------------------

/**
 * Whether `cents` is too small to send to an account in `currency`: not more than Wise's fee for it (its fee for the
 * currency, from its quotes: lib/payout-routes.ts). It waits and goes with the next payout.
 */
export const tooSmallToSend = (currency: string | null | undefined, cents: number) => cents <= wiseFeeCents(currency, cents);

export type Payout = {
  id: string;
  expert_id: string;
  amount_cents: number;
  fee_cents: number | null;
  received_cents: number | null;
  destination: string;
  status: "sending" | "sent" | "paid" | "failed" | "returned";
  wise_recipient_id: string | null;
  wise_quote_id: string | null;
  wise_transfer_id: string | null;
  customer_tx_id: string;
  error: string | null;
  attempts: number;
  created_at: string;
  sent_at: string | null;
  settled_at: string | null;
  /** When a send began (send, stopPayoutFor): nobody else touches it for SENDING_MINUTES. */
  sending_at: string | null;
  /** Its account's currency: 'USD', or the one Wise changed it into (2026-12-15). */
  currency: string;
  /** What reached the account in that currency, after Wise's fee (received_cents is in US cents). */
  received_amount: number | null;
  /** US$1 in that currency, at the rate Wise changed it at (1 for US dollars). */
  rate: number | null;
  /** What came back of it, in US cents, once Wise has said (its refund webhook: noteReturned); null until then. */
  returned_cents?: number | null;
};

/** SQL, true for a payment (aliased p) whose artist's share must wait: a problem reported, or a bank dispute not settled. */
/**
 * SQL, true for a dispute (aliased d) not settled: the bank hasn't decided, or it took the money and our team hasn't
 * ruled whose fault it was. An inquiry the bank closed without taking the money ('warning_closed') is settled.
 */
export const DISPUTE_OPEN_SQL = `((d.outcome IS NULL AND d.status != 'warning_closed') OR (d.outcome = 'lost' AND d.ruling IS NULL))`;

export const ON_HOLD_SQL = `(EXISTS (SELECT 1 FROM problem_reports r WHERE r.payment_id = p.id AND r.status = 'open')
  OR EXISTS (SELECT 1 FROM disputes d WHERE d.payment_id = p.id AND ${DISPUTE_OPEN_SQL})
  OR EXISTS (SELECT 1 FROM refund_retries rr WHERE rr.payment_id = p.id AND rr.done_at IS NULL)
  OR (p.kind = 'live' AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = p.ref_id AND ${AFTER_FORM_MISSING_SQL("b")}))
  OR (p.provider = 'apple' AND p.apple_paid_at IS NULL))`;

/**
 * SQL, true for a payout (aliased po) with a sale in it whose learner's bank disputed it: not settled yet, or ruled the
 * artist's fault. It isn't sent meanwhile; once ruled theirs, it's stopped (stopPayoutFor).
 */
const PAYOUT_HELD_SQL = `EXISTS (SELECT 1 FROM payments hp JOIN disputes d ON d.payment_id = hp.id
  WHERE hp.payout_id = po.id AND (${DISPUTE_OPEN_SQL} OR d.ruling = 'artist'))`;
const payoutHeld = async (payoutId: string) => !!await one(`SELECT 1 FROM payouts po WHERE po.id = ? AND ${PAYOUT_HELD_SQL}`, payoutId);

/** What a held payout's error says (the admin page reads it), and a stopped one's (stopPayoutFor). */
export const HELD_WORDS = "Waiting: a learner’s bank disputed a sale in it";
export const STOPPED_WORDS = "Stopped before it was sent: a learner’s bank took back a sale in it";

/**
 * Failed sends are tried again hourly for as long as it takes (the user, 2026-12-15: "retry hourly (as long as there is
 * no charge) and notify the team/admin after 3 failures"). Only failures on our side are: Wise couldn't be reached, or
 * Blurbule's balance couldn't pay it. Neither costs anything: Wise takes its fee only from a transfer that's paid for,
 * which is then on its way, and a quote, a transfer not paid for, and a payment it turned down are free. One Wise
 * refused (the artist's details) or their bank sent back isn't tried again until they've saved their details again. Our
 * team is emailed at the 3rd failed try, then daily (lib/team-reminders.ts).
 */
export const PAYOUT_ALERT_TRIES = 3;

/** A send that began longer ago than this has stopped half way (the server restarted, say). */
const SENDING_MINUTES = 10;
const sendingSince = () => new Date(Date.now() - SENDING_MINUTES * 60_000).toISOString();

/** SQL, true for a payment (aliased p) whose share is the artist's now: its 72 hours are up. */
const DUE_SQL = `EXISTS (SELECT 1 FROM ledger e WHERE e.payment_id = p.id AND e.type = 'earning' AND e.available_at <= ?)`;

/**
 * SQL, true for a payment (aliased p) whose share may be sent. A sale made with the test card form took no money, so once
 * payouts send real money (Wise live, not its sandbox) its share is never sent: it waits for the launch-day clean-up.
 * Nor one paid through Stripe while its keys are test ones (a 4242 card, so no money either): with Wise live and Stripe
 * not, no card sale is paid out (logic audit 2026-12-18, #30).
 */
const STRIPE_LIVE = /^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY?.trim() ?? "");
// A tutorial bought in the iPhone app is real money only when Apple's Production environment made it: TestFlight, App
// Review (Sandbox) and StoreKit testing (Xcode) cost nothing (lib/app-tutorials.ts).
const APPLE_REAL_SQL = "(p.provider <> 'apple' OR p.apple_environment = 'Production')";
const PAYABLE_SQL = WISE_LIVE && !WISE_SANDBOX ? `${STRIPE_LIVE ? "p.provider <> 'test'" : "p.provider NOT IN ('test','stripe')"} AND ${APPLE_REAL_SQL}` : "1 = 1";

let running = false;

/**
 * Sends every share that's due (or only `expertId`'s): run by the scheduled jobs, and when an artist saves their
 * account details. Safe to run twice at once: a payout is claimed in the database before Wise is asked.
 */
export async function releaseDuePayouts(expertId?: string) {
  if (running) return { sent: 0 };
  running = true;
  let sent = 0;
  try {
    const now = nowIso();
    const due = await all<{ id: string; expert_id: string; kind: string; ref_id: string }>(
      `SELECT p.id, p.expert_id, p.kind, p.ref_id FROM payments p
        WHERE p.kind IN ('video','live') AND p.status IN ('paid','refunded') AND p.transfer_ref IS NULL AND ${PAYABLE_SQL}
          AND ${DUE_SQL} AND NOT ${ON_HOLD_SQL} ${expertId ? "AND p.expert_id = ?" : ""}
        ORDER BY (SELECT MIN(e.available_at) FROM ledger e WHERE e.payment_id = p.id AND e.type = 'earning')`,
      now,
      ...(expertId ? [expertId] : []),
    );
    // A session's pay is let go now: its recording can be made smaller (video-jobs).
    for (const d of due) if (d.kind === "live") await run("UPDATE bookings SET pay_released_at = COALESCE(pay_released_at, ?) WHERE id = ?", now, d.ref_id);
    const byArtist = new Map<string, string[]>();
    for (const d of due) byArtist.set(d.expert_id, [...(byArtist.get(d.expert_id) ?? []), d.id]);
    for (const [artist, ids] of byArtist) {
      if (timeUp()) break;
      try {
        sent += await payArtist(artist, ids);
      } catch (err) {
        console.error(`[payouts] Paying artist ${artist} failed.`, err);
      }
    }
    // Failed sends tried again, and sent ones followed up at Wise: hourly, however often the jobs run (lib/job-runs.ts).
    await runJob("payout-checks", 60 * 60_000, 10 * 60_000, async () => {
      await retryFailed();
      await followSent();
    });
    await remindAfterChecklists();
  } finally {
    running = false;
  }
  return { sent };
}

/**
 * One artist's due shares, oldest first, each its own payout. A share that goes to what they owe isn't sent; one too
 * small to send waits for the next. Returns how many payouts were sent.
 */
async function payArtist(expertId: string, ids: string[]) {
  const account = await payoutAccount(expertId);
  if (!account) return 0;
  // Their bank sent a payout back, or Wise refused one: nothing more until they've saved their details again.
  if (accountProblem(account)) return 0;
  // Their tax information comes first (lib/tax.ts), and with it the GST/HST on our fees of any sale made before it.
  if (!await taxReady(expertId)) return 0;
  for (const id of ids) await applyArtistFeeTax(id);
  let group: string[] = [];
  let made = 0;
  // What they owed as a learner that their earnings paid (below), to tell them once.
  const learnerPaid: number[] = [];
  for (const id of ids) {
    if (timeUp()) break;
    group.push(id);
    const claimed = await tx(async () => {
      // Claimed: still not sent, each one (another run may have sent it meanwhile).
      const open: string[] = [];
      for (const g of group) if (await one("SELECT 1 FROM payments WHERE id = ? AND transfer_ref IS NULL", g)) open.push(g);
      if (!open.length) return { kind: "done" as const };
      const shares: { id: string; cents: number }[] = [];
      for (const g of open) shares.push({ id: g, cents: Math.max(0, await shareLeft(g)) });
      const total = shares.reduce((s, x) => s + x.cents, 0);
      const going = await cardChargeGoing(expertId);
      // What they owe as a learner (a bank dispute our team ruled theirs) comes off what they earn too (the user,
      // 2026-12-19), each debt whole and oldest first, as far as this payout goes after what they owe as an artist: it's
      // paid from these earnings, so it's on their artist balance and paid off as a learner.
      if (!going) {
        let room = total + (await otherBalance(expertId));
        for (const c of await all<{ id: string; amount_cents: number; reason: string }>(
          "SELECT id, amount_cents, reason FROM learner_charges WHERE user_id = ? AND paid_at IS NULL ORDER BY created_at",
          expertId,
        )) {
          if (c.amount_cents > room) break;
          const line = newId();
          await run(
            "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at, charge_key) VALUES (?, ?, NULL, 'charge', ?, ?, ?, ?)",
            line, expertId, -c.amount_cents, `Paid from your earnings: what you owed as a learner (${c.reason.replace(/^./, (x) => x.toLowerCase())})`, nowIso(), `learner-charge:${c.id}`,
          );
          await run("UPDATE learner_charges SET paid_at = ?, paid_ledger_id = ? WHERE id = ? AND paid_at IS NULL", nowIso(), line, c.id);
          learnerPaid.push(c.amount_cents);
          room -= c.amount_cents;
        }
      }
      // Below zero: what they owe; above: money of theirs not sent yet. Either goes with this payout. Not what they owe
      // while a charge to their card for it is going through: that pays it, so it isn't taken from this payout too.
      const other = await otherBalance(expertId);
      const amount = total + (other < 0 && going ? 0 : other);
      if (amount <= 0) {
        // All of it went to what they owe: nothing to send, and the debt is that much smaller.
        for (const s of shares) await run("UPDATE payments SET transfer_ref = 'debt', deducted_cents = ? WHERE id = ?", s.cents, s.id);
        return total > 0 && other < 0 ? { kind: "debt" as const, cents: total, rest: 0 } : { kind: "done" as const };
      }
      // Not enough to cover Wise's fee on its own (its fee for their account's currency): it goes with their next share.
      // What they owe is still paid from it now, though, and only the rest waits, as money of theirs that goes with their
      // next payout (otherBalance): "anything still owing comes off their next payments" (the user, 2026-12-12; logic
      // audit 2026-12-18, #17: the debt used to stay owed, so unpaid look spots could be deleted meanwhile).
      if (tooSmallToSend(account.currency, amount)) {
        if (amount >= total) return { kind: "wait" as const };
        let deducted = total - amount;
        for (const s of [...shares].reverse()) {
          const off = Math.min(deducted, s.cents);
          deducted -= off;
          await run("UPDATE payments SET transfer_ref = 'debt', deducted_cents = ? WHERE id = ?", off, s.id);
        }
        return { kind: "debt" as const, cents: total - amount, rest: amount };
      }
      const payoutId = newId();
      await run(
        `INSERT INTO payouts (id, expert_id, amount_cents, destination, status, wise_recipient_id, customer_tx_id, currency)
         VALUES (?, ?, ?, ?, 'sending', ?, ?, ?)`,
        payoutId, expertId, amount, accountWords(account), account.wise_recipient_id, randomUUID(), account.currency || "USD",
      );
      // What came off for something they owed, from the newest share first.
      let deducted = Math.max(0, total - amount);
      for (const s of [...shares].reverse()) {
        const off = Math.min(deducted, s.cents);
        deducted -= off;
        await run("UPDATE payments SET transfer_ref = ?, payout_id = ?, deducted_cents = ? WHERE id = ?", `wise:${payoutId}`, payoutId, off, s.id);
      }
      await run(
        "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at, payout_id) VALUES (?, ?, ?, 'payout', ?, ?, ?, ?)",
        newId(), expertId, shares.length === 1 ? shares[0].id : null, -amount, `Sent by Wise to your ${inSentence(accountWords(account))}`, nowIso(), payoutId,
      );
      return { kind: "send" as const, payoutId, took: amount < total };
    });
    if (claimed.kind === "wait") continue;
    group = [];
    // What they owe came off it: a card checkout they opened to pay the same debt closes, here and at Stripe, so it isn't
    // paid twice (logic audit 2026-12-18, #3; one paid anyway gets back what was no longer owed: payments.markPaid).
    if (claimed.kind === "debt" || (claimed.kind === "send" && claimed.took)) {
      await closeCheckouts("kind = 'settle' AND user_id = ? AND COALESCE(settle_side, 'artist') = 'artist'", expertId)
        .catch((err) => console.error(`[payouts] Couldn't close artist ${expertId}'s checkout for what they owed.`, err));
    }
    if (claimed.kind === "debt") {
      // They're told, as they would be of a payout.
      const left = await artistDebt(expertId);
      await notifyPayout(expertId, {
        title: "Your earnings paid what you owed",
        body:
          `${formatUsd(claimed.cents)} of your earnings went towards what you owed Blurbule, so nothing was sent this time. ${left > 0 ? `You still owe ${formatUsd(left)}.` : "It’s all paid."}` +
          (claimed.rest > 0 ? ` The other ${formatUsd(claimed.rest)} is too little to send on its own, so it goes with your next payout.` : ""),
        path: "/studio/payouts?tab=card#owed",
      }).catch((err) => console.error(`[payouts] Couldn't tell artist ${expertId} their earnings paid what they owed.`, err));
    }
    if (claimed.kind === "send" && (await send(claimed.payoutId))) made++;
  }
  if (learnerPaid.length) {
    const paid = learnerPaid.reduce((s, c) => s + c, 0);
    learnerPaid.length = 0;
    // A card checkout they opened to pay it closes, so it isn't paid twice.
    await closeCheckouts("kind = 'settle' AND user_id = ? AND settle_side = 'learner'", expertId)
      .catch((err) => console.error(`[payouts] Couldn't close ${expertId}'s checkout for what they owed as a learner.`, err));
    await notifyPayout(expertId, {
      title: "Your earnings paid what you owed as a learner",
      body: `${formatUsd(paid)} of your earnings paid what you owed Blurbule after a bank dispute, so you can buy tutorials and book sessions again.`,
      path: "/payments",
    }).catch((err) => console.error(`[payouts] Couldn't tell ${expertId} their earnings paid what they owed as a learner.`, err));
  }
  return made;
}

/** Asks Wise to send a claimed payout. True when it went. */
async function send(payoutId: string) {
  const p = await one<Payout>("SELECT * FROM payouts WHERE id = ?", payoutId);
  // Settled already: an undone payout (Wise refused it, or the bank sent it back) is never sent again. Its money is the
  // artist's again in the ledger and its shares go out in a new payout, so sending it too would pay them twice.
  if (!p || p.settled_at || (p.status !== "sending" && p.status !== "failed") || !p.wise_recipient_id) return false;
  // A learner's bank disputed a sale in it: it waits until that's settled (and is stopped if it was the artist's fault).
  if (await payoutHeld(p.id)) {
    await run("UPDATE payouts SET status = 'failed', error = ? WHERE id = ? AND settled_at IS NULL", HELD_WORDS, p.id);
    return false;
  }
  // Tried again (it failed on our side) after the account it was made for was refused, sent a payout back, or replaced:
  // not sent there. Taken back once Wise is sure not to have it (stopUnsent), so its shares go to the account they have
  // now, or wait for one (logic audit 2026-12-18, #16).
  const account = await payoutAccount(p.expert_id);
  if (!account || accountProblem(account) || account.wise_recipient_id !== p.wise_recipient_id) {
    const replaced = !!account && !accountProblem(account);
    await stopUnsent(
      p,
      replaced ? "Not sent: the artist saved another account since" : "Not sent: the artist’s account needs saving again",
      replaced ? "A payout will go to the account you saved since" : "A payout waits for your account details",
    );
    return false;
  }
  // Ours to send: nobody else is sending it, or stopping it (stopPayoutFor), this minute.
  const mine =
    Number(
      (await run(
        "UPDATE payouts SET sending_at = ?, attempts = attempts + 1 WHERE id = ? AND settled_at IS NULL AND (sending_at IS NULL OR sending_at < ?)",
        nowIso(), p.id, sendingSince(),
      )).changes,
    ) > 0;
  if (!mine) return false;
  try {
    const r = await sendPayout({
      recipientId: p.wise_recipient_id,
      currency: p.currency,
      cents: p.amount_cents,
      customerTxId: p.customer_tx_id,
      reference: "Blurbule",
      // Wise has the transfer, not paid for yet: kept, so it can still be cancelled; and a last look before it's paid for.
      beforeFunding: async (transferId) => {
        await run("UPDATE payouts SET wise_transfer_id = ? WHERE id = ?", transferId, p.id);
        return !await payoutHeld(p.id) && !await one("SELECT 1 FROM payouts WHERE id = ? AND settled_at IS NOT NULL", p.id);
      },
    });
    const paid = isPaidOut(r.status);
    await run(
      `UPDATE payouts SET status = ?, fee_cents = ?, received_cents = ?, received_amount = ?, rate = ?, wise_quote_id = ?, wise_transfer_id = ?,
              error = NULL, sent_at = ?, settled_at = CASE WHEN ? THEN ? ELSE settled_at END, sending_at = NULL WHERE id = ?`,
      paid ? "paid" : "sent", r.feeCents, r.receivedCents, r.receivedAmount, r.rate, r.quoteId, r.transferId, nowIso(), paid ? 1 : 0, nowIso(), p.id,
    );
  } catch (err) {
    await run("UPDATE payouts SET sending_at = NULL WHERE id = ?", p.id);
    const e = err instanceof WiseError ? err : new WiseError((err as Error).message);
    if (e.code === "payout.held") {
      await run("UPDATE payouts SET status = 'failed', error = ? WHERE id = ? AND settled_at IS NULL", HELD_WORDS, p.id);
      return false;
    }
    console.error(`[payouts] Payout ${p.id} to artist ${p.expert_id} couldn't be sent.`, err);
    if (!e.retry) {
      // Wise refused it as it is (their details, most likely): undone, and nothing more goes to that account until they've
      // saved it again (accountProblem). Not when they've saved another account since: it goes there with the next run.
      await undo(p, `Wise couldn’t send it: ${e.message}`);
      if (e.code === "amount.too-small") return false;
      const same =
        Number((await run("UPDATE payout_accounts SET refused_at = ? WHERE expert_id = ? AND wise_recipient_id = ?", nowIso(), p.expert_id, p.wise_recipient_id)).changes) > 0;
      await notifyPayout(p.expert_id, {
        title: "We couldn’t send your payout",
        body: same
          ? `Wise couldn’t send ${formatUsd(p.amount_cents)} to your ${inSentence(p.destination)}. Check its details on the Payouts page and save them again, or add another account, and we’ll send it then.`
          : `Wise couldn’t send ${formatUsd(p.amount_cents)} to your ${inSentence(p.destination)}. We’ll send it to the account you’ve saved since.`,
        path: "/studio/payouts?tab=account",
      });
      return false;
    }
    // Never one saved as sent or paid meanwhile (logic audit 2026-12-18, #15).
    await run("UPDATE payouts SET status = 'failed', error = ? WHERE id = ? AND status IN ('sending','failed')", e.message.slice(0, 300), p.id);
    // Our side (Blurbule's Wise balance is short, or Wise is down): tried again next hour, at no cost. Our team hears at
    // the 3rd failed try (this one counted: attempts went up as it was claimed), then daily (lib/team-reminders.ts).
    if (p.attempts + 1 === PAYOUT_ALERT_TRIES) {
      const name = (await one<{ name: string }>("SELECT name FROM users WHERE id = ?", p.expert_id))?.name ?? "an artist";
      await mailTeamAlert(
        e.code === "balance.insufficient-funds"
          ? `Top up Wise: a payout to ${name} has failed ${PAYOUT_ALERT_TRIES} times`
          : `A payout to ${name} has failed ${PAYOUT_ALERT_TRIES} times`,
        [
          `Wise didn’t send ${formatUsd(p.amount_cents)} to ${name}: ${e.message}`,
          e.code === "balance.insufficient-funds"
            ? "Top up Blurbule’s Wise balance and it goes with the next try. It’s tried again every hour, which costs nothing until it goes."
            : "It’s tried again every hour, which costs nothing until it goes. If it keeps failing, check it on the Payouts tab.",
        ],
        "/admin/payments?show=attention#payouts",
        "orders",
      ).catch(() => {});
    }
    return false;
  }
  // Told once it's saved as sent, apart from sending it: a fault in telling them isn't a fault in the payout, which used
  // to be marked failed and sent again, with a second notice (logic audit 2026-12-18, #15).
  await tellArtistSent(p.id).catch((err) => console.error(`[payouts] Couldn't tell artist ${p.expert_id} that payout ${p.id} is on its way.`, err));
  return true;
}

/**
 * A payout that didn't reach the artist: the money is theirs again in the ledger, and its shares wait to be sent again.
 * Once: one undone already (by the hourly check and Wise's webhook at the same time, say) isn't put back twice. True
 * when it was undone now.
 */
async function undo(p: Payout, why: string, status: "failed" | "returned" = "failed", memo?: string): Promise<boolean> {
  return await tx(async () => {
    const mine =
      Number(
        (await run(
          "UPDATE payouts SET status = ?, error = ?, settled_at = ?, sending_at = NULL WHERE id = ? AND NOT (status IN ('failed','returned') AND settled_at IS NOT NULL)",
          status, why.slice(0, 300), nowIso(), p.id,
        )).changes,
      ) > 0;
    if (!mine) return false;
    await run(
      "INSERT INTO ledger (id, expert_id, payment_id, type, amount_cents, memo, available_at, payout_id) VALUES (?, ?, NULL, 'payout', ?, ?, ?, ?)",
      newId(), p.expert_id, p.amount_cents, memo ?? (status === "returned" ? "Your bank sent a payout back" : "A payout couldn’t be sent"), nowIso(), p.id,
    );
    await run("UPDATE payments SET transfer_ref = NULL, payout_id = NULL, deducted_cents = 0 WHERE payout_id = ?", p.id);
    return true;
  });
}

/** Payouts that failed on our side, tried again (Wise keeps it to one transfer: the same customer_tx_id). */
async function retryFailed() {
  // Not undone ones (settled_at): see send(). Nor held ones (a dispute): they wait without using up their tries, and
  // say so on the admin and Payouts pages instead of the last error.
  await run(
    `UPDATE payouts SET status = 'failed', error = ? WHERE status IN ('failed','sending') AND settled_at IS NULL
        AND (sending_at IS NULL OR sending_at < ?) AND COALESCE(error, '') <> ?
        AND id IN (SELECT po.id FROM payouts po WHERE ${PAYOUT_HELD_SQL})`,
    HELD_WORDS, sendingSince(), HELD_WORDS,
  );
  // Hourly, with no limit on tries (PAYOUT_ALERT_TRIES): a failed try costs nothing. The least tried first, so one that
  // keeps failing doesn't hold up the rest.
  const failed = await all<{ id: string }>(
    `SELECT po.id FROM payouts po WHERE po.status IN ('failed','sending') AND po.settled_at IS NULL AND po.created_at < ?
        AND NOT ${PAYOUT_HELD_SQL} ORDER BY po.attempts, po.created_at LIMIT 20`,
    new Date(Date.now() - 50 * 60_000).toISOString(),
  );
  for (const f of failed) {
    if (timeUp()) break;
    await send(f.id);
  }
}

/**
 * The first step in getting back a sale's pay when a learner's bank took the money and our team ruled it the artist's
 * fault (the user, 2026-12-13: reverse the transfer where we can, then their card, then what they owe). Their pay for
 * it is stopped if it hasn't reached them:
 *   "unsent"  – not in a payout yet: it never will be (disputes.ts marks it).
 *   "stopped" – in a payout Wise hasn't paid for (one that failed on our side, or waited on the dispute): the payout is
 *               undone, its transfer cancelled at Wise, and any other sales in it go out with the next run.
 *   "sent"    – it's left Blurbule's balance, or went to something they owed. Wise can cancel a transfer only before
 *               it's paid for, and ours are paid for as they're made; none can be pulled back from their bank.
 *   "pending" – it's being sent this minute, or Wise couldn't be reached: tried again by the scheduled jobs.
 */
export async function stopPayoutFor(paymentId: string): Promise<"unsent" | "stopped" | "sent" | "pending"> {
  const pay = await one<{ transfer_ref: string | null; payout_id: string | null }>("SELECT transfer_ref, payout_id FROM payments WHERE id = ?", paymentId);
  if (!pay?.transfer_ref || pay.transfer_ref === "none") return "unsent";
  if (!pay.payout_id) return "sent";
  const p = await one<Payout>("SELECT * FROM payouts WHERE id = ?", pay.payout_id);
  if (!p || p.status === "paid") return "sent";
  if (p.sending_at && p.sending_at >= sendingSince()) return "pending";
  if (p.status === "sent") {
    // Paid for already: a last try, though Wise allows a cancel only before that.
    const cancelled = p.wise_transfer_id ? await cancelTransfer(p.wise_transfer_id).catch(() => false) : false;
    if (!cancelled) return "sent";
    await undo(p, STOPPED_WORDS, "failed", "A payout was stopped before it was sent");
    return "stopped";
  }
  return await stopUnsent(p, STOPPED_WORDS, "A payout was stopped before it was sent");
}

/**
 * A payout Wise hasn't sent (it failed on our side, or waits on a dispute) taken back: not paid for, unless Wise was paid
 * and we never heard back, so Wise is asked first. Undone (`why` for our team, `memo` the artist's line), so its shares go
 * out again; "sent" when Wise had it after all, "pending" when it's being sent or Wise couldn't be reached this minute.
 */
async function stopUnsent(p: Payout, why: string, memo: string): Promise<"stopped" | "sent" | "pending"> {
  // Taken out of send()'s hands first, so nothing pays for it meanwhile.
  const mine =
    Number(
      (await run("UPDATE payouts SET sending_at = ? WHERE id = ? AND settled_at IS NULL AND (sending_at IS NULL OR sending_at < ?)", nowIso(), p.id, sendingSince())).changes,
    ) > 0;
  if (!mine) return "pending";
  try {
    if (p.wise_transfer_id) {
      let state = await transferStatus(p.wise_transfer_id);
      if (state === "incoming_payment_waiting") {
        if (!(await cancelTransfer(p.wise_transfer_id))) {
          await run("UPDATE payouts SET sending_at = NULL WHERE id = ?", p.id);
          return "pending";
        }
        state = "cancelled";
      }
      if (!isReturned(state)) {
        // Paid for after all: it's on its way to them, and followed until it arrives (followSent).
        const paid = isPaidOut(state);
        await run(
          "UPDATE payouts SET status = ?, error = NULL, sent_at = COALESCE(sent_at, ?), settled_at = CASE WHEN ? THEN ? ELSE settled_at END, sending_at = NULL WHERE id = ?",
          paid ? "paid" : "sent", nowIso(), paid ? 1 : 0, nowIso(), p.id,
        );
        return "sent";
      }
    }
    await undo(p, why, "failed", memo);
    return "stopped";
  } catch (err) {
    console.error(`[payouts] Couldn't stop payout ${p.id}; trying again later.`, err);
    await run("UPDATE payouts SET sending_at = NULL WHERE id = ?", p.id);
    return "pending";
  }
}

/** Follows payouts on their way until Wise has paid them out, or their bank sends one back. */
async function followSent() {
  // A bank can send a payout back a few days after Wise has paid it out, so paid ones are followed for a week.
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  // Those on their way first, then 50 of the week's paid ones, a different 50 each hour, so all of them are looked at
  // however many there are (logic audit 2026-12-18, #18: the same 50 oldest were read every time, and newer ones,
  // with any bank sending one back, never were).
  const onWay = await all<Payout>("SELECT * FROM payouts WHERE wise_transfer_id IS NOT NULL AND status = 'sent' ORDER BY created_at LIMIT 100");
  const paidCount = Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM payouts WHERE wise_transfer_id IS NOT NULL AND status = 'paid' AND settled_at > ?", week))?.n ?? 0);
  const from = paidCount > 50 ? (Math.floor(Date.now() / 3_600_000) * 50) % paidCount : 0;
  const paid = await all<Payout>(
    "SELECT * FROM payouts WHERE wise_transfer_id IS NOT NULL AND status = 'paid' AND settled_at > ? ORDER BY settled_at, id LIMIT 50 OFFSET ?",
    week, from,
  );
  for (const p of [...onWay, ...paid]) {
    if (timeUp()) break;
    let state: string;
    try {
      state = await transferStatus(p.wise_transfer_id!);
    } catch (err) {
      console.error(`[payouts] Couldn't follow payout ${p.id}.`, err);
      continue;
    }
    await settleState(p, state);
  }
}

/**
 * A payout's state at Wise, acted on (followSent, hourly, and Wise's webhook as it changes: lib/wise-events.ts): paid out,
 * cancelled by Wise (sent again), or sent back by their bank (theirs again, and their account to check). Each once.
 */
export async function settleState(p: Payout, state: string) {
  if (p.status !== "sent" && p.status !== "paid") return;
  {
    if (p.status === "sent" && isPaidOut(state)) await run("UPDATE payouts SET status = 'paid', settled_at = ? WHERE id = ? AND status = 'sent'", nowIso(), p.id);
    else if (state === "cancelled") {
      // Wise cancelled it (not their bank): the money is back in Blurbule's balance and nothing is wrong with their
      // account, so their shares go out again with the next run, and our team hears, to see why.
      if (!(await undo(p, "Wise cancelled the transfer", "failed", "A payout was cancelled by Wise and will be sent again"))) return;
      await mailTeamAlert(
        "Wise cancelled a payout",
        [`Wise cancelled a transfer of ${formatUsd(p.amount_cents)} to ${p.destination} (payout ${p.id}). It’s sent again with the next run; check Wise for why it was cancelled.`],
        "/admin/payments?show=attention#payouts",
        "orders",
      ).catch(() => {});
    } else if (isReturned(state)) {
      // In full for now: what came back, if it's less, once Wise says (noteReturned).
      if (!(await undo(p, `Wise: ${state.replaceAll("_", " ")}`, "returned"))) return;
      // The account it went to, unless they've saved another since (that one is fine as far as we know).
      const same =
        Number((await run("UPDATE payout_accounts SET returned_at = ? WHERE expert_id = ? AND wise_recipient_id = ?", nowIso(), p.expert_id, p.wise_recipient_id)).changes) > 0;
      await notifyPayout(p.expert_id, {
        title: "Your bank sent a payout back",
        body: same
          ? `${formatUsd(p.amount_cents)} we sent to your ${inSentence(p.destination)} came back. Check its details on the Payouts page and save them again, or add another account, and we’ll send it again.`
          : `${formatUsd(p.amount_cents)} we sent to your ${inSentence(p.destination)} came back. We’ll send it to the account you’ve saved since.`,
        path: "/studio/payouts?tab=account",
      });
    }
  }
}

/**
 * What came back of a payout Wise refunded (its transfers#refund webhook: lib/wise-events.ts), `amount` in `currency`,
 * the one it was sent from (US dollars). A payout that came back was put back on the artist's balance in full
 * (settleState); when less came back (fees banks along the way kept, say), the rest comes off their balance, with a note
 * saying why (the user, 2026-12-19, #5: "put back what came back, with a note"). Once per payout. "waiting": Wise
 * doesn't show it as sent back yet, so it's tried again; "done" otherwise, a transfer of nobody's included.
 */
export async function noteReturned(transferId: string, amount: number, currency: string): Promise<"done" | "waiting"> {
  let p = await one<Payout>("SELECT * FROM payouts WHERE wise_transfer_id = ?", transferId);
  if (!p) return "done";
  // Its refund before its new state reached us: its state first, as the hourly check would.
  if (p.status === "sent" || p.status === "paid") {
    await settleState(p, await transferStatus(transferId));
    p = (await one<Payout>("SELECT * FROM payouts WHERE id = ?", p.id))!;
    if (p.status === "sent" || p.status === "paid") return "waiting";
  }
  // Only one that was put back (in full) can come back short: not one that failed before it left (nothing to refund).
  if ((p.status !== "returned" && p.status !== "failed") || !p.settled_at || p.returned_cents != null) return "done";
  const cents = Math.round(amount * 100);
  const odd = currency.toUpperCase() !== "USD" || !Number.isFinite(cents) || cents <= 0 || cents > p.amount_cents;
  // Kept once, as what came back: all of it when what Wise says doesn't add up, and our team is told to check.
  const back = odd ? p.amount_cents : cents;
  const mine = Number((await run("UPDATE payouts SET returned_cents = ? WHERE id = ? AND returned_cents IS NULL", back, p.id)).changes) > 0;
  if (!mine) return "done";
  if (odd) {
    await mailTeamAlert(
      "Check a payout Wise refunded",
      [
        `Wise says ${amount} ${currency || "(no currency)"} came back of a ${formatUsd(p.amount_cents)} payout to ${p.destination} (payout ${p.id}, Wise transfer ${transferId}). That doesn’t add up, so the artist kept all of it back on their balance. Check the transfer at Wise.`,
      ],
      "/admin/payments?show=attention#payouts",
      "orders",
    ).catch(() => {});
    return "done";
  }
  const short = p.amount_cents - back;
  if (short <= 0) return "done";
  // What they owe, from what's sent to them next: not charged to their card at once, as a fee would be.
  await chargeArtist(
    p.expert_id,
    { key: `payout-back:${p.id}`, cents: short, memo: `Bank fees on a payout sent back: ${formatUsd(back)} of ${formatUsd(p.amount_cents)} came back` },
    { collect: false },
  );
  const exchange = p.currency && p.currency !== "USD" ? " and currency exchange" : "";
  await notifyPayout(p.expert_id, {
    title: "Less came back from your returned payout",
    body: `Your bank sent back ${formatUsd(back)} of the ${formatUsd(p.amount_cents)} we sent to your ${inSentence(p.destination)}. Banks along the way kept the other ${formatUsd(short)} in fees${exchange}, because the payout couldn’t be paid into that account, so it comes off what we send you next.`,
    path: "/studio/payouts?tab=account",
  }).catch((err) => console.error(`[payouts] Couldn't tell artist ${p.expert_id} what came back of payout ${p.id}.`, err));
  return "done";
}

/** The artist hears that it's on its way: how much, Wise's fee, what reaches them, where, and that it can take days. */
async function tellArtistSent(payoutId: string) {
  const p = await one<Payout>("SELECT * FROM payouts WHERE id = ?", payoutId);
  if (!p) return;
  const sales = await all<{ kind: string; title: string | null; learner: string; deducted_cents: number }>(
    `SELECT p.kind, l.title, u.display_name AS learner, p.deducted_cents FROM payments p
       LEFT JOIN looks l ON p.kind = 'video' AND l.id = p.ref_id JOIN users u ON u.id = p.user_id WHERE p.payout_id = ?`,
    p.id,
  );
  const what =
    sales.length === 1
      ? sales[0].kind === "video"
        ? `your tutorial “${sales[0].title ?? "tutorial"}”, bought by ${sales[0].learner}`
        : `your live session with ${sales[0].learner}`
      : sales.length > 1
        ? `${sales.length} sales`
        : "money of yours we were holding";
  const off = sales.reduce((s, x) => s + x.deducted_cents, 0);
  await notifyPayout(p.expert_id, {
    title: `${formatUsd(p.amount_cents)} is on its way to you`,
    body:
      `We’ve sent ${formatUsd(p.amount_cents)} for ${what}${off > 0 ? `, after ${formatUsd(off)} came off for what you owed` : ""}. ` +
      `${arrivalWords(p, inSentence(p.destination))} ` +
      "It can take a few working days to show in your account." +
      // Without Wise's live keys nothing is really sent, as the Payouts page says (test copies only).
      (WISE_LIVE && !WISE_SANDBOX ? "" : " Test mode: no real money moved."),
    path: "/studio/earnings",
  });
}

/**
 * What reaches the artist from a payout, after Wise's fee: "Wise’s fee is $1.13, so $48.87 reaches your checking account
 * ending 6789", or, changed into another currency, "Wise’s fee is $1.03, and it changes the rest into Canadian dollars at
 * $1 = CA$1.4412, so CA$70.62 reaches your Canadian dollar account ending 6789". `to`: where, already in a sentence.
 */
export function arrivalWords(p: Pick<Payout, "amount_cents" | "fee_cents" | "received_cents" | "currency" | "received_amount" | "rate">, to: string) {
  const fee = p.fee_cents ?? 0;
  if (p.currency && p.currency !== "USD" && p.received_amount != null) {
    return `Wise’s fee is ${formatUsd(fee)}, and it changes the rest into ${currencyPlural(p.currency)}${p.rate ? ` at ${rateWords(p.currency, p.rate)}` : ""}, so ${formatMoney(p.currency, p.received_amount)} reaches your ${to}.`;
  }
  return `Wise’s fee is ${formatUsd(fee)}, so ${formatUsd(p.received_cents ?? p.amount_cents - fee)} reaches your ${to}.`;
}

/** An artist's payouts, newest first, for their Earnings and Payouts pages. */
export async function payoutsFor(expertId: string, limit = 50) {
  return await all<Payout>("SELECT * FROM payouts WHERE expert_id = ? ORDER BY created_at DESC LIMIT ?", expertId, limit);
}

/** Every payout, newest first, for the admin page, those that need someone first. */
export async function recentPayouts(limit = 50) {
  return await all<Payout & { name: string }>(
    `SELECT po.*, u.name FROM payouts po JOIN users u ON u.id = po.expert_id
      ORDER BY CASE WHEN po.status IN ('failed','returned') THEN 0 ELSE 1 END, po.created_at DESC LIMIT ?`,
    limit,
  );
}

/** Where one sale's artist share stands, in words for the artist. */
export type ShareState =
  | { kind: "session" }
  | { kind: "window"; until: string }
  /** apple: bought in the iPhone app, and Apple hasn't paid Blurbule for that month's sales yet (lib/app-tutorials.ts). */
  | { kind: "held"; why: "report" | "dispute" | "checklist" | "refund" | "apple" }
  | { kind: "held"; why: "fix"; until: string }
  /** problem: they have one, but Wise refused a payout to it or their bank sent one back (accountProblem). */
  | { kind: "account"; problem?: boolean }
  /** Why their tax information holds it (tax.taxWait): none given, or only an old W-9 or W-8BEN. */
  | { kind: "tax"; why?: "missing" | "old" }
  | { kind: "small"; fee: number }
  | { kind: "ready" }
  /**
   * held: the payout waits on a learner's bank dispute of a sale in it; a 'failed' one otherwise failed on our side.
   * local: what reached an account in another currency, in that currency (received is in US cents).
   */
  | { kind: "sent"; at: string | null; received: number | null; status: Payout["status"]; held?: boolean; local?: { amount: number; currency: string } | null }
  | { kind: "debt" }
  /** Too small for Wise to send, given up when they deleted their artist profile (payments.giveUpShares). */
  | { kind: "given-up" }
  | { kind: "none" };

/** Each of an artist's recent sales with its share and where it stands; only `paymentId`, when it's given. */
export async function saleStates(expertId: string, limit = 40, paymentId?: string) {
  const rows = await all<{
    id: string; kind: "video" | "live"; ref_id: string; paid_at: string; status: string; transfer_ref: string | null; refunded_cents: number;
    total_cents: number; title: string | null; learner: string; available_at: string | null; on_hold_report: number; on_hold_dispute: number;
    payout_status: Payout["status"] | null; payout_sent_at: string | null; payout_received: number | null; payout_amount: number | null; deducted_cents: number;
    payout_currency: string | null; payout_received_amount: number | null;
    fix_due_at: string | null; on_hold_checklist: number; payout_error: string | null; refund_owed: number; apple_wait: number;
    /** A live session's look and when it was (the Earnings page's table). */
    live_title: string | null; session_at: string | null;
  }>(
    `SELECT p.id, p.kind, p.ref_id, p.paid_at, p.status, p.transfer_ref, p.refunded_cents, p.total_cents, p.deducted_cents,
            l.title, u.display_name AS learner, lb.title AS live_title, bk.starts_at AS session_at,
            (SELECT MAX(e.available_at) FROM ledger e WHERE e.payment_id = p.id AND e.type = 'earning') AS available_at,
            EXISTS (SELECT 1 FROM problem_reports r WHERE r.payment_id = p.id AND r.status = 'open') AS on_hold_report,
            (SELECT f.due_at FROM fix_requests f JOIN problem_reports r ON r.id = f.report_id
              WHERE r.payment_id = p.id AND r.status = 'open' AND f.ready_at IS NULL AND f.closed_at IS NULL) AS fix_due_at,
            EXISTS (SELECT 1 FROM disputes d WHERE d.payment_id = p.id AND ${DISPUTE_OPEN_SQL}) AS on_hold_dispute,
            (p.kind = 'live' AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = p.ref_id AND ${AFTER_FORM_MISSING_SQL("b")})) AS on_hold_checklist,
            EXISTS (SELECT 1 FROM refund_retries rr WHERE rr.payment_id = p.id AND rr.done_at IS NULL) AS refund_owed,
            (p.provider = 'apple' AND p.apple_paid_at IS NULL) AS apple_wait,
            po.status AS payout_status, po.sent_at AS payout_sent_at, po.received_cents AS payout_received, po.amount_cents AS payout_amount,
            po.error AS payout_error, po.currency AS payout_currency, po.received_amount AS payout_received_amount
       FROM payments p JOIN users u ON u.id = p.user_id
       LEFT JOIN looks l ON p.kind = 'video' AND l.id = p.ref_id
       LEFT JOIN bookings bk ON p.kind = 'live' AND bk.id = p.ref_id
       LEFT JOIN looks lb ON lb.id = bk.look_id
       LEFT JOIN payouts po ON po.id = p.payout_id
      WHERE p.expert_id = ? AND p.kind IN ('video','live') AND p.paid_at IS NOT NULL${paymentId ? " AND p.id = ?" : ""}
      ORDER BY p.paid_at DESC LIMIT ?`,
    ...(paymentId ? [expertId, paymentId, limit] : [expertId, limit]),
  );
  const account = await payoutAccount(expertId);
  const problem = account ? !!accountProblem(account) : false;
  const tax = await taxWait(expertId);
  const now = nowIso();
  return Promise.all(rows.map(async (r) => {
    const share = Math.max(0, await shareLeft(r.id));
    let state: ShareState;
    if (r.transfer_ref?.startsWith("wise:")) {
      const status = r.payout_status ?? "sending";
      // Held: not sent yet, and waiting on a learner's bank dispute (send() won't pay for it meanwhile).
      const held = (status === "failed" || status === "sending") && (r.payout_error === HELD_WORDS || !!r.on_hold_dispute);
      const local = r.payout_currency && r.payout_currency !== "USD" && r.payout_received_amount != null ? { amount: r.payout_received_amount, currency: r.payout_currency } : null;
      state = { kind: "sent", at: r.payout_sent_at, received: r.payout_received, status, held, local };
    } else if (r.transfer_ref === "debt") state = { kind: "debt" };
    else if (r.transfer_ref === "given-up") state = { kind: "given-up" };
    else if (r.transfer_ref) state = share > 0 ? { kind: "sent", at: null, received: null, status: "paid" } : { kind: "none" };
    else if (share <= 0) state = { kind: "none" };
    else if (r.refund_owed) state = { kind: "held", why: "refund" };
    else if (r.on_hold_report) state = r.fix_due_at ? { kind: "held", why: "fix", until: r.fix_due_at } : { kind: "held", why: "report" };
    else if (r.on_hold_dispute) state = { kind: "held", why: "dispute" };
    else if (r.on_hold_checklist) state = { kind: "held", why: "checklist" };
    else if (r.apple_wait) state = { kind: "held", why: "apple" };
    else if (!r.available_at || r.available_at.startsWith("9999")) state = { kind: "session" };
    else if (r.available_at > now) state = { kind: "window", until: r.available_at };
    else if (!account) state = { kind: "account" };
    else if (problem) state = { kind: "account", problem: true };
    else if (tax) state = { kind: "tax", why: tax };
    else if (tooSmallToSend(account.currency, share)) state = { kind: "small", fee: wiseFeeCents(account.currency, share) };
    else state = { kind: "ready" };
    return { ...r, share, state };
  }));
}

/** Where an artist's share of one sale stands, if it's theirs (saleStates). */
export const shareState = async (expertId: string, paymentId: string) => (await saleStates(expertId, 1, paymentId))[0] ?? null;
