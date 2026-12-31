import "server-only";
import { all, one, run, tx, newId, nowIso, parseJson } from "./db";
import { formatUsd } from "./money";
import { artistCardCharge, taxLabel } from "./sales-tax";
import { sellerTax } from "./tax";
import { artistCard, cardCoversSpots, chargeSpotsCard, usableCard } from "./payments";
import { coversSpotsAndChecks, tickToUseCardFor } from "./legal";
import { hasBadge } from "./badge";
import { learnerTutorialChecklist } from "./checklist-items";
import { logAdmin } from "./admin-log";
import { mailCheckReceipt } from "./mails";
import { notifyLookCheck, notifyPayout } from "./notifications";
import { videoJobState } from "./video-jobs";
import { CHECK_CENTS } from "./look-check-rules";
import { timeUp } from "./job-runs";
import { mediaUrl } from "./media";

// ---------------------------------------------------------------------------------------------
// Our team's check of a tutorial (the user, 2026-12-17: the look verification, now $1.99, "YES", with the same Verified badge
// as a paying learner's checklist; "we tell the artist what to change in order to be considered complete and earn the
// badge"; checking it again is "Free until it passes"). An artist whose published tutorial isn't Verified yet can pay
// CHECK_CENTS for our team to check it against the checklist learners tick after buying a tutorial:
//   - Charged at once to their saved card, with GST/HST for an artist who lives in Canada and the card fee on top, both
//     shown apart, as look spots are (lib/look-spots.ts). Declined, nothing is bought.
//   - Our team is told at once, and every 24 hours until they've checked it (lib/team-reminders.ts).
//   - Our team ticks the checklist for the video that's up then. Every item ticked: it passes, and that video has the
//     Verified badge (lib/badge.ts). Otherwise they say what to change; the artist makes the changes and asks again,
//     free, as many times as it takes.
//   - The badge goes with the video: a new video needs a check of its own, or a learner's checklist.
//   - A look deleted before it passes: its check closes, and isn't refunded.
//   - Several at once (the user, 2026-12-19: "clicking this should allow you select which look(s) you want to verify",
//     then "one charge"): the artist ticks the tutorials they want checked, and they're paid for together, in one card
//     payment with one card fee and one receipt (requestChecks). Each is still checked on its own.
// ---------------------------------------------------------------------------------------------

export type LookCheckStatus = "pending" | "failed" | "waiting" | "changes" | "passed" | "closed";

export type LookCheck = {
  id: string;
  look_id: string;
  expert_id: string;
  payment_id: string | null;
  /** The checks asked for together, paid for in one card payment: the id of the first (IN_BATCH). */
  batch_id: string | null;
  status: LookCheckStatus;
  video_file: string | null;
  items: string | null;
  note: string | null;
  checked_by: string | null;
  checked_at: string | null;
  checks: number;
  asked_at: string | null;
  created_at: string;
  paid_at: string | null;
};

/** One line of the checklist as our team left it. */
export type CheckedItem = { id: string; text: string; ticked: boolean };

/** A check being paid for is left alone this long; one older is settled from its payment (settleStale). */
const PENDING_MS = 10 * 60_000;
const OPEN = "('pending','waiting','changes')";

/**
 * SQL, true for a check (aliased `k`) paid for in the card payment whose ref_id is the `?` given twice: the checks an
 * artist asked for together share a batch, the id of the first (requestChecks; db/27_check_batches.sql). One asked for
 * before batches began has none: its own id is its payment's ref_id.
 */
const IN_BATCH = (k = "k") => `(${k}.batch_id = ? OR (${k}.batch_id IS NULL AND ${k}.id = ?))`;

/** The most tutorials paid for together: more can be asked for again straight after. */
const MAX_BATCH = 50;

/**
 * The tutorials checks are for, in a sentence: "“Soft glam”", "2 tutorials: “Soft glam” and “Bold brows”", and past 3
 * names, "5 tutorials: “A”, “B”, “C” and 2 more".
 */
export function checkedWords(titles: (string | null)[]) {
  const named = titles.map((t) => (t ? `“${t}”` : "your tutorial"));
  if (named.length <= 1) return named[0] ?? "your tutorial";
  const shown = named.length > 3 ? [...named.slice(0, 3), `${named.length - 3} more`] : named;
  return `${named.length} tutorials: ${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

type CheckLook = {
  id: string; expert_id: string; title: string; kind: string; status: string; sell_tutorial: number; video_file: string | null;
  deleted_at: string | null; left_at: string | null; removed_at: string | null; held_at: string | null;
  badge_removed_at: string | null; badge_removed_video: string | null;
};

const lookOf = (lookId: string) =>
  one<CheckLook>(
    `SELECT id, expert_id, title, kind, status, sell_tutorial, video_file, deleted_at, left_at, removed_at, held_at, badge_removed_at, badge_removed_video
       FROM looks WHERE id = ?`,
    lookId,
  );

/**
 * What checks of `n` tutorials cost an artist now, as checkout itemises it: the checks, one card fee for them all, and
 * GST/HST on both for an artist in Canada.
 */
export async function checkQuote(expertId: string, n = 1) {
  return quoteFor(await sellerTax(expertId), n);
}

function quoteFor(seller: Awaited<ReturnType<typeof sellerTax>>, n: number) {
  const cents = CHECK_CENTS * n;
  const c = artistCardCharge(seller, cents);
  return { cents, tax: c.tax, cardFee: c.cardFee, total: c.total };
}

/**
 * Our team's check as it's offered to an artist (components/CheckNudge.tsx): the tutorials they could have checked now
 * (looksToCheck), what checking 1 of them up to all of them comes to, line by line, and the card it's charged to. Null
 * when there's none to check.
 */
export async function checkOffer(expertId: string) {
  const looks = await looksToCheck(expertId);
  if (!looks.length) return null;
  const seller = await sellerTax(expertId);
  const card = await usableCard(expertId);
  return {
    looks: looks.map((l) => ({ id: l.id, title: l.title, photo: mediaUrl(l.photo) })),
    quotes: looks.map((_, i) => {
      const q = quoteFor(seller, i + 1);
      return { cents: q.cents, taxLabel: q.tax ? taxLabel(q.tax.province) : null, taxCents: q.tax?.cents ?? 0, cardFee: q.cardFee, total: q.total };
    }),
    last4: card?.card_last4 ?? null,
    expired: !card && !!(await artistCard(expertId)),
    // A card saved in the iPhone app: the website's card agreement is asked once in the form (2026-12-29).
    agree: !!card && !coversSpotsAndChecks(card.debit_consent_version),
  };
}

export type CheckOffer = NonNullable<Awaited<ReturnType<typeof checkOffer>>>;

/** The checklist our team ticks: the one learners tick after buying a tutorial of this kind of look. */
export const checkChecklist = (kind: string | null | undefined) => learnerTutorialChecklist(kind);

/** What our team ticked on a check, in the checklist's order. */
export const checkedItems = (c: Pick<LookCheck, "items">) => parseJson<CheckedItem[]>(c.items, []);

/** A look's check now: the one open, else its latest that was paid for. */
export async function lookCheckOf(lookId: string): Promise<LookCheck | undefined> {
  return await one<LookCheck>(
    `SELECT * FROM look_checks WHERE look_id = ? AND status NOT IN ('failed')
      ORDER BY CASE WHEN status IN ${OPEN} THEN 0 ELSE 1 END, created_at DESC LIMIT 1`,
    lookId,
  );
}

/**
 * Settles a look's check left half-paid more than PENDING_MS ago (the page was closed mid-payment, say), from its
 * payment: paid, it goes to our team; declined or never charged, it's failed, so a new one can be asked for.
 */
async function settleStale(lookId: string) {
  const old = await one<{ id: string }>(
    "SELECT id FROM look_checks WHERE look_id = ? AND status = 'pending' AND created_at < ?",
    lookId,
    new Date(Date.now() - PENDING_MS).toISOString(),
  );
  if (old) await settlePending(old.id, false);
}

/**
 * A check left pending, settled from its latest payment, unless that's still pending (the scheduled jobs find out what
 * Stripe did first: payments.settleCardCharges). Paid, it goes to our team, with its receipt; declined or never charged,
 * it's failed, so a new one can be asked for. `tell`: the artist hears what happened (they weren't told when they
 * asked, because Stripe's answer was lost, or their request stopped half way); `why`, why the card was declined.
 */
async function settlePending(checkId: string, tell: boolean, why?: string) {
  // Its payment's ref_id: its batch, for checks asked for together (IN_BATCH).
  const c = await one<{ key: string; expert_id: string }>(
    "SELECT COALESCE(k.batch_id, k.id) AS key, k.expert_id FROM look_checks k WHERE k.id = ? AND k.status = 'pending'",
    checkId,
  );
  if (!c) return;
  const p = await one<{ id: string; status: string; provider_ref: string | null; total_cents: number }>(
    "SELECT id, status, provider_ref, total_cents FROM payments WHERE kind = 'check' AND ref_id = ? ORDER BY created_at DESC LIMIT 1",
    c.key,
  );
  if (p?.status === "pending") return;
  // Every check the payment was for that's still pending, settled together.
  const checks = await all<{ look_id: string; title: string | null }>(
    `SELECT k.look_id, l.title FROM look_checks k LEFT JOIN looks l ON l.id = k.look_id WHERE ${IN_BATCH()} AND k.status = 'pending' ORDER BY k.created_at, k.id`,
    c.key, c.key,
  );
  const alone = checks.length === 1;
  const look = checkedWords(checks.map((k) => k.title));
  const path = alone ? `/studio/looks/${checks[0].look_id}` : "/studio/looks";
  if (p?.status === "paid") {
    const now = nowIso();
    const done = Number(
      (await run(`UPDATE look_checks SET status = 'waiting', payment_id = ?, paid_at = ?, asked_at = ? WHERE ${IN_BATCH("look_checks")} AND status = 'pending'`, p.id, now, now, c.key, c.key)).changes,
    );
    if (!done) return;
    await mailCheckReceipt(p.id).catch((err) => console.error(`[look checks] Couldn't send the receipt for payment ${p.id}.`, err));
    if (tell) {
      await notifyPayout(c.expert_id, {
        title: alone ? "Your tutorial check is paid for" : "Your tutorial checks are paid for",
        body: `Your card was charged ${formatUsd(p.total_cents)} for our team’s check of ${look}. We’ll check ${alone ? "it" : "them"} and let you know.`,
        path,
      }).catch((err) => console.error(`[look checks] Couldn't tell artist ${c.expert_id} their check is paid for.`, err));
    }
    return;
  }
  const done = Number((await run(`UPDATE look_checks SET status = 'failed', payment_id = ? WHERE ${IN_BATCH("look_checks")} AND status = 'pending'`, p?.id ?? null, c.key, c.key)).changes);
  if (!done || !tell) return;
  await notifyPayout(c.expert_id, {
    title: alone ? "Your tutorial check wasn’t paid for" : "Your tutorial checks weren’t paid for",
    body:
      p?.provider_ref === "card-on-file-declined"
        ? `${(why || "Your card was declined.").replace(/\.?$/, ".")} Nothing was charged for our check of ${look}. You can save a new card on the Payouts page, then ask for the check again.`
        : `The payment for our check of ${look} didn’t go through, so nothing was charged. You can ask for the check again from ${alone ? "the look’s page" : "your Looks page"}.`,
    path,
  }).catch((err) => console.error(`[look checks] Couldn't tell artist ${c.expert_id} their check wasn't paid for.`, err));
}

/** A check's card payment whose outcome the scheduled jobs found out (payments.settleCardCharges): its check is settled from it. */
export async function checkChargeSettled(paymentId: string, why?: string) {
  // One of the checks it was for that's still pending: the others are settled with it.
  const c = await one<{ id: string }>(
    `SELECT k.id FROM payments p JOIN look_checks k ON (k.batch_id = p.ref_id OR (k.batch_id IS NULL AND k.id = p.ref_id))
      WHERE p.id = ? AND p.kind = 'check' AND k.status = 'pending' ORDER BY k.created_at, k.id LIMIT 1`,
    paymentId,
  );
  if (c) await settlePending(c.id, true, why);
}

/** Checks left pending longer than PENDING_MS whose payment isn't (it never began, or its request stopped): settled from it. */
export async function settleStaleChecks() {
  for (const c of await all<{ id: string }>(
    `SELECT k.id FROM look_checks k WHERE k.status = 'pending' AND k.created_at < ?
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.kind = 'check' AND p.ref_id = COALESCE(k.batch_id, k.id) AND p.status = 'pending')
      ORDER BY k.created_at LIMIT 20`,
    new Date(Date.now() - PENDING_MS).toISOString(),
  )) {
    if (timeUp()) break;
    await settlePending(c.id, true).catch((err) => console.error(`[look checks] Couldn't settle check ${c.id}.`, err));
  }
}

/**
 * How long a check purchase started in the iPhone app, not yet confirmed by Apple, holds its tutorials (the user,
 * 2026-12-30: "yes" to the money proposal's fix 2): Ask to Buy waiting for a family organiser, or the app closed right
 * after Apple charged. Meanwhile the website says so instead of offering the card, so nobody pays for a check twice. A
 * purchase they cancel at Apple's sheet lets go at once (app-checks.cancelAppCheck).
 */
export const APP_CHECK_WAIT_MS = 86_400_000;

/** What a tutorial whose check is being paid for in the app says, in place of the card. */
export const IN_APP_GOING_THROUGH = "Payment going through in the app.";
const IN_APP_GOING_THROUGH_NEXT = "Once Apple confirms it, its check goes to our team.";

/** The tutorials of theirs a check purchase started in the app names, while it's going through (APP_CHECK_WAIT_MS). */
export async function appChecksGoingThrough(expertId: string, now = Date.now()): Promise<Set<string>> {
  const rows = await all<{ look_ids: string }>(
    "SELECT look_ids FROM app_check_buys WHERE user_id = ? AND payment_id IS NULL AND created_at > ?",
    expertId, new Date(now - APP_CHECK_WAIT_MS).toISOString(),
  );
  return new Set(rows.flatMap((r) => parseJson<string[]>(r.look_ids, [])));
}

/** Why a tutorial whose check is being paid for in the app can't be paid for again meanwhile. */
const goingThroughWords = () => `${IN_APP_GOING_THROUGH} ${IN_APP_GOING_THROUGH_NEXT}`;

/** Where a tutorial whose check is being paid for in the app says so (verifiedBoxOf): a heading, and what's next. */
export const inAppGoingThrough = () => ({ lead: IN_APP_GOING_THROUGH, text: IN_APP_GOING_THROUGH_NEXT });

/** What an open check means for the artist, when they try to ask for another. */
function openWords(c: LookCheck) {
  if (c.status === "pending") return "A payment for its check is going through. Try again in a minute.";
  if (c.status === "changes") return "Our team asked for changes. Once they’re made, ask us to check it again: it’s free.";
  return "It’s with our team already. We’ll let you know when it’s checked.";
}

/**
 * Why this look can't be checked now, in the artist's words, or null when it can: a published tutorial of theirs with a
 * video that's ready and no Verified badge yet.
 */
export async function cantCheck(look: CheckLook): Promise<string | null> {
  if (look.deleted_at || look.left_at) return "This look has been deleted.";
  if (!look.sell_tutorial) return "Only a look sold as a video tutorial can be checked.";
  if (look.removed_at) return "Our team took this look down, so it can’t be checked.";
  if (look.held_at) return "This look is off sale until it’s fixed. Once it’s back on sale, it can be checked.";
  if (look.status !== "published") return "Publish the look first, then have it checked.";
  if (!look.video_file) return "Upload its video first.";
  if ((await videoJobState(look.id)).processing) return "Its new video is still being prepared. Once it’s ready, have it checked.";
  if (look.badge_removed_at && look.badge_removed_video === look.video_file) return "Our team took the Verified badge off this video. A new video can earn it again.";
  if (await hasBadge(look.id)) return "It already has the Verified badge.";
  return null;
}

/**
 * The published tutorials of theirs that our team could check now, for the offer on an artist's overview and Looks page
 * (the user, 2026-12-19: "slyly incorporate something like this to encourage people to pay for verification check/badge",
 * then "clicking this should allow you select which look(s) you want to verify"): those with no check open, the
 * best-selling first, then the newest. None while their account is suspended.
 */
export async function looksToCheck(expertId: string): Promise<{ id: string; title: string; photo: string | null }[]> {
  if (await one("SELECT 1 FROM users WHERE id = ? AND suspended_at IS NOT NULL", expertId)) return [];
  const looks = await all<{ id: string; photo_front: string | null }>(
    `SELECT l.id, l.photo_front FROM looks l
      WHERE l.expert_id = ? AND l.status = 'published' AND l.deleted_at IS NULL AND l.video_file IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM look_checks c WHERE c.look_id = l.id AND c.status IN ${OPEN})
      ORDER BY (SELECT COUNT(*) FROM purchases pu WHERE pu.look_id = l.id) DESC, l.published_at DESC, l.id`,
    expertId,
  );
  const out: { id: string; title: string; photo: string | null }[] = [];
  // Not one whose check is being paid for in the app (appChecksGoingThrough).
  const going = await appChecksGoingThrough(expertId);
  for (const { id, photo_front } of looks) {
    if (going.has(id)) continue;
    const look = await lookOf(id);
    if (look && !(await cantCheck(look))) out.push({ id, title: look.title, photo: photo_front });
  }
  return out;
}

/**
 * The artist pays for our team to check the tutorials of theirs they ticked (the user, 2026-12-19: "clicking this should
 * allow you select which look(s) you want to verify", then "one charge"), together, in one payment on their saved card:
 * one card fee, one receipt. Our team hears of each from the scheduled jobs (lib/team-reminders.ts), and checks each on
 * its own. A message for the artist either way.
 */
export async function requestChecks(expertId: string, lookIds: string[]): Promise<{ ok: string } | { error: string }> {
  const ids = [...new Set(lookIds.map(String))].slice(0, MAX_BATCH);
  if (!ids.length) return { error: "Tick the tutorials you’d like our team to check." };
  if (await one("SELECT 1 FROM users WHERE id = ? AND suspended_at IS NOT NULL", expertId)) {
    return { error: "Your account is suspended, so you can’t have a tutorial checked for now. Reply to our email if you’d like to tell us your side." };
  }
  const many = ids.length > 1;
  const looks: CheckLook[] = [];
  const going = await appChecksGoingThrough(expertId);
  for (const lookId of ids) {
    const look = await lookOf(lookId);
    if (!look || look.expert_id !== expertId) return { error: many ? "We couldn’t find one of those looks. Refresh the page and try again." : "We couldn’t find that look." };
    await settleStale(lookId);
    const why = (await cantCheck(look)) ?? (going.has(look.id) ? goingThroughWords() : null);
    if (why) return { error: many ? `“${look.title}”: ${why}` : why };
    looks.push(look);
  }
  if (!(await usableCard(expertId))) {
    return { error: (await artistCard(expertId)) ? "Your card on file has expired. Save a new one on the Payouts page first." : "Save a card on the Payouts page first: the check is charged to it." };
  }
  // A card saved in the iPhone app is charged for a check once they agree to the website's card agreement, ticked in the
  // form (actions/studio.ts; the user approved the card agreement proposal, 2026-12-29).
  if (!(await cardCoversSpots(expertId))) return { error: tickToUseCardFor("team checks") };
  const q = await checkQuote(expertId, looks.length);
  const claim = await tx<{ error: string } | { key: string }>(async () => {
    // One check at a time for each look, locked in the same order each time, so two requests can't wait on each other.
    for (const id of [...ids].sort()) await one("SELECT 1 FROM looks WHERE id = ? FOR UPDATE", id);
    for (const look of looks) {
      const open = await one<LookCheck>(`SELECT * FROM look_checks WHERE look_id = ? AND status IN ${OPEN}`, look.id);
      if (open) return { error: many ? `“${look.title}”: ${openWords(open)}` : openWords(open) };
    }
    // Their batch, the first's id, is the payment's ref_id (IN_BATCH).
    const key = newId();
    for (const [i, look] of looks.entries()) {
      await run(
        "INSERT INTO look_checks (id, look_id, expert_id, status, video_file, batch_id) VALUES (?, ?, ?, 'pending', ?, ?)",
        i ? newId() : key, look.id, expertId, look.video_file, key,
      );
    }
    return { key };
  });
  if ("error" in claim) return { error: claim.error };
  const r = await chargeSpotsCard(expertId, {
    refId: claim.key, cents: q.cents, tax: q.tax, total: q.total, kind: "check",
    description: many ? `Blurbule tutorial checks (${looks.length})` : `Blurbule tutorial check: ${looks[0].title}`,
  });
  // Stripe's answer was lost: the checks wait until the scheduled jobs find out whether the card was charged
  // (payments.settleCardCharges), and the artist hears either way (checkChargeSettled).
  if (r.kind === "unknown") {
    await run(`UPDATE look_checks SET payment_id = ? WHERE ${IN_BATCH("look_checks")} AND status = 'pending'`, r.paymentId, claim.key, claim.key);
    return { error: "We didn’t hear back from your card’s bank in time, so we can’t tell yet whether it went through. We’ll check within a few minutes and let you know. You won’t be charged twice." };
  }
  if (r.kind !== "paid") {
    await run(`UPDATE look_checks SET status = 'failed', payment_id = ? WHERE ${IN_BATCH("look_checks")} AND status = 'pending'`, r.kind === "declined" ? r.paymentId : null, claim.key, claim.key);
    return {
      error:
        r.kind === "declined"
          ? `Your card was declined: ${r.why.replace(/\.$/, "")}. Nothing was charged. You can save a new card on the Payouts page.`
          : r.kind === "no-agreement"
            ? tickToUseCardFor("team checks")
            : "Save a card on the Payouts page first: the check is charged to it.",
    };
  }
  const now = nowIso();
  await run(`UPDATE look_checks SET status = 'waiting', payment_id = ?, paid_at = ?, asked_at = ? WHERE ${IN_BATCH("look_checks")} AND status = 'pending'`, r.paymentId, now, now, claim.key, claim.key);
  await mailCheckReceipt(r.paymentId).catch((err) => console.error(`[look checks] Couldn't send the receipt for payment ${r.paymentId}.`, err));
  return { ok: `Paid ${formatUsd(r.total)}. Our team will check ${many ? `your ${looks.length} tutorials` : "it"} and let you know.` };
}

/** Our team's check of one tutorial, from its page in the studio (requestChecks). */
export const requestCheck = (expertId: string, lookId: string) => requestChecks(expertId, [lookId]);

/** After our team asked for changes: the artist made them, and asks for the check again, free. */
export async function askAgain(expertId: string, lookId: string): Promise<{ ok: string } | { error: string }> {
  if (await one("SELECT 1 FROM users WHERE id = ? AND suspended_at IS NOT NULL", expertId)) {
    return { error: "Your account is suspended, so you can’t have a tutorial checked for now. Reply to our email if you’d like to tell us your side." };
  }
  const look = await lookOf(lookId);
  if (!look || look.expert_id !== expertId) return { error: "We couldn’t find that look." };
  if (look.deleted_at || look.left_at) return { error: "This look has been deleted." };
  if ((await videoJobState(lookId)).processing) return { error: "Its new video is still being prepared. Once it’s ready, ask us to check it again." };
  const done = await run("UPDATE look_checks SET status = 'waiting', asked_at = ? WHERE look_id = ? AND expert_id = ? AND status = 'changes'", nowIso(), lookId, expertId);
  if (!done.changes) {
    const c = await lookCheckOf(lookId);
    return { error: c?.status === "waiting" ? "It’s with our team already. We’ll let you know when it’s checked." : "There’s no check waiting for your changes on this look." };
  }
  return { ok: "Sent to our team again. We’ll let you know when it’s checked." };
}

/**
 * Our team's decision on a check waiting for them: every item on the checklist ticked passes it, and the video they
 * watched (`video`, still the look's video) has the Verified badge; anything else asks the artist for changes, with
 * what wasn't ticked and our note. The artist is told on the site, by push and by email; it's in the activity log.
 */
export async function decideCheck(
  checkId: string,
  adminId: string,
  d: { pass: boolean; video: string; ticked: string[]; note: string },
): Promise<{ ok: string } | { error: string }> {
  const c = await one<LookCheck>("SELECT * FROM look_checks WHERE id = ?", checkId);
  if (!c) return { error: "We couldn’t find that check." };
  if (c.status !== "waiting") return { error: c.status === "changes" || c.status === "passed" ? "It has been decided already. Refresh the page." : "It isn’t waiting for a check." };
  const look = await lookOf(c.look_id);
  if (!look || look.deleted_at || look.left_at) return { error: "The look has been deleted, so there’s nothing to check." };
  if (look.video_file !== d.video) return { error: "The artist uploaded a new video while you were checking. Refresh the page and check the new one." };
  const list = checkChecklist(look.kind);
  const items: CheckedItem[] = list.map((i) => ({ id: i.id, text: i.text, ticked: d.ticked.includes(i.id) }));
  const missed = items.filter((i) => !i.ticked);
  const note = d.note.trim().slice(0, 1000);
  if (d.pass && missed.length) return { error: "Tick every item to pass it, or ask for changes." };
  if (!d.pass && !missed.length && !note) return { error: "Untick what needs changing, or say in the note what to change." };
  if (!d.pass && missed.some((i) => i.id === "else") && !note) return { error: "Say in the note what else needs changing." };
  const now = nowIso();
  const done = await tx(async () => {
    const r = await run(
      `UPDATE look_checks SET status = ?, items = ?, note = ?, checked_by = ?, checked_at = ?, checks = checks + 1, video_file = ?
        WHERE id = ? AND status = 'waiting'`,
      d.pass ? "passed" : "changes", JSON.stringify(items), note || null, adminId, now, d.video, checkId,
    );
    if (!r.changes) return false;
    // Passing it is our team's latest word on this video, so a badge they took off it earlier is back.
    if (d.pass) {
      await run(
        "UPDATE looks SET badge_removed_at = NULL, badge_removed_by = NULL, badge_removed_video = NULL, badge_removed_note = NULL WHERE id = ? AND badge_removed_video = ?",
        look.id, d.video,
      );
    }
    return true;
  });
  if (!done) return { error: "It has been decided already. Refresh the page." };
  await logAdmin(
    adminId,
    d.pass ? "look_check_passed" : "look_check_changes",
    d.pass
      ? `Checked “${look.title}” and passed it: the Verified badge for its video`
      : `Checked “${look.title}” and asked for changes: ${[...missed.map((i) => i.text), ...(note ? [`“${note}”`] : [])].join(" ")}`,
    { type: "look", id: look.id },
  );
  await notifyLookCheck(look.id, d.pass ? { pass: true, published: look.status === "published" } : { pass: false, missed: missed.filter((i) => i.id !== "else").map((i) => i.text), note });
  return { ok: d.pass ? "Passed. The artist has been told, and the video has the Verified badge." : "Sent. The artist has been told what to change." };
}

/** A look deleted (lib/look-spots.ts removeLook) or its artist's profile gone: any check still open closes, unrefunded. */
export async function closeChecks(where: { lookId: string } | { expertId: string }) {
  if ("lookId" in where) await run("UPDATE look_checks SET status = 'closed' WHERE look_id = ? AND status IN ('waiting','changes')", where.lookId);
  else await run("UPDATE look_checks SET status = 'closed' WHERE expert_id = ? AND status IN ('waiting','changes')", where.expertId);
}

/**
 * The tutorials an artist ticked to have checked through Apple in the iPhone app (lib/app-checks.ts; the user,
 * 2026-12-25), checked as requestChecks checks them before charging a card: theirs, checkable now (cantCheck), none
 * with a check open. The looks, or why not, in the artist's words.
 */
export async function appCheckable(expertId: string, lookIds: string[]): Promise<{ looks: CheckLook[] } | { error: string }> {
  const ids = [...new Set(lookIds.map(String))].slice(0, MAX_BATCH);
  if (!ids.length) return { error: "Tick the tutorials you’d like our team to check." };
  if (await one("SELECT 1 FROM users WHERE id = ? AND suspended_at IS NOT NULL", expertId)) {
    return { error: "Your account is suspended, so you can’t have a tutorial checked for now. Reply to our email if you’d like to tell us your side." };
  }
  const many = ids.length > 1;
  const looks: CheckLook[] = [];
  const going = await appChecksGoingThrough(expertId);
  for (const lookId of ids) {
    const look = await lookOf(lookId);
    if (!look || look.expert_id !== expertId) return { error: many ? "We couldn’t find one of those looks. Refresh and try again." : "We couldn’t find that look." };
    await settleStale(lookId);
    const why = (await cantCheck(look)) ?? (going.has(look.id) ? goingThroughWords() : null);
    if (why) return { error: many ? `“${look.title}”: ${why}` : why };
    const open = await one<LookCheck>(`SELECT * FROM look_checks WHERE look_id = ? AND status IN ${OPEN}`, look.id);
    if (open) return { error: many ? `“${look.title}”: ${openWords(open)}` : openWords(open) };
    looks.push(look);
  }
  return { looks };
}

/**
 * Checks Apple has been paid for (lib/app-checks.ts): each look that can still be checked goes to our team, as a paid
 * card check does (status 'waiting'), together as one batch (`key`, the payment's ref_id). Bought means theirs, so a look
 * that can't be checked any more (deleted, Verified meanwhile, or a check already open) is left out: Apple can refund it.
 */
export async function openPaidChecks(expertId: string, lookIds: string[], paymentId: string, key: string) {
  const opened: { id: string; title: string }[] = [];
  const skipped: { id: string; title: string }[] = [];
  const now = nowIso();
  await tx(async () => {
    for (const id of [...lookIds].sort()) await one("SELECT 1 FROM looks WHERE id = ? FOR UPDATE", id);
    for (const lookId of lookIds) {
      const look = await lookOf(lookId);
      if (!look || look.expert_id !== expertId) continue;
      const open = await one(`SELECT 1 FROM look_checks WHERE look_id = ? AND status IN ${OPEN}`, lookId);
      if (open || (await cantCheck(look))) {
        skipped.push({ id: lookId, title: look.title });
        continue;
      }
      await run(
        "INSERT INTO look_checks (id, look_id, expert_id, status, video_file, batch_id, payment_id, paid_at, asked_at) VALUES (?, ?, ?, 'waiting', ?, ?, ?, ?, ?)",
        opened.length ? newId() : key, lookId, expertId, look.video_file, key, paymentId, now, now,
      );
      opened.push({ id: lookId, title: look.title });
    }
  });
  return { opened, skipped };
}

/**
 * Apple refunded checks bought in the app (the user, 2026-12-25): those not done yet close without being done; a check
 * already done keeps its result, and a Verified badge it earned stays. `reopen`: Apple reversed the refund, so the
 * checks it closed go back as they were, unless the look has gone or has another check open by then.
 */
export async function appleCheckRefund(paymentId: string, reopen = false) {
  if (!reopen) {
    await run("UPDATE look_checks SET status = 'closed' WHERE payment_id = ? AND status IN ('waiting','changes')", paymentId);
    return;
  }
  await run(
    // Not checked yet: back to our team; checked once with changes asked for: back to waiting for those changes.
    `UPDATE look_checks SET status = CASE WHEN checked_at IS NULL THEN 'waiting' ELSE 'changes' END, asked_at = ?
      WHERE payment_id = ? AND status = 'closed'
        AND EXISTS (SELECT 1 FROM looks l WHERE l.id = look_checks.look_id AND l.deleted_at IS NULL AND l.left_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM look_checks o WHERE o.look_id = look_checks.look_id AND o.id <> look_checks.id AND o.status IN ${OPEN})`,
    nowIso(), paymentId,
  );
}
