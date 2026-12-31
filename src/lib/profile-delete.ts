import "server-only";
import { all, nowIso, one, run, tx } from "./db";
import { deleteUnlessFacePhoto } from "./queries";
import { formatUsd } from "./money";
import { artistOwes, closeCheckouts, learnerOwes, refundArtistCredit, settleCharge, stripeClient, unsentShares } from "./payments";
import { wiseFeeCents } from "./payout-routes";
import { accountProblem, payoutAccount } from "./payout-account";
import { taxReady } from "./tax";
import { REPORT_HOURS } from "./booking-rules";
import { DISPUTE_OPEN_SQL } from "./payouts";
import { lookTakenSql } from "./studio";
import { timeUp } from "./job-runs";
import { forgetSnapshots } from "./snapshots";
import { closeChecks } from "./look-checks";
import { forgetLearnerCards } from "./learner-cards";
import { appleLinkOf, revokeApple } from "./apple";
import { CONTACT_EMAIL } from "./contact";
import { appPlanOf } from "./app-spot-room";
import { removeMembersTries, triesPhotosOf } from "./tries";

// Deleting a profile (the user, 2026-12-12): someone who learns and teaches can delete either profile and keep the other,
// or delete the whole account; someone with one profile deletes the whole account. Never while something is unsettled
// on that side ("deletion should not be allowed if conditions are not met on artist or learner side"): a live session
// still booked or asked for, money Blurbule still owes them, or money they owe Blurbule ("all owed transactions would
// need to be settled before they can delete. same for learners as well"). An artist who owes pays it by card first, with
// Stripe's fee added (createSettlement in payments.ts). Learners who bought an artist's tutorials keep watching them.

export type DeleteChoice = "learner" | "artist" | "account";

/**
 * How long an artist's saved card is kept with Stripe after they delete their artist profile (the user, 2026-12-15:
 * "Keep their card 120 days"): a learner's bank can dispute a payment for about that long, and when our team rules a
 * dispute the artist's fault, what it cost is charged to it. Then it's taken off Stripe (forgetKeptCards).
 */
export const CARD_KEEP_DAYS = 120;

/** What deleting an artist profile says about their card. */
const CARD_KEPT = `Your card on file is kept with Stripe for ${CARD_KEEP_DAYS} days, in case a learner’s bank disputes a payment late, then removed.`;

/** Something to sort out before deleting, in the person's words: where to do it, or the amount they can pay now. */
/**
 * Something to sort out before deleting. settle: what they owe, payable by card now. giveUp: earnings too small for Wise to
 * send, which they can give up with a tick to delete now (the user, 2026-12-18), or keep their profile until a later sale
 * sends them along with it.
 */
export type Blocker = { text: string; href?: string; linkText?: string; settle?: { owed: number; total: number; tax: number }; giveUp?: { cents: number; fee: number } };

/** What this person can delete: either profile or everything when they have both, else the whole account. */
export function deleteChoices(user: { learns: boolean; teaches: boolean; role: string }): DeleteChoice[] {
  if (user.role === "admin") return [];
  return user.learns && user.teaches ? ["learner", "artist", "account"] : ["account"];
}

/** What a choice deletes, in the words the Account page and the confirm page (app/confirm) show. */
/** Said when their look spots are an App Store subscription that renews: deleting doesn't stop Apple charging for it. */
const APP_ROOM_RENEWS =
  "Your look spots are an App Store subscription: deleting doesn’t cancel it, so cancel it in your Apple subscriptions first, or Apple keeps charging you for it.";

/** Their look spots are an App Store subscription that renews (lib/app-spots.ts), for deleteWords. */
export async function appRoomRenews(userId: string): Promise<boolean> {
  return !!(await appPlanOf(userId))?.auto_renew;
}

/**
 * What deleting each choice deletes, in their words. `appRenews`: their look spots are an App Store subscription that
 * renews (appRoomRenews), which deleting the artist side doesn't cancel.
 */
export function deleteWords(user: { learns: boolean; teaches: boolean; role: string }, choice: DeleteChoice, appRenews = false): { title: string; detail: string } {
  const words = wordsFor(user, choice);
  return appRenews && choice !== "learner" && user.teaches ? { ...words, detail: `${words.detail} ${APP_ROOM_RENEWS}` } : words;
}

function wordsFor(user: { learns: boolean; teaches: boolean; role: string }, choice: DeleteChoice): { title: string; detail: string } {
  const both = deleteChoices(user).length > 1;
  return choice === "learner"
    ? { title: "My learner profile", detail: "The tutorials you’ve unlocked, recordings of the sessions you took, your saved artists, your favourite looks, your saved cards and your matches. Your artist profile stays as it is, with your face photo." }
    : choice === "artist"
      ? { title: "My artist profile", detail: `Your bio, hours, payout details and any looks nobody has bought or booked. Learners keep the tutorials they bought from you. ${CARD_KEPT} Your learner profile stays as it is, with your face photo.` }
      : both
        ? { title: "My whole account", detail: `Both profiles and your sign-in. Records of payments are kept without your name, because we have to keep them for accounting. ${CARD_KEPT}` }
        : user.teaches
          ? { title: "My account", detail: `Deletes your face photo, your artist profile, hours and payout details, and any looks nobody has bought or booked. Learners keep the tutorials they bought from you. Records of payments and payouts are kept without your name, because we have to keep them for accounting. ${CARD_KEPT}` }
          : { title: "My account", detail: "Deletes your face profile and photo, your unlocked tutorials, recordings of your live sessions, your saved artists, your saved cards and your notifications. Records of your payments are kept without your name, because we have to keep them for accounting." };
}

/** "Mon, Dec 15", in their time zone. */
const fmtDay = (iso: string, timezone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(iso));

/**
 * What stops them deleting their learner side. `left`: their learner profile is already deleted, and they're deleting the
 * whole account: the Payments page is a learner's, so what it would say to do there goes through our team instead.
 */
export async function learnerBlockers(userId: string, timezone: string, left = false): Promise<Blocker[]> {
  const now = nowIso();
  const out: Blocker[] = [];
  const upcoming = await all<{ id: string; status: string; starts_at: string; artist: string }>(
    `SELECT b.id, b.status, b.starts_at, u.display_name AS artist FROM bookings b JOIN users u ON u.id = b.expert_id
      WHERE b.user_id = ? AND b.status IN ('confirmed','requested') AND b.ends_at > ? ORDER BY b.starts_at`,
    userId, now,
  );
  for (const b of upcoming) {
    out.push(
      b.status === "requested"
        ? { text: `Your request for a session with ${b.artist} on ${fmtDay(b.starts_at, timezone)} is waiting for their answer. Withdraw it, or wait for it to be settled.`, href: `/sessions/${b.id}`, linkText: "Open the request" }
        : { text: `You have a session with ${b.artist} on ${fmtDay(b.starts_at, timezone)}. Delete once it’s over, or cancel it if it’s more than 24 hours away.`, href: `/sessions/${b.id}`, linkText: "Open the session" },
    );
  }
  // A problem they reported is still open: it's settled first (it may mean a refund for them).
  if (await one("SELECT 1 FROM problem_reports WHERE user_id = ? AND status = 'open'", userId)) {
    out.push({ text: "Our team is still looking into a problem you reported. You can delete once it’s settled." });
  }
  // Their bank is disputing a payment of theirs: what it comes to may be theirs to pay.
  if (await one(`SELECT 1 FROM disputes d JOIN payments p ON p.id = d.payment_id WHERE p.user_id = ? AND ${DISPUTE_OPEN_SQL}`, userId)) {
    out.push({ text: "Your bank is disputing a payment you made on Blurbule. You can delete once the dispute is settled." });
  }
  // What they owe after a bank dispute our team ruled wasn't valid.
  const owes = await learnerOwes(userId);
  if (owes > 0) {
    out.push(
      left
        ? { text: `You owe Blurbule ${formatUsd(owes)} after a bank dispute about a payment you made. Write to us at ${CONTACT_EMAIL} to pay it first.` }
        : { text: `You owe Blurbule ${formatUsd(owes)} after a bank dispute. Pay it on your Payments page first.`, href: "/payments", linkText: "Payments" },
    );
  }
  // A refund to them that Stripe hasn't taken yet (payments.refundPayment keeps trying): once their details are gone,
  // nobody could tell them whether it went through (the user, 2026-12-12: nothing "Blurbule still owes them"; logic
  // audit, 2026-12-18).
  const refunding = await one<{ n: number; c: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(COALESCE(rr.amount_cents, p.total_cents - p.refunded_cents)), 0) AS c
       FROM refund_retries rr JOIN payments p ON p.id = rr.payment_id WHERE p.user_id = ? AND rr.done_at IS NULL`,
    userId,
  );
  if (Number(refunding?.n ?? 0) > 0) {
    const c = Number(refunding!.c);
    const text = `We’re still sending you a refund${c > 0 ? ` of ${formatUsd(c)}` : ""}. You can delete once it has gone through.`;
    out.push(left ? { text } : { text, href: "/payments", linkText: "Payments" });
  }
  return out;
}

/** SQL: an artist's share not sent yet that isn't due yet (in its REPORT_HOURS hours, or waiting for a session to happen). */
const UNSENT_NOT_DUE_SQL = `SELECT 1 FROM ledger l JOIN payments p ON p.id = l.payment_id
  WHERE l.expert_id = ? AND l.type = 'earning' AND p.transfer_ref IS NULL AND l.available_at > ? LIMIT 1`;

/** What stops them deleting their artist side. */
export async function artistBlockers(userId: string, timezone: string): Promise<Blocker[]> {
  const now = nowIso();
  const out: Blocker[] = [];
  const upcoming = await all<{ id: string; status: string; starts_at: string; learner: string }>(
    `SELECT b.id, b.status, b.starts_at, u.display_name AS learner FROM bookings b JOIN users u ON u.id = b.user_id
      WHERE b.expert_id = ? AND b.status IN ('confirmed','requested') AND b.ends_at > ? ORDER BY b.starts_at`,
    userId, now,
  );
  if (upcoming.length) {
    const first = upcoming[0];
    const more = upcoming.length > 1 ? ` and ${upcoming.length - 1} more` : "";
    out.push({
      text: `You have live sessions booked or asked for: with ${first.learner} on ${fmtDay(first.starts_at, timezone)}${more}. Delete once they’re over. Turning off live sessions stops anyone booking new ones.`,
      href: "/studio/live",
      linkText: "Live sessions",
    });
  }
  // A learner's problem report, a fix our team asked for, or a learner's bank dispute about one of their sales, not
  // settled: what it comes to may be theirs to pay.
  const fix = await one<{ look_id: string; title: string | null; due_at: string }>(
    `SELECT f.look_id, l.title, f.due_at FROM fix_requests f JOIN payments p ON p.id = f.payment_id LEFT JOIN looks l ON l.id = f.look_id
      WHERE p.expert_id = ? AND f.closed_at IS NULL ORDER BY f.due_at LIMIT 1`,
    userId,
  );
  if (fix) {
    out.push({
      text: `Our team asked you to fix “${fix.title ?? "a tutorial"}” by ${fmtDay(fix.due_at, timezone)}. You can delete once that’s settled.`,
      href: `/studio/looks/${fix.look_id}`,
      linkText: "Open the look",
    });
  } else if (await one("SELECT 1 FROM problem_reports r JOIN payments p ON p.id = r.payment_id WHERE p.expert_id = ? AND r.status = 'open'", userId)) {
    out.push({ text: "A learner reported a problem with one of your sales, and our team is still looking into it. You can delete once it’s settled." });
  }
  if (await one(`SELECT 1 FROM disputes d JOIN payments p ON p.id = d.payment_id WHERE p.expert_id = ? AND ${DISPUTE_OPEN_SQL}`, userId)) {
    out.push({ text: "A learner’s bank is disputing a payment for one of your sales. You can delete once the dispute is settled." });
  }
  const owes = await artistOwes(userId);
  if (owes > 0) {
    out.push({
      text: `You owe Blurbule ${formatUsd(owes)}: look spots your card couldn’t pay for, fees for sessions you cancelled or didn’t join, or refunds and bank disputes that were your fault. Pay it by card to delete now.`,
      settle: await settleCharge(userId, owes).then((c) => ({ owed: owes, total: c.total, tax: c.tax?.cents ?? 0 })),
    });
  } else {
    // Shares not sent yet (in their 72 hours, on hold, or waiting for their account or tax information), and payouts on their way.
    const sending = (await one<{ c: number }>(
      "SELECT COALESCE(SUM(amount_cents), 0) AS c FROM payouts WHERE expert_id = ? AND (status = 'sending' OR (status = 'failed' AND settled_at IS NULL))",
      userId,
    ))!.c;
    const total = await unsentShares(userId) + sending;
    if (total > 0) {
      const saved = await payoutAccount(userId);
      // Too small for Wise to send (its fee would take all of it), every bit of it past its REPORT_HOURS, and nothing on its
      // way: it can only go out with a later sale. They can give it up to delete now, or keep their profile until then (the
      // user, 2026-12-18: "Let them give it up with a tick, so they can delete their profile" -> "yes or they cant delete
      // until settled"; logic audit, 2026-12-18, #8).
      const fee = wiseFeeCents(saved?.currency, total);
      if (sending === 0 && total <= fee && !(await one(UNSENT_NOT_DUE_SQL, userId, nowIso()))) {
        out.push({
          text: `Blurbule still has ${formatUsd(total)} of your earnings. That’s less than Wise’s ${formatUsd(fee)} fee to send it, so it can only go out with a later sale.`,
          giveUp: { cents: total, fee },
        });
        return out;
      }
      const account = !!saved;
      // A payout to it came back or was refused: nothing more is sent until they save it again (payouts.payArtist).
      const bounced = !!saved && !!accountProblem(saved);
      const tax = await taxReady(userId);
      const how = !account
        ? "Add the account to send it to on your Payouts page."
        : bounced
          ? "A payout to your account didn’t go through, so nothing more is sent until you check its details and save them again on your Payouts page."
          : !tax
            ? "Add your tax information on your Payouts page so we can send it."
            : `Each sale is sent once the learner sends its checklist fully ticked, or ${REPORT_HOURS} hours after the sale if they don’t (for a live session, ${REPORT_HOURS} hours after it ends, and once you’ve sent yours too), unless the learner reports a problem.`;
      out.push({
        text: `Blurbule still has ${formatUsd(total)} to send you. ${how} You can delete once it has all gone out.`,
        ...(!account || bounced
          ? { href: "/studio/payouts?tab=account", linkText: "Payouts" }
          : !tax
            ? { href: "/studio/payouts?tab=tax", linkText: "Payouts" }
            : { href: "/studio/earnings", linkText: "Earnings" }),
      });
    }
  }
  return out;
}

/** Everything that stops this choice going ahead: both sides' for the whole account. */
export async function blockersFor(user: { id: string; learns: boolean; teaches: boolean; timezone: string }, choice: DeleteChoice): Promise<Blocker[]> {
  // The whole account always checks what they paid for, even with no learner profile left: a bank dispute, money owed
  // after one, or a refund still going to them can come long after they deleted it (logic audit, 2026-12-18; the user,
  // 2026-12-12: "all owed transactions would need to be settled before they can delete").
  const learner = choice === "learner" || choice === "account";
  const artist = choice === "artist" || (choice === "account" && user.teaches);
  return [...(learner ? await learnerBlockers(user.id, user.timezone, !user.learns) : []), ...(artist ? await artistBlockers(user.id, user.timezone) : [])];
}

/**
 * The files the learner side uses: their face photo, which stays while their artist profile uses it too
 * (lib/queries.ts deleteUnlessFacePhoto), and recordings of the sessions they took.
 */
async function learnerFiles(userId: string) {
  return (await all<{ id: string | null }>(
    `SELECT photo_front AS id FROM face_profiles WHERE user_id = ? AND side = 'learner'
     UNION ALL SELECT photo_left FROM face_profiles WHERE user_id = ? AND side = 'learner'
     UNION ALL SELECT photo_right FROM face_profiles WHERE user_id = ? AND side = 'learner'
     UNION ALL SELECT r.file_id FROM recordings r JOIN bookings b ON b.id = r.booking_id WHERE b.user_id = ?`,
    userId, userId, userId, userId,
  )).flatMap((r) => (r.id ? [r.id] : []));
}

/**
 * Deletes the learner side: unlocked tutorials, recordings of their sessions, saved artists, favourite looks, saved test
 * cards, and its use of their face. Cards saved with Stripe go after (lib/learner-cards.ts, forgetLearnerCards).
 */
async function removeLearnerSide(userId: string) {
  const files = await learnerFiles(userId);
  await run("DELETE FROM face_profiles WHERE user_id = ? AND side = 'learner'", userId);
  await run("DELETE FROM purchases WHERE user_id = ?", userId);
  await run("DELETE FROM artist_picks WHERE user_id = ?", userId);
  await run("DELETE FROM look_favorites WHERE user_id = ?", userId);
  await run("DELETE FROM learner_test_cards WHERE user_id = ?", userId);
  // Their Tries (lib/tries.ts), with their photos, and the comments, hearts and notices on them.
  files.push(...(await removeMembersTries(userId)));
  // Their notices about learning: matches, tutorials and the sessions they took.
  await run(
    `DELETE FROM notifications WHERE user_id = ? AND (kind = 'new_match'
        OR booking_id IN (SELECT id FROM bookings WHERE user_id = ?)
        OR (look_id IS NOT NULL AND look_id NOT IN (SELECT id FROM looks WHERE expert_id = ?)))`,
    userId, userId, userId,
  );
  // Their checkouts not paid yet close, on Stripe's form too (payments.closeCheckouts; logic audit 2026-12-18, #1).
  await closeCheckouts("user_id = ? AND kind != 'settle' AND COALESCE(provider_ref, '') NOT LIKE 'ppc:%'", userId);
  await run("UPDATE bookings SET status = 'expired' WHERE user_id = ? AND status = 'pending_payment'", userId);
  return files;
}

/**
 * Deletes the artist side. Looks nobody bought or booked go, with their photos and videos. Looks learners bought or
 * booked (lookTakenSql) stay for them, off sale for good (left_at); the profile row stays too, emptied and hidden, so
 * those looks still say who made them. Booked sessions in the past, payments and the ledger are kept for the records,
 * and their saved card for CARD_KEEP_DAYS.
 */
async function removeArtistSide(userId: string, now: string) {
  const looks = await all<{ id: string; sold: number; photo_before: string | null; photo_front: string | null; photo_left: string | null; photo_right: string | null; video_file: string | null }>(
    `SELECT l.id, ${lookTakenSql("l.id")} AS sold, l.photo_before, l.photo_front, l.photo_left, l.photo_right, l.video_file
       FROM looks l WHERE l.expert_id = ?`,
    userId,
  );
  const unsold = looks.filter((l) => !l.sold);
  const files = [
    ...unsold.flatMap((l) => [l.photo_before, l.photo_front, l.photo_left, l.photo_right, l.video_file]),
    ...(await Promise.all(unsold.map(async (l) => (await all<{ id: string | null }>("SELECT source_file AS id FROM video_jobs WHERE look_id = ?", l.id)).map((j) => j.id)))).flat(),
    ...(await all<{ id: string | null }>(
      `SELECT photo_front AS id FROM face_profiles WHERE user_id = ? AND side = 'artist'
       UNION ALL SELECT photo_left FROM face_profiles WHERE user_id = ? AND side = 'artist'
       UNION ALL SELECT photo_right FROM face_profiles WHERE user_id = ? AND side = 'artist'`,
      userId, userId, userId,
    )).map((r) => r.id),
  ].flatMap((id) => (id ? [id] : []));
  // Learners' Tries of the looks that go, with their photos (the rest stay with the looks learners keep, unseen while
  // those looks are off sale), and the artist's replies on Tries of any of their looks.
  files.push(...(await triesPhotosOf(unsold.map((l) => l.id))));
  await run("DELETE FROM try_comments WHERE user_id = ? AND try_id IN (SELECT t.id FROM tries t JOIN looks l ON l.id = t.look_id WHERE l.expert_id = ?)", userId, userId);
  // Learners' favourites of their looks, as their saved and passed artists go below.
  await run("DELETE FROM look_favorites WHERE look_id IN (SELECT id FROM looks WHERE expert_id = ?)", userId);
  for (const l of unsold) {
    // Versions kept for checkouts that were never finished go with it (lib/snapshots.ts).
    await forgetSnapshots(l.id, [l.photo_before, l.photo_front, l.photo_left, l.photo_right]);
    await run("DELETE FROM looks WHERE id = ?", l.id);
  }
  await run("UPDATE looks SET status = 'draft', left_at = ? WHERE expert_id = ? AND left_at IS NULL", now, userId);
  // Our team's checks of their tutorials still open close (lib/look-checks.ts).
  await closeChecks({ expertId: userId });
  await run("DELETE FROM face_profiles WHERE user_id = ? AND side = 'artist'", userId);
  await run("DELETE FROM available_hours WHERE expert_id = ?", userId);
  // Learners' saved and passed artists, and their notices about this artist.
  await run("DELETE FROM artist_picks WHERE expert_id = ?", userId);
  await run("DELETE FROM notifications WHERE expert_id = ? AND user_id != ?", userId, userId);
  // Their own notices about teaching: their looks, payouts, and the sessions they gave.
  await run(
    `DELETE FROM notifications WHERE user_id = ? AND (kind IN ('look_verified','look_changes','look_video','payout','moderation','try_artist')
        OR booking_id IN (SELECT id FROM bookings WHERE expert_id = ?))`,
    userId, userId,
  );
  await run(
    `UPDATE expert_profiles SET bio = '', years_experience = 0, specialties = '[]', verified = 0, verified_at = NULL,
            live_enabled = 0, live_minutes = NULL, live_price_cents = NULL, payout_country = NULL, payout_status = 'none',
            paypal_email = NULL, payout_bank = NULL, payout_due = NULL, payout_synced_at = NULL,
            card_keep_until = CASE WHEN card_pm_id IS NULL THEN NULL ELSE ? END,
            hidden_at = COALESCE(hidden_at, ?), left_at = ?
      WHERE user_id = ?`,
    new Date(Date.parse(now) + CARD_KEEP_DAYS * 86_400_000).toISOString(), now, now, userId,
  );
  // Where they were paid (their tax information is kept as long as tax law requires).
  await run("DELETE FROM payout_accounts WHERE expert_id = ?", userId);
  // Checkouts learners hadn't finished for this artist, and any settling-up not paid: on Stripe's form too
  // (payments.closeCheckouts; logic audit 2026-12-18, #1). A charge to their saved card under way is left to finish.
  await closeCheckouts("expert_id = ? AND COALESCE(provider_ref, '') NOT LIKE 'ppc:%'", userId);
  await run("UPDATE bookings SET status = 'expired' WHERE expert_id = ? AND status = 'pending_payment'", userId);
  return files;
}

/**
 * Cards kept after an artist deleted their profile whose CARD_KEEP_DAYS are up (or only `expertId`'s): taken off Stripe
 * and forgotten. Run by the scheduled jobs; each goes ahead if one before it fails.
 */
export async function forgetKeptCards(expertId?: string) {
  const due = await all<{ user_id: string; card_pm_id: string | null }>(
    `SELECT user_id, card_pm_id FROM expert_profiles WHERE card_keep_until IS NOT NULL AND card_keep_until <= ?${expertId ? " AND user_id = ?" : ""}
      ORDER BY card_keep_until LIMIT 20`,
    nowIso(), ...(expertId ? [expertId] : []),
  );
  const stripe = stripeClient();
  for (const c of due) {
    if (timeUp()) break;
    try {
      // A card saved with the test card form (test_pm_…) was never with Stripe.
      if (stripe && c.card_pm_id && !c.card_pm_id.startsWith("test_")) {
        await stripe.paymentMethods.detach(c.card_pm_id).catch((err: { code?: string; message?: string }) => {
          // Taken off already (by Stripe, or a run before this one stopped half way).
          if (err.code !== "resource_missing" && !/not attached/i.test(err.message ?? "")) throw err;
        });
      }
      await run(
        `UPDATE expert_profiles SET card_pm_id = NULL, card_brand = NULL, card_last4 = NULL, card_exp = NULL, card_saved_at = NULL, card_keep_until = NULL
          WHERE user_id = ? AND card_keep_until IS NOT NULL`,
        c.user_id,
      );
    } catch (err) {
      console.error(`[profile delete] Removing artist ${c.user_id}'s kept card failed; trying again with the next run.`, err);
    }
  }
}

/** Ends the profile they chose to delete, or the whole account. Check blockersFor first: this doesn't. */
export async function deleteProfile(userId: string, choice: DeleteChoice) {
  const user = await one<{ learns: number; teaches: number; email: string }>(
    "SELECT learner_since IS NOT NULL AS learns, artist_since IS NOT NULL AS teaches, email FROM users WHERE id = ?",
    userId,
  );
  if (!user) return;
  // Money of theirs Blurbule still has goes back to the card they paid it with first (the user, 2026-12-18: "Refund it to
  // their card"), while their artist profile and notices are still there to say so.
  if (choice === "artist" || (choice === "account" && user.teaches)) {
    await refundArtistCredit(userId).catch((err) => console.error(`[profile delete] Couldn't refund artist ${userId}'s credit.`, err));
  }
  const now = nowIso();
  // Their Apple connection, if they signed in with Apple in the app or on the website, is ended at Apple too, as Apple
  // asks (lib/apple.ts): its token is read here, before their sign-ins go, and Apple is told once the account is gone.
  const appleLink = choice === "account" ? await appleLinkOf(userId) : null;
  const appleToken = appleLink?.refresh_token ?? null;
  const files = await tx(async () => {
    if (choice === "learner") {
      const f = await removeLearnerSide(userId);
      await run("UPDATE users SET learner_since = NULL, learner_left_at = ?, role = CASE WHEN role = 'learner' THEN 'expert' ELSE role END WHERE id = ?", now, userId);
      return f;
    }
    if (choice === "artist") {
      const f = await removeArtistSide(userId, now);
      await run("UPDATE users SET artist_since = NULL, artist_left_at = ?, role = CASE WHEN role = 'expert' THEN 'learner' ELSE role END WHERE id = ?", now, userId);
      return f;
    }
    const f = [...(user.learns ? await removeLearnerSide(userId) : []), ...(user.teaches ? await removeArtistSide(userId, now) : [])];
    // Any other photo they uploaded that nothing uses. Tutorial videos and look photos learners kept stay (with photos
    // and videos since replaced that a learner's version of a look still has, lib/snapshots.ts), as do session
    // recordings, which belong to the learner who took the session.
    f.push(
      ...(await all<{ id: string }>(
        `SELECT id FROM files f WHERE f.owner_id = ? AND f.kind != 'recording'
            AND NOT EXISTS (SELECT 1 FROM looks l WHERE f.id IN (l.photo_before, l.photo_front, l.photo_left, l.photo_right, l.video_file))
            AND NOT EXISTS (SELECT 1 FROM look_snapshots s WHERE f.id IN (s.photo_before, s.photo_front, s.video_file))`,
        userId,
      )).map((r) => r.id),
    );
    await run("DELETE FROM notifications WHERE user_id = ?", userId);
    await run("DELETE FROM push_subscriptions WHERE user_id = ?", userId);
    await run("DELETE FROM email_tokens WHERE user_id = ?", userId);
    await run("DELETE FROM confirmations WHERE user_id = ?", userId);
    await run("DELETE FROM sessions WHERE user_id = ?", userId);
    // A sign-in the iPhone app hadn't collected yet (lib/google.ts, "The iPhone app").
    await run("DELETE FROM app_sign_ins WHERE user_id = ?", userId);
    // A one-time code for a site page the app was opening (lib/app-web.ts).
    await run("DELETE FROM app_web_links WHERE user_id = ?", userId);
    // Their Google and Apple sign-ins go too: signing in with that Google account or Apple Account again starts a new
    // account.
    await run("DELETE FROM sign_in_links WHERE user_id = ?", userId);
    await run("DELETE FROM oauth_states WHERE user_id = ?", userId);
    await run("DELETE FROM contact_messages WHERE user_id = ?", userId);
    // What they wrote and hearted on Tries, and who they blocked or were blocked by (lib/tries.ts). Their reports of
    // Tries stay for our team, from "Deleted account".
    await run("DELETE FROM try_comments WHERE user_id = ?", userId);
    await run("DELETE FROM try_hearts WHERE user_id = ?", userId);
    await run("DELETE FROM member_blocks WHERE blocker_id = ? OR blocked_id = ?", userId, userId);
    // A newsletter subscription on the same address goes too.
    await run("DELETE FROM newsletter_subscribers WHERE email = ?", user.email);
    // The reminders to get started they were sent, and their answer to "How did you hear about us?" (db/40).
    await run("DELETE FROM start_reminders WHERE user_id = ?", userId);
    await run("UPDATE users SET heard_about = NULL, heard_about_other = NULL, start_reminders_token = NULL WHERE id = ?", userId);
    // The name left on past sessions and on the tutorials learners kept: an artist's if they ever made or gave any.
    const taught = !!await one("SELECT 1 FROM looks WHERE expert_id = ? UNION ALL SELECT 1 FROM bookings WHERE expert_id = ? LIMIT 1", userId, userId);
    const former = user.teaches || taught ? "Former artist" : "Former learner";
    await run(
      `UPDATE users SET email = ?, name = 'Deleted account', first_name = ?, last_name = '', display_name = ?,
                        password_hash = 'deleted', email_verified_at = NULL, last_seen_at = NULL,
                        learner_left_at = CASE WHEN learner_since IS NOT NULL THEN ? ELSE learner_left_at END,
                        artist_left_at = CASE WHEN artist_since IS NOT NULL THEN ? ELSE artist_left_at END,
                        learner_since = NULL, artist_since = NULL, deleted_at = ?
        WHERE id = ?`,
      `deleted-${userId}@deleted.invalid`, former, former, now, now, now, userId,
    );
    return f;
  });
  // The face photo both profiles share stays while the profile they kept uses it.
  await deleteUnlessFacePhoto(files);
  if (appleToken) await revokeApple(appleToken, userId, appleLink?.refresh_client);
  // Cards they saved for checkout go from Stripe too: their Stripe customer is deleted. If Stripe can't be reached, the
  // scheduled jobs try again (forgetLeftLearnerCards).
  if (choice === "learner" || (choice === "account" && user.learns)) {
    await forgetLearnerCards(userId).catch((err) => console.error(`[profile delete] Couldn't remove learner ${userId}'s saved cards yet; the scheduled jobs try again.`, err));
  }
}
