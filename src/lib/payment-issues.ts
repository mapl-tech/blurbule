import "server-only";
import { all, one, run } from "./db";
import { formatUsd } from "./money";
import { notifyPayout } from "./notifications";
import { artistCard, artistDebt, unsentShares } from "./payments";
import { accountProblem, accountWords, inSentence, payoutAccount } from "./payout-account";
import { cardName } from "./artist-card";
import { isCurrentTaxForm, taxProfile } from "./tax";
import { claimReminder, forgetUnsent } from "./reminders";
import { timeUp } from "./job-runs";
import { CARD_CHARGED } from "./card-words";
import { CARD_WORKS } from "./card-sql";

// ---------------------------------------------------------------------------------------------
// When an artist's payment details need them (the user, 2026-12-12: "once an account needs verification or is not valid
// they should be notified on the site and by email to update their payment method"): the account they're paid into
// (their bank sent a payout back, or Wise refused one), and the card for what they owe (declined, expired, expiring),
// plus an account they haven't added while their earnings wait for one, or a card they haven't saved while they sell.
// Each shows under the title of every Artist portal page (PaymentNote) and beside its form on the Payouts page, and is
// emailed once when it starts: a refused or returned payout and a declined card where they happen (payouts.ts,
// payments.collectArtistDebt), a card's expiry and waiting earnings by checkPaymentDetails, run with the money jobs.
// ---------------------------------------------------------------------------------------------

export type PaymentIssue = {
  key:
    | "account-returned" | "account-refused" | "no-account" | "no-tax" | "tax-hold" | "tax-renew" | "tax-renew-soon"
    | "gst-limit" | "card-declined" | "card-expired" | "card-expiring" | "no-card";
  /** Which form on the Payouts page fixes it. */
  about: "account" | "tax" | "card";
  title: string;
  body: string;
  href: string;
  cta: string;
  /** Payouts or charges are stopped until it's fixed; otherwise a heads-up. */
  urgent: boolean;
};

/**
 * The account we pay an artist into (about: "account"): missing, or a payout it sent back. Not on their Looks page,
 * where only what stops publishing shows (the user, 2026-12-20: its reminder taken off that page).
 */
export const ACCOUNT_ISSUES: readonly PaymentIssue["key"][] = ["no-account", "account-returned", "account-refused"];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A card's "MM/YY" as its year and month. */
function expiryOf(exp: string | null): [year: number, month: number] | null {
  const m = /^(\d{2})\/(\d{2})$/.exec(exp ?? "");
  return m && Number(m[1]) >= 1 && Number(m[1]) <= 12 ? [2000 + Number(m[2]), Number(m[1])] : null;
}

/** "December 2026", for a card's "12/26". */
export const expiryWords = (exp: string) => {
  const e = expiryOf(exp);
  return e ? `${MONTHS[e[1] - 1]} ${e[0]}` : exp;
};

/** A card works until the end of the month it expires: "soon" during that month, "expired" after it. */
export function cardExpiry(exp: string | null, now = new Date()): "expired" | "soon" | null {
  const e = expiryOf(exp);
  if (!e) return null;
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  if (e[0] < year || (e[0] === year && e[1] < month)) return "expired";
  return e[0] === year && e[1] === month ? "soon" : null;
}

/** They owe something and the last try to charge the card they saved was declined. */
async function declinedSince(expertId: string, savedAt: string | null) {
  const last = await one<{ provider_ref: string | null }>(
    `SELECT provider_ref FROM payments WHERE kind = 'settle' AND user_id = ? AND COALESCE(settle_side, 'artist') = 'artist'
        AND status IN ('paid','failed') AND created_at >= ? ORDER BY created_at DESC LIMIT 1`,
    expertId, savedAt ?? "",
  );
  return last?.provider_ref === "card-on-file-declined";
}

/** How many of their looks are published (learners see them once their card works, card-sql.LISTED). */
export async function publishedLooks(expertId: string) {
  return Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM looks WHERE expert_id = ? AND status = 'published' AND deleted_at IS NULL", expertId))?.n ?? 0);
}

/** Whether they sell anything: a published look, or live sessions turned on. Learners see either once their card works. */
const selling = async (expertId: string) =>
  !!await one(
    `SELECT 1 FROM expert_profiles e WHERE e.user_id = ? AND (e.live_enabled = 1
        OR EXISTS (SELECT 1 FROM looks l WHERE l.expert_id = e.user_id AND l.status = 'published' AND l.removed_at IS NULL))`,
    expertId,
  );

/**
 * Canada's small-supplier limit (Excise Tax Act 148): past C$30,000 of sales in a calendar quarter, or over four in a
 * row, a business must register for GST/HST. An artist living in Canada who says they aren't registered is told when
 * their Blurbule sales pass it (the user, 2026-12-15: "yes"): a reminder, as only their sales here are known to us.
 */
const SMALL_SUPPLIER_CAD = 30_000;
/**
 * Canadian dollars to the US dollar for that limit: near recent rates, so the reminder says "about". The tax reports take
 * the year's own rate, typed in; a reminder doesn't need it to the cent.
 */
const CAD_PER_USD = 1.4;

/** The start of the calendar quarter three before this one (UTC): with this one, the four quarters the limit counts. */
export function fourQuartersFrom(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3 - 9, 1)).toISOString();
}

/**
 * An artist's sales on Blurbule since `from`, in cents (US dollars): their prices on what learners paid for, less the
 * part of each refunded, without GST/HST or our fees. Sales to learners outside Canada count too, as the limit counts them.
 */
export async function salesSince(expertId: string, from: string) {
  const rows = await all<{ price: number; pre: number; back: number }>(
    `SELECT p.price_cents AS price, p.total_cents - COALESCE(p.tax_cents, 0) - COALESCE(p.tax_artist_cents, 0) AS pre,
            COALESCE((SELECT SUM(r.amount_cents - COALESCE(r.tax_cents, 0) - COALESCE(r.artist_tax_cents, 0)) FROM refunds r WHERE r.payment_id = p.id), 0) AS back
       FROM payments p WHERE p.expert_id = ? AND p.kind IN ('video','live') AND p.status IN ('paid','refunded') AND p.paid_at >= ?`,
    expertId, from,
  );
  return rows.reduce((sum, r) => {
    const pre = Number(r.pre);
    return sum + (pre > 0 ? Math.round(Number(r.price) * Math.max(0, 1 - Number(r.back) / pre)) : 0);
  }, 0);
}

/** Past the small-supplier limit on their Blurbule sales alone: an artist living in Canada, not registered for GST/HST. */
async function pastSmallSupplierLimit(expertId: string, tax: { country: string; gst_number: string | null } | null | undefined, now = new Date()) {
  if (!tax || tax.country !== "CA" || tax.gst_number) return false;
  return (await salesSince(expertId, fourQuartersFrom(now))) * CAD_PER_USD >= SMALL_SUPPLIER_CAD * 100;
}

const GST_LIMIT_TITLE = "You may need to register for GST/HST";
const GST_LIMIT_BODY =
  "Your Blurbule sales over the last four calendar quarters come to about C$30,000 or more. Past C$30,000, Canada says you must register for GST/HST, and your sales elsewhere count too, so check with the Canada Revenue Agency or an accountant. Once you’re registered, add your GST/HST number to your tax information: learners in Canada then pay your GST/HST on top of your price.";

// Each on its own tab of the Payouts page (the user, 2026-12-15).
const ACCOUNT_HREF = "/studio/payouts?tab=account";
const TAX_HREF = "/studio/payouts?tab=tax";
const CARD_HREF = "/studio/payouts?tab=card";

/** What needs the artist in their payment details now, the account to pay them first. */
export async function paymentIssues(expertId: string): Promise<PaymentIssue[]> {
  const out: PaymentIssue[] = [];
  const account = await payoutAccount(expertId);
  const problem = account ? accountProblem(account) : null;
  if (account && problem) {
    out.push({
      key: problem === "returned" ? "account-returned" : "account-refused",
      about: "account",
      urgent: true,
      title: problem === "returned" ? "Your bank sent a payout back" : "Wise couldn’t send a payout to your account",
      body: `Check the details of your ${inSentence(accountWords(account))} and save them again, or add another account. Nothing more is sent until then.`,
      href: ACCOUNT_HREF,
      cta: "Update your account",
    });
  } else if (!account) {
    const waiting = await unsentShares(expertId);
    if (waiting > 0) {
      out.push({
        key: "no-account",
        about: "account",
        urgent: true,
        title: "Add the account we pay you into",
        body: `${formatUsd(waiting)} of your earnings is waiting for it. Add a bank account in your own currency, or a Wise account.`,
        href: ACCOUNT_HREF,
        cta: "Add your account",
      });
    }
  }
  // Their tax information on the current form (the user, 2026-12-15: the Seller Tax Information form, in place of the
  // W-9 and W-8BEN): payouts wait for it, and until it's in learners can't find the artist or anything they sell (the
  // user, 2026-12-15: "tutorials stop selling"; queries.VISIBLE).
  const tax = await taxProfile(expertId);
  if (!isCurrentTaxForm(tax)) {
    const waiting = await unsentShares(expertId);
    const selling = !!await one(
      `SELECT 1 FROM expert_profiles e WHERE e.user_id = ?
          AND (e.live_enabled = 1 OR EXISTS (SELECT 1 FROM looks l WHERE l.expert_id = e.user_id AND l.status = 'published'))`,
      expertId,
    );
    if (waiting > 0 || selling) {
      out.push({
        key: "no-tax",
        about: "tax",
        urgent: true,
        title: tax ? "Fill in our new tax form" : "Add your tax information",
        body: [
          tax ? "We’ve changed our tax form, so the W-9 or W-8BEN you signed no longer counts." : "",
          waiting > 0 ? `${formatUsd(waiting)} of your earnings is waiting for it.` : "",
          selling ? "Until it’s in, learners can’t find your looks or book you." : "",
          "It takes a few minutes.",
        ].filter(Boolean).join(" "),
        href: TAX_HREF,
        cta: "Add your tax information",
      });
    }
  }
  if (isCurrentTaxForm(tax) && await pastSmallSupplierLimit(expertId, tax)) {
    out.push({
      key: "gst-limit",
      about: "tax",
      urgent: false,
      title: GST_LIMIT_TITLE,
      body: GST_LIMIT_BODY,
      href: TAX_HREF,
      cta: "Update your tax information",
    });
  }
  const card = await artistCard(expertId);
  if (card) {
    const name = cardName(card);
    const expiry = cardExpiry(card.card_exp);
    const owed = await artistDebt(expertId);
    if (expiry === "expired") {
      out.push({
        key: "card-expired",
        about: "card",
        urgent: true,
        title: "Your card has expired",
        body: `Save a new card in place of your ${name}. Until you do, learners can’t see you or your looks, or book live sessions with you. Sessions already booked and tutorials already sold aren’t affected.`,
        href: CARD_HREF,
        cta: "Save a new card",
      });
    } else if (owed > 0 && await declinedSince(expertId, card.card_saved_at)) {
      out.push({
        key: "card-declined",
        about: "card",
        urgent: true,
        title: "We couldn’t charge your card",
        body: `Your ${name} was declined for the ${formatUsd(owed)} you owe. Save another card and it’s charged straight away, or it comes off your next payouts.`,
        href: CARD_HREF,
        cta: "Save another card",
      });
    } else if (expiry === "soon") {
      out.push({
        key: "card-expiring",
        about: "card",
        urgent: false,
        title: "Your card expires this month",
        body: `Your ${name} works until the end of ${expiryWords(card.card_exp!)}. Save your new card before then, or learners can’t see you or your looks until you do.`,
        href: CARD_HREF,
        cta: "Save a new card",
      });
    }
  } else if (await selling(expertId)) {
    // Published without a card, their looks wait for it (the user, 2026-12-31: "the card is associated with the artist not
    // the look"; card-sql.LISTED): said first, as it's why learners can't see them.
    const waiting = await publishedLooks(expertId);
    out.push(
      waiting
        ? {
            key: "no-card",
            about: "card",
            urgent: true,
            title: waiting === 1 ? "Learners can’t see your look yet" : "Learners can’t see your looks yet",
            body: `Save a card and ${waiting === 1 ? "it goes" : `all ${waiting} go`} live straight away. ${CARD_CHARGED}`,
            href: CARD_HREF,
            cta: "Save a card",
          }
        : {
            key: "no-card",
            about: "card",
            urgent: true,
            title: "Add a card on file",
            body: `${CARD_CHARGED} Until you add one, learners can’t see you or book live sessions with you.`,
            href: CARD_HREF,
            cta: "Add a card",
          },
    );
  }
  return out;
}

/**
 * Reminders to save a card while published looks wait for one (the user, 2026-12-31: "should we allow artists to publish
 * a look without saving card … and they get reminders to that effect", then "yes build it, and hide them when the card
 * expires"): 1, 3 and 7 days after the wait began (expert_profiles.card_wait_since), then no more. Only the latest one
 * due goes, so a run that was missed never sends two at once. A card that has just expired had its own email that day
 * (checkPaymentDetails), so its wait starts at the 3-day one. Kept as evidence (reminders), as every reminder is.
 */
const CARD_WAIT_DAYS = [1, 3, 7];
const WAITING_LOOKS = `EXISTS (SELECT 1 FROM looks wl WHERE wl.expert_id = e.user_id AND wl.status = 'published' AND wl.deleted_at IS NULL)`;

export async function checkCardWait(now = new Date()) {
  const at = now.toISOString();
  // A wait starts when they have a published look and no card that works, and ends when either changes.
  await run(
    `UPDATE expert_profiles SET card_wait_since = ? WHERE user_id IN (SELECT e.user_id FROM expert_profiles e
       WHERE e.card_wait_since IS NULL AND e.left_at IS NULL AND NOT ${CARD_WORKS("e")} AND ${WAITING_LOOKS})`,
    at,
  );
  await run(
    `UPDATE expert_profiles SET card_wait_since = NULL WHERE user_id IN (SELECT e.user_id FROM expert_profiles e
       WHERE e.card_wait_since IS NOT NULL AND (e.left_at IS NOT NULL OR ${CARD_WORKS("e")} OR NOT ${WAITING_LOOKS}))`,
  );
  for (const w of await all<{ user_id: string; since: string; saved: number }>(
    "SELECT user_id, card_wait_since AS since, card_pm_id IS NOT NULL AS saved FROM expert_profiles WHERE card_wait_since IS NOT NULL",
  )) {
    if (timeUp()) break;
    const days = (now.getTime() - new Date(w.since).getTime()) / 86_400_000;
    const due = CARD_WAIT_DAYS.filter((d) => days >= d && !(Number(w.saved) && d === 1)).at(-1);
    if (!due) continue;
    const reminder = await claimReminder({ kind: "card", refId: w.user_id, userId: w.user_id, step: `wait:${w.since}:day-${due}` });
    if (!reminder) continue;
    const n = await publishedLooks(w.user_id);
    const expired = !!Number(w.saved);
    await notifyPayout(w.user_id, {
      title: n === 1 ? "Your look is waiting for your card" : `Your ${n} looks are waiting for your card`,
      body: `Learners can’t see ${n === 1 ? "it" : "them"} until you save ${expired ? "a new card" : "a card"} on the Payouts page. Once you do, ${n === 1 ? "it goes" : "they go"} live straight away. ${CARD_CHARGED}`,
      path: CARD_HREF,
      reminder,
    }).finally(() => forgetUnsent(reminder));
  }
}

/**
 * The emails that don't start from something happening: a card about to expire (once, in its last month) and once it has
 * (once more), and earnings ready to send to an account they haven't added (when it's first ready, then weekly at most).
 * Run with the money jobs; told on the site (Notifications) and by email (notifyPayout).
 */
export async function checkPaymentDetails(now = new Date()) {
  await checkCardWait(now);
  for (const c of await all<{ user_id: string; card_brand: string | null; card_last4: string | null; card_exp: string | null; card_warned: string | null }>(
    "SELECT user_id, card_brand, card_last4, card_exp, card_warned FROM expert_profiles WHERE card_pm_id IS NOT NULL AND card_exp IS NOT NULL AND left_at IS NULL",
  )) {
    if (timeUp()) break;
    const stage = cardExpiry(c.card_exp, now);
    if (!stage) continue;
    // Once per card and stage: a new card (other digits or date) starts again.
    const mark = `${c.card_last4}:${c.card_exp}:${stage}`;
    if (c.card_warned === mark) continue;
    await run("UPDATE expert_profiles SET card_warned = ? WHERE user_id = ?", mark, c.user_id);
    const name = cardName(c);
    const reminder = await claimReminder({ kind: "card", refId: c.user_id, userId: c.user_id, step: mark });
    await notifyPayout(
      c.user_id,
      stage === "soon"
        ? {
            title: "Your card expires this month",
            body: `Your ${name} works until the end of ${expiryWords(c.card_exp!)}. Save your new card on the Payouts page before then, so any fee you owe can still be charged to it. If it expires first, learners can’t see you or your looks, or book live sessions with you until you do.`,
            path: CARD_HREF,
            reminder: reminder ?? undefined,
          }
        : {
            title: "Your card has expired",
            body: `Your ${name} can’t be charged any more. Until you save a new card on the Payouts page, learners can’t see you or your looks, or book live sessions with you. Sessions already booked and tutorials already sold aren’t affected.`,
            path: CARD_HREF,
            reminder: reminder ?? undefined,
          },
    );
    await forgetUnsent(reminder);
  }
  // Past the small-supplier limit: emailed once a year at most while it lasts (their notice stays on the site meanwhile).
  for (const t of await all<{ expert_id: string; country: string; gst_number: string | null }>(
    `SELECT t.expert_id, t.country, t.gst_number FROM tax_profiles t JOIN expert_profiles e ON e.user_id = t.expert_id
      WHERE t.form = 'seller' AND t.country = 'CA' AND t.gst_number IS NULL AND e.left_at IS NULL`,
  )) {
    if (timeUp()) break;
    if (!(await pastSmallSupplierLimit(t.expert_id, t, now))) continue;
    const reminder = await claimReminder({ kind: "gst_limit", refId: t.expert_id, userId: t.expert_id, step: String(now.getUTCFullYear()) });
    if (!reminder) continue;
    // Let go when nothing was emailed (an error on the way, say), so the next run sends it (logic audit 2026-12-18).
    await notifyPayout(t.expert_id, {
      title: GST_LIMIT_TITLE,
      body: `${GST_LIMIT_BODY} You can add it on the Payouts page.`,
      path: TAX_HREF,
      reminder,
    }).finally(() => forgetUnsent(reminder));
  }
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  for (const a of await all<{ expert_id: string }>(
    `SELECT DISTINCT p.expert_id FROM payments p JOIN expert_profiles e ON e.user_id = p.expert_id
      WHERE p.kind IN ('video','live') AND p.status IN ('paid','refunded') AND p.transfer_ref IS NULL AND e.left_at IS NULL
        AND EXISTS (SELECT 1 FROM ledger l WHERE l.payment_id = p.id AND l.type = 'earning' AND l.available_at <= ?)
        AND (NOT EXISTS (SELECT 1 FROM payout_accounts x WHERE x.expert_id = p.expert_id)
          OR NOT EXISTS (SELECT 1 FROM tax_profiles t WHERE t.expert_id = p.expert_id AND t.form = 'seller'))
        AND (e.account_nudged_at IS NULL OR e.account_nudged_at < ?)`,
    now.toISOString(), weekAgo,
  )) {
    if (timeUp()) break;
    const cents = await unsentShares(a.expert_id);
    if (cents <= 0) continue;
    const account = !!await payoutAccount(a.expert_id);
    const tax = isCurrentTaxForm(await taxProfile(a.expert_id));
    await run("UPDATE expert_profiles SET account_nudged_at = ? WHERE user_id = ?", now.toISOString(), a.expert_id);
    const reminder = await claimReminder({ kind: "payout_details", refId: a.expert_id, userId: a.expert_id, step: now.toISOString().slice(0, 10) });
    await notifyPayout(a.expert_id, {
      reminder: reminder ?? undefined,
      title: `${formatUsd(cents)} is ready to send you`,
      body: !account && !tax
        ? "Add the account we pay you into (a bank account in your own currency, or a Wise account) and your tax information on the Payouts page. We’ll send it as soon as both are in."
        : !account
          ? "Add the account we pay you into on the Payouts page: a bank account in your own currency, or a Wise account. We’ll send it as soon as it’s there."
          : "Fill in your tax information on the Payouts page. We’ll send it as soon as it’s in.",
      path: !account ? ACCOUNT_HREF : TAX_HREF,
    });
    await forgetUnsent(reminder);
  }
}
