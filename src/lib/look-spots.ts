import "server-only";
import { triesPhotosOf } from "./tries";
import { DateTime } from "luxon";
import { all, one, run, tx, newId, nowIso } from "./db";
import { MIN_CARD_CHARGE_CENTS, formatUsd } from "./money";
import { artistCardCharge } from "./sales-tax";
import { sellerTax } from "./tax";
import { artistCard, cardCoversSpots, chargeArtistFee, chargeSpotsCard, chargeStillOwed, feeKeys, usableCard } from "./payments";
import { coversSpotsAndChecks, tickToUseCardFor } from "./legal";
import { notifyPayout } from "./notifications";
import { lookLeftSale } from "./off-sale";
import { lookTaken, publishProblems } from "./studio";
import { forgetSnapshots } from "./snapshots";
import { deleteFile } from "./files";
import { getLook } from "./queries";
import { mailSpotsReceipt } from "./mails";
import { closeChecks } from "./look-checks";
import { claimReminder, forgetUnsent } from "./reminders";
import { timeUp } from "./job-runs";
import { FREE_LOOKS, SPOT_BUNDLE_WORDS, SPOT_CENTS, SPOT_REMIND_DAYS, SPOTS_MAX_BUY, looksWords, spotsMonthCents } from "./look-spot-rules";
import { PLAN_GIVES_ROOM_SQL, PLAN_ROOM_SQL, appPlanOf, appRoomOf, hadAppRoom, roomTimes } from "./app-spot-room";

// ---------------------------------------------------------------------------------------------
// Look spots (the user, 2026-12-15: "the looks should have 3 maximum free (tutorials and live sessions combined)", and
// their answers; the price and renewals as they decided on 2026-12-12, the months and counting as on 2026-12-18). An
// artist's first FREE_LOOKS looks are free: every look counts but a draft, and one taught both as a tutorial and live
// counts as 2 (the user, 2026-12-18: "it should count twice"; LOOK_WEIGHT_SQL). Drafts are free, one at a time (the user,
// 2026-12-19: "the draft should not take up a look spot. it should be free to save a draft, however an artist cant have
// more than 1 draft - any unpublished draft has to be deleted or published to clear up room to create another draft";
// they counted before): publishing is when a look takes a free look or a spot (noRoomToPublish). Each look above that
// takes a spot, $1.29 (SPOT_CENTS) a month, on the card they saved:
//   - Bought as they need them, any number, on their Looks page. The first starts their month, which ends on the same
//     date the next month (the user, 2026-12-18: "every calendar month not 28days (e.g Feb 14 to Mar 14)"; monthEnd);
//     one bought later costs its share of what's left of it. The card fee is added and shown apart, and GST/HST for an
//     artist who lives in Canada, at their province's rate.
//   - Renewed when the month ends, for every look above the free ones they keep: spots they bought and no longer use
//     aren't charged. They're reminded 3 days before. Nothing is refunded, used or not (the user, 2026-12-18: "artist
//     cant get refund on look spot they did not use, only cancel to prevent renewal"). To pay less, they choose which
//     looks renew, with Cancel renewal on their Looks page (chooseRenewals; the user, 2026-12-18: "they can choose how
//     many looks they want to renew and the renewal payment will be adjusted accordingly", and "a"): a look they don't
//     renew stays until the month ends, then is deleted before the renewal counts their looks. Deleting a look also
//     stops its charge.
//   - If the card can't pay the renewal, it's owed on their balance like their other charges (comes off their earnings),
//     they're told, and their newest looks beyond the free ones are hidden until it's paid. Still owed when the next
//     month begins, those looks are deleted (learners who bought or booked one keep it); it stays owed.
//   - Artists who had more looks than are free before look spots began get their first month free, and are told.
// Room can also be paid for in the iPhone app, as an App Store subscription (the user, 2026-12-25; lib/app-spots.ts): its
// room counts like spots bought here, and the site neither sells spots nor renews for looks it covers while it runs, so
// nobody pays twice. When it ends, the newest looks that no longer fit go back to drafts, which are free, and come back
// on sale by themselves when there's room again (fitLooksToRoom). For an artist who has had room in the app, the site
// charges only for look spots bought here: looks above those follow the app's rules, never a charge or something owed
// here (the user, 2026-12-30: "implement the best" of the look spots proposal; renewDue). Room set to renew waits up to
// a day for Apple's renewal after its month ends (app-spot-room.RENEWAL_WAIT_MS).
// An artist can delete any look of theirs: one learners bought or booked goes from their studio and stops counting,
// and those learners keep it, with its records (the user, 2026-12-15: "they can delete it but people that already bought
// it keep it (records of it remains)").
// ---------------------------------------------------------------------------------------------

export { FREE_LOOKS, SPOT_BUNDLE_WORDS, SPOT_CENTS, SPOT_REMIND_DAYS, SPOTS_MAX_BUY, looksWords, spotsMonthCents };

const DAY_MS = 86_400_000;
/** How long buying spots counts as going through: another purchase waits meanwhile. */
const PENDING_MS = 10 * 60_000;

/**
 * SQL, true for a draft its artist is working on (aliased `l`): not on sale, and not a look our team hid, held or took
 * down, one hidden until look spots are paid for (hideExtras), one they deleted that learners keep, or one left when
 * they deleted their artist profile. Free, and an artist has one at a time (the user, 2026-12-19; draftOf).
 */
export const DRAFT_SQL = (l = "l") =>
  `(${l}.status = 'draft' AND ${l}.hidden_at IS NULL AND ${l}.held_at IS NULL AND ${l}.unpaid_at IS NULL AND ${l}.removed_at IS NULL AND ${l}.deleted_at IS NULL AND ${l}.left_at IS NULL)`;

/** DRAFT_SQL, for a look already loaded. */
export const isDraft = (l: {
  status: string; hidden_at: string | null; held_at: string | null; unpaid_at: string | null; removed_at: string | null; deleted_at: string | null; left_at: string | null;
}) => l.status === "draft" && !l.hidden_at && !l.held_at && !l.unpaid_at && !l.removed_at && !l.deleted_at && !l.left_at;

/**
 * SQL, true for a look (aliased `l`) that counts towards its artist's looks: every published one of theirs, and one off
 * sale for now (hidden or held by our team, or hidden until look spots are paid for), but not a draft (DRAFT_SQL; the
 * user, 2026-12-19: "the draft should not take up a look spot"), one our team took down (it can't go back on sale), one
 * they deleted that learners keep, or one left when they deleted their artist profile.
 */
export const COUNTS_SQL = (l = "l") => `(${l}.deleted_at IS NULL AND ${l}.left_at IS NULL AND ${l}.removed_at IS NULL AND NOT ${DRAFT_SQL(l)})`;

/**
 * SQL, how many looks a look (aliased `l`) counts as: 2 when it's taught both as a tutorial and live, 1 otherwise, a
 * draft not set up yet included (the user, 2026-12-18: "it should count twice"; it counted once before).
 */
export const LOOK_WEIGHT_SQL = (l = "l") => `(CASE WHEN ${l}.sell_tutorial = 1 AND ${l}.sell_live = 1 THEN 2 ELSE 1 END)`;

/** What an artist's looks that count (COUNTS_SQL) come to (LOOK_WEIGHT_SQL), and how many of them are taught both ways. */
async function lookTally(expertId: string) {
  const r = await one<{ n: number; two_ways: number }>(
    `SELECT COALESCE(SUM(${LOOK_WEIGHT_SQL()}), 0) AS n, COALESCE(SUM(CASE WHEN l.sell_tutorial = 1 AND l.sell_live = 1 THEN 1 ELSE 0 END), 0) AS two_ways
       FROM looks l WHERE l.expert_id = ? AND ${COUNTS_SQL()}`,
    expertId,
  );
  return { n: Number(r!.n), twoWays: Number(r!.two_ways) };
}

/** What an artist's looks count as (lookTally): one taught both as a tutorial and live counts as 2. */
export async function lookCount(expertId: string) {
  return (await lookTally(expertId)).n;
}

/**
 * The draft an artist is working on (DRAFT_SQL), other than look `except`: they have one at a time (the user, 2026-12-19:
 * "any unpublished draft has to be deleted or published to clear up room to create another draft"). Their newest, if
 * they had more before the rule began.
 */
export async function draftOf(expertId: string, except?: string) {
  return await one<{ id: string; title: string }>(
    `SELECT l.id, l.title FROM looks l WHERE l.expert_id = ? AND ${DRAFT_SQL()}${except ? " AND l.id <> ?" : ""} ORDER BY l.created_at DESC, l.id LIMIT 1`,
    expertId, ...(except ? [except] : []),
  );
}

/**
 * Why a draft can't be published for want of room, in the artist's words, or null: drafts are free (the user,
 * 2026-12-19), so publishing is when a look takes a free look or a look spot, 2 for one taught both ways. Null for a
 * look that isn't a draft (it counts already).
 */
export async function noRoomToPublish(lookId: string): Promise<string | null> {
  const l = await one<Parameters<typeof isDraft>[0] & { expert_id: string; weight: number }>(
    `SELECT l.expert_id, ${LOOK_WEIGHT_SQL()} AS weight, l.status, l.hidden_at, l.held_at, l.unpaid_at, l.removed_at, l.deleted_at, l.left_at
       FROM looks l WHERE l.id = ?`,
    lookId,
  );
  if (!l || !isDraft(l)) return null;
  const s = await spotsOf(l.expert_id);
  const need = Number(l.weight);
  if (s.room >= need) return null;
  if (s.owed) return "Pay what you owe for your look spots on your Looks page, then publish it.";
  // Their room is an App Store subscription: more is added in the app.
  if (s.app) {
    return need === 2 && s.room
      ? "Taught both ways, it counts as 2 looks, and you have room for 1. Choose more room on the Looks tab in the Blurbule app to publish it, or teach it one way."
      : "Choose more room on the Looks tab in the Blurbule app to publish it: you’re using all your free looks and your room for more looks.";
  }
  if (need === 2) {
    return `Taught both ways, it counts as 2 looks${s.room ? ", and you have room for 1" : ""}. Buy ${s.room ? "a look spot" : "2 look spots"} on your Looks page to publish it, or teach it one way.`;
  }
  return `Buy a look spot on your Looks page to publish it: you’re using all ${s.paid ? "your free looks and look spots" : `${FREE_LOOKS} free looks`}.`;
}

/** One purchase, renewal or free start of look spots (db/15_look_spots.sql). */
export type SpotRow = {
  id: string; expert_id: string; kind: "buy" | "renew" | "grace"; spots: number; cycle_start: string; cycle_end: string; cents: number;
  tax_cents: number; tax_province: string | null; status: "pending" | "paid" | "failed" | "owed" | "lapsed" | "free";
  payment_id: string | null; charge_key: string | null; created_at: string; paid_at: string | null;
};

/** Where an artist stands, for their Looks page. */
export type Spots = {
  /** What their looks that count come to: one taught both as a tutorial and live counts as 2. */
  looks: number;
  /** How many of them are taught both ways. */
  twoWays: number;
  /** Extra looks paid for in the running month (or free, or owed). */
  paid: number;
  /** When the running month ends; null when none is running. */
  until: string | null;
  /** Looks they can still add without buying a spot. None while a renewal is owed. */
  room: number;
  /** Their looks above the free ones, less those they chose not to renew: what the next renewal charges for (at most the
   * spots bought here, for an artist who has had room in the app). */
  extra: number;
  /** A renewal their card couldn't pay: its looks are hidden until it's paid. */
  owed: SpotRow | null;
  /** The looks hidden for it. */
  hidden: { id: string; title: string }[];
  /** Looks they chose not to renew (chooseRenewals), deleted when the running month ends: they count until then. */
  ending: Unrenewed[];
  /** Room for more looks their App Store subscription gives now (lib/app-spot-room.ts): 0 without one. */
  app: number;
};

/** A look its artist chose not to renew, and what it counts as (LOOK_WEIGHT_SQL). */
type Unrenewed = { id: string; title: string; weight: number };

/**
 * The looks an artist chose not to renew (chooseRenewals), oldest first: all of them, or those whose month ends by
 * `by`. Only looks that still count (COUNTS_SQL).
 */
async function unrenewed(expertId: string, by?: string): Promise<Unrenewed[]> {
  const rows = await all<Unrenewed>(
    `SELECT l.id, l.title, ${LOOK_WEIGHT_SQL()} AS weight FROM looks l
      WHERE l.expert_id = ? AND l.renew_off_until IS NOT NULL${by ? " AND l.renew_off_until <= ?" : ""} AND ${COUNTS_SQL()}
      ORDER BY l.created_at, l.id`,
    expertId, ...(by ? [by] : []),
  );
  return rows.map((l) => ({ ...l, weight: Number(l.weight) }));
}

/** What looks count as together. */
const weightOf = (looks: { weight: number }[]) => looks.reduce((n, l) => n + l.weight, 0);

/** The month of look spots running for an artist now, if any: when it ends, and the date their months began on. */
async function running(expertId: string, now = Date.now()) {
  const ep = await one<{ spots_until: string | null; spots_day: number | null }>("SELECT spots_until, spots_day FROM expert_profiles WHERE user_id = ?", expertId);
  const until = ep?.spots_until && Date.parse(ep.spots_until) > now ? ep.spots_until : null;
  return { until, day: until ? (ep!.spots_day ?? null) : null };
}

/** When the month of look spots running for an artist now ends, if one is. */
async function runningUntil(expertId: string, now = Date.now()) {
  return (await running(expertId, now)).until;
}

/** The artist's time zone if luxon knows it, or UTC. */
const zoneOk = (tz: string) => (DateTime.now().setZone(tz).isValid ? tz : "UTC");

/** The date of the month `iso` falls on in time zone `tz`: 14 for February 14. */
const dateOf = (iso: string, tz: string) => DateTime.fromISO(iso, { zone: zoneOk(tz) }).day;

/**
 * When a month of look spots that starts at `start` ends (the user, 2026-12-18: "the renewal should be every calendar
 * month not 28days (e.g Feb 14 to Mar 14)"): on the same date the next month, at the same time of day, in the artist's
 * time zone `tz`. A month without that date ends on its last day, and the next one goes back to `day`, the date their
 * months began on, as card subscriptions do: Jan 31, Feb 28, Mar 31. Without `day`, the start's own date.
 */
export function monthEnd(start: string, tz: string, day?: number | null) {
  const s = DateTime.fromISO(start, { zone: zoneOk(tz) });
  const next = s.plus({ months: 1 });
  return new Date(next.set({ day: Math.min(day || s.day, next.daysInMonth ?? 28) }).toMillis()).toISOString();
}

/** When the month of look spots that ends at `end` began: monthEnd the other way. */
function monthStart(end: string, tz: string, day?: number | null) {
  const e = DateTime.fromISO(end, { zone: zoneOk(tz) });
  const before = e.minus({ months: 1 });
  return new Date(before.set({ day: Math.min(day || e.day, before.daysInMonth ?? 28) }).toMillis()).toISOString();
}

export async function spotsOf(expertId: string, now = Date.now()): Promise<Spots> {
  const until = await runningUntil(expertId, now);
  const paid = until
    ? Number((await one<{ n: number }>("SELECT COALESCE(SUM(spots), 0) AS n FROM look_spots WHERE expert_id = ? AND cycle_end = ? AND status IN ('paid','owed','free')", expertId, until))!.n)
    : 0;
  const { n: looks, twoWays } = await lookTally(expertId);
  const owed = (await one<SpotRow>("SELECT * FROM look_spots WHERE expert_id = ? AND status = 'owed' ORDER BY created_at DESC LIMIT 1", expertId)) ?? null;
  const hidden = await all<{ id: string; title: string }>("SELECT id, title FROM looks WHERE expert_id = ? AND unpaid_at IS NOT NULL ORDER BY created_at, id", expertId);
  // Looks they chose not to renew still count, and take room, until they go; the next renewal doesn't charge for them.
  const ending = await unrenewed(expertId);
  // Room paid for in the app counts like spots bought here; renewals here charge only for looks above it.
  const app = await appRoomOf(expertId, now);
  // Having had room in the app, only the look spots bought here renew here (the user, 2026-12-30; renewDue).
  const above = Math.max(0, looks - weightOf(ending) - FREE_LOOKS - app);
  const extra = (await hadAppRoom(expertId)) ? Math.min(above, paid) : above;
  return {
    looks, twoWays, paid, until, room: owed ? 0 : Math.max(0, FREE_LOOKS + app + paid - looks), extra,
    owed, hidden, ending, app,
  };
}

/**
 * What `n` spots cost before GST/HST, bought at `now` by an artist in time zone `tz` whose months began on date `day`:
 * their share of what's left of the running month (`until`), or a new month when none is running (monthEnd). From when
 * to when they last, and for how many days.
 */
export function spotPrice(n: number, until: string | null, now = Date.now(), tz = "UTC", day: number | null = null) {
  const start = new Date(now).toISOString();
  if (!until || Date.parse(until) <= now) {
    const end = monthEnd(start, tz);
    return { cents: spotsMonthCents(n), singleCents: n * SPOT_CENTS, start, end, days: Math.round((Date.parse(end) - now) / DAY_MS), prorated: false };
  }
  const left = Date.parse(until) - now;
  const month = Date.parse(until) - Date.parse(monthStart(until, tz, day));
  const share = (full: number) => Math.min(full, Math.max(1, Math.ceil((full * left) / month)));
  // singleCents: the same spots one at a time, shared out the same way, to show what a bundle saves.
  return { cents: share(spotsMonthCents(n)), singleCents: share(n * SPOT_CENTS), start, end: until, days: Math.ceil(left / DAY_MS), prorated: true };
}

export type SpotQuote = ReturnType<typeof spotPrice> & {
  n: number;
  /** Rounded up so the card charge comes to 50¢, the least a card can be charged (atLeastMin). */
  raised: boolean;
  tax: { cents: number; province: string; rate: number } | null;
  cardFee: number;
  total: number;
};

/** What buying 1 to SPOTS_MAX_BUY spots would cost an artist now, as checkout itemises it: the spots, the card fee, GST/HST on both. */
export async function spotQuotes(expertId: string, now = Date.now()): Promise<SpotQuote[]> {
  const { until, day } = await running(expertId, now);
  const tz = await zoneOf(expertId);
  const seller = await sellerTax(expertId);
  return Array.from({ length: SPOTS_MAX_BUY }, (_, i) => {
    const p = spotPrice(i + 1, until, now, tz, day);
    const c = atLeastMin(p.cents, seller);
    return { ...p, cents: c.cents, n: i + 1, tax: c.tax, cardFee: c.cardFee, total: c.total, raised: c.cents > p.cents };
  });
}

/**
 * A price for look spots raised, a cent at a time, until with the card fee and its GST/HST it comes to the least a card can
 * be charged (MIN_CARD_CHARGE_CENTS, 50¢): only the last few days' share of a spot is ever that small (the user, 2026-12-18:
 * "make it 50c"). GST/HST is worked out on the raised price, as it's what the spots cost, and on the card fee.
 */
function atLeastMin(cents: number, seller: Awaited<ReturnType<typeof sellerTax>>) {
  let c = artistCardCharge(seller, cents);
  while (c.total < MIN_CARD_CHARGE_CENTS) c = artistCardCharge(seller, ++cents);
  return { cents, ...c };
}

/** The artist's last 10 look spot payments for their Looks page, with a payment still being made in the last 10 minutes. */
export async function spotHistory(expertId: string, now = Date.now()) {
  return all<SpotRow & { total_cents: number | null }>(
    `SELECT s.*, p.total_cents FROM look_spots s LEFT JOIN payments p ON p.id = s.payment_id
      WHERE s.expert_id = ? AND (s.status IN ('paid','free','owed','lapsed') OR (s.status = 'pending' AND s.created_at > ?))
      ORDER BY s.created_at DESC, s.id DESC LIMIT 10`,
    expertId, new Date(now - 10 * 60_000).toISOString(),
  );
}

/** What a renewal for `extra` looks costs an artist whose tax details are `seller`: the spots, GST/HST on them and the card fee, and the total. */
function renewalPrice(seller: Awaited<ReturnType<typeof sellerTax>>, extra: number) {
  const cents = spotsMonthCents(extra);
  if (!extra) return { cents, tax: null, cardFee: 0, total: 0 };
  const c = artistCardCharge(seller, cents);
  return { cents, tax: c.tax, cardFee: c.cardFee, total: c.total };
}

/** What a renewal for `extra` looks would cost an artist: the spots, GST/HST, and the total with the card fee. */
export async function renewalQuote(expertId: string, extra: number) {
  return renewalPrice(await sellerTax(expertId), extra);
}

/** What renewing 0 to `max` looks above the free ones would cost an artist, as they choose which looks renew. */
export async function renewalQuotes(expertId: string, max: number) {
  const seller = await sellerTax(expertId);
  return Array.from({ length: Math.max(0, max) + 1 }, (_, extra) => renewalPrice(seller, extra));
}

/** "January 12", in the artist's own time zone. */
const dayIn = (iso: string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "long", day: "numeric" }).format(new Date(iso));
const zoneOf = async (userId: string) => (await one<{ timezone: string }>("SELECT timezone FROM users WHERE id = ?", userId))?.timezone || "UTC";

/**
 * Buys `n` spots on the artist's saved card: for what's left of their running month, or for a new one. Nothing is owed
 * if the card is declined: the spots just aren't added. Spots aren't refunded, used or not.
 */
export async function buySpots(expertId: string, n: number): Promise<{ ok: string } | { error: string }> {
  if (!Number.isInteger(n) || n < 1 || n > SPOTS_MAX_BUY) return { error: `Choose between 1 and ${SPOTS_MAX_BUY} look spots.` };
  if (await one("SELECT 1 FROM users WHERE id = ? AND suspended_at IS NOT NULL", expertId)) {
    return { error: "Your account is suspended, so you can’t buy look spots for now. Reply to our email if you’d like to tell us your side." };
  }
  // Room paid for in the app: changed there, so it's never paid for twice.
  if (await appPlanOf(expertId)) {
    return { error: "Your room for more looks is an App Store subscription: change it on the Looks tab in the Blurbule app, so you never pay twice." };
  }
  // A month that has just ended is settled first, so a new purchase never crosses a renewal.
  await renewDue(expertId);
  if (!(await usableCard(expertId))) {
    return { error: (await artistCard(expertId)) ? "Your card on file has expired. Save a new one on the Payouts page first." : "Save a card on the Payouts page first: look spots are charged to it." };
  }
  // A card saved in the iPhone app is charged for look spots once they agree to the website's card agreement, ticked in
  // the form (actions/studio.ts; the user approved the card agreement proposal, 2026-12-29).
  if (!(await cardCoversSpots(expertId))) return { error: tickToUseCardFor("look spots") };
  const claim = await tx<{ error: string } | { id: string; q: SpotQuote; newCycle: boolean }>(async () => {
    // One purchase at a time for each artist.
    await one("SELECT 1 FROM expert_profiles WHERE user_id = ? FOR UPDATE", expertId);
    if (await one("SELECT 1 FROM look_spots WHERE expert_id = ? AND status = 'owed'", expertId)) {
      return { error: "Pay what you owe for your look spots first: your hidden looks come back as soon as it’s paid." };
    }
    // Also one whose card payment's outcome isn't known yet, however old: the scheduled jobs find out first
    // (payments.settleCardCharges), so it's never paid for twice.
    if (
      await one(
        `SELECT 1 FROM look_spots s WHERE s.expert_id = ? AND s.status = 'pending'
            AND (s.created_at > ? OR EXISTS (SELECT 1 FROM payments p WHERE p.kind = 'spots' AND p.ref_id = s.id AND p.status = 'pending'))`,
        expertId, new Date(Date.now() - PENDING_MS).toISOString(),
      )
    ) {
      return { error: "A payment for look spots is going through. Try again in a minute." };
    }
    const until = await runningUntil(expertId);
    const q = (await spotQuotes(expertId))[n - 1];
    const id = newId();
    await run(
      `INSERT INTO look_spots (id, expert_id, kind, spots, cycle_start, cycle_end, cents, tax_cents, tax_province, status)
       VALUES (?, ?, 'buy', ?, ?, ?, ?, ?, ?, 'pending')`,
      id, expertId, n, q.start, q.end, q.cents, q.tax?.cents ?? 0, q.tax?.province ?? null,
    );
    return { id, q, newCycle: !until };
  });
  if ("error" in claim) return { error: claim.error };
  const r = await chargeSpotsCard(expertId, { refId: claim.id, cents: claim.q.cents, tax: claim.q.tax, total: claim.q.total, description: `Blurbule look spots (${n})` });
  // Stripe's answer was lost: the purchase waits until the scheduled jobs find out whether the card was charged
  // (payments.settleCardCharges), and the artist hears either way (spotsChargeSettled).
  if (r.kind === "unknown") {
    await run("UPDATE look_spots SET payment_id = ? WHERE id = ? AND status = 'pending'", r.paymentId, claim.id);
    return { error: "We didn’t hear back from your card’s bank in time, so we can’t tell yet whether it went through. We’ll check within a few minutes and let you know. You won’t be charged twice." };
  }
  if (r.kind !== "paid") {
    await run("UPDATE look_spots SET status = 'failed', payment_id = ? WHERE id = ?", r.kind === "declined" ? r.paymentId : null, claim.id);
    return {
      error:
        r.kind === "declined"
          ? `Your card was declined: ${r.why.replace(/\.$/, "")}. Nothing was charged. You can save a new card on the Payouts page.`
          : r.kind === "no-agreement"
            ? tickToUseCardFor("look spots")
            : "Save a card on the Payouts page first: look spots are charged to it.",
    };
  }
  const tz = await zoneOf(expertId);
  await tx(async () => {
    await run("UPDATE look_spots SET status = 'paid', paid_at = ?, payment_id = ? WHERE id = ?", nowIso(), r.paymentId, claim.id);
    // The first spot starts their month, and the date it began on is the one their months renew on.
    if (claim.newCycle) {
      await run(
        "UPDATE expert_profiles SET spots_until = ?, spots_day = ? WHERE user_id = ? AND (spots_until IS NULL OR spots_until <= ?)",
        claim.q.end, dateOf(claim.q.start, tz), expertId, nowIso(),
      );
    }
  });
  await mailSpotsReceipt(r.paymentId).catch((err) => console.error(`[look spots] Couldn't send the receipt for payment ${r.paymentId}.`, err));
  // Looks that went back to drafts when room paid for in the app ended come back on sale, as many as now fit.
  await fitLooksToRoom(expertId).catch((err) => console.error(`[look spots] Couldn't bring artist ${expertId}'s looks back on sale.`, err));
  return { ok: `Paid ${formatUsd(r.total)}. You can add ${n === 1 ? "1 more look" : `${n} more looks`} until ${dayIn(claim.q.end, tz)}.` };
}

/**
 * The look spots an artist bought here for the month that ends at `end` (bought, renewed, or free to start with, and
 * still standing: paid, free or owed), the most the next renewal charges an artist who has had room in the app for.
 */
async function boughtFor(expertId: string, end: string) {
  return Number(
    (await one<{ n: number }>("SELECT COALESCE(SUM(spots), 0) AS n FROM look_spots WHERE expert_id = ? AND cycle_end = ? AND status IN ('paid','owed','free')", expertId, end))!.n,
  );
}

/**
 * Settles an artist's month once it has ended: a renewal still owed for it lapses (its hidden looks are deleted, and it
 * stays owed), the looks they chose not to renew are deleted (endUnrenewed), then the next month is charged for every
 * look above the free ones they have left. With none, nothing runs until they buy a spot again. Also starts the month
 * of an artist with looks above the free ones and none running: free the first time (they had them before look spots
 * began), charged otherwise (looks they got back). For an artist who has had room in the app, only the spots bought here
 * renew, and none start here: looks above those go back to drafts (the user, 2026-12-30). Safe to call at any moment:
 * each ending is settled once.
 */
export async function renewDue(expertId: string, now = Date.now()): Promise<void> {
  const ep = await one<{ spots_until: string | null; spots_day: number | null }>("SELECT spots_until, spots_day FROM expert_profiles WHERE user_id = ?", expertId);
  if (!ep) return;
  const ended = ep.spots_until;
  if (ended && Date.parse(ended) > now) return;
  if (ended) {
    const owed = await one<SpotRow>("SELECT * FROM look_spots WHERE expert_id = ? AND status = 'owed' AND cycle_end <= ?", expertId, ended);
    if (owed) {
      // Paid off since the last check (the jobs check every few minutes): its looks come back instead.
      if (await chargeStillOwed(expertId, feeKeys(owed.charge_key!))) await lapse(owed);
      else await owedPaid(owed);
    }
  }
  const tz = await zoneOf(expertId);
  // Claimed: whoever settles this ending first, under a lock on the artist's row, so the looks they chose not to renew
  // are read as they stand when it ends (chooseRenewals changes them under the same lock).
  const claim = await tx(async () => {
    const cur = await one<{ spots_until: string | null; spots_day: number | null }>(
      "SELECT spots_until, spots_day FROM expert_profiles WHERE user_id = ? FOR UPDATE",
      expertId,
    );
    if (!cur || cur.spots_until !== ended) return null;
    // The looks they chose not to renew go now (below), so the renewal doesn't count them.
    const ending = await unrenewed(expertId, ended ?? new Date(now).toISOString());
    // Looks the room paid for in the app covers aren't charged here.
    const above = Math.max(0, (await lookCount(expertId)) - weightOf(ending) - FREE_LOOKS - (await appRoomOf(expertId, now)));
    // An artist who has had room in the app is charged here only for the look spots they bought here (the month that
    // ended's): looks above those were the app's, and follow its rules when its room ends (fitLooksToRoom, below), even
    // when Apple's notice is late. Never a month started here for them, a free one included.
    const appRules = await hadAppRoom(expertId);
    const extra = appRules ? Math.min(above, ended ? await boughtFor(expertId, ended) : 0) : above;
    const fit = above > extra;
    if (!ended && !extra) return fit ? { fitOnly: true as const } : null;
    // The next month follows on from the last one, on the date their months began on, unless the last ended longer ago
    // than a month: then a new one starts now, on today's date.
    const follows = !!ended && Date.parse(monthEnd(ended, tz, cur.spots_day)) > now;
    const start = follows ? ended! : new Date(now).toISOString();
    const day = follows ? (cur.spots_day ?? dateOf(ended!, tz)) : dateOf(start, tz);
    const end = monthEnd(start, tz, day);
    const first = !ended && !(await one("SELECT 1 FROM look_spots WHERE expert_id = ?", expertId));
    await run("UPDATE expert_profiles SET spots_until = ?, spots_day = ? WHERE user_id = ?", extra ? end : null, extra ? day : null, expertId);
    return { ending, extra, start, end, first, fit };
  });
  if (!claim) return;
  // The app's looks with no room left: back to drafts (or deleted, those chosen not to keep), never charged here.
  if ("fitOnly" in claim) {
    await fitLooksToRoom(expertId, now);
    return;
  }
  if (claim.ending.length) await endUnrenewed(expertId, claim.ending);
  const { extra, start, end, first, fit } = claim;
  // Before the renewal is charged, so a renewal the card can't pay hides only the looks it was for.
  if (fit) await fitLooksToRoom(expertId, now, extra ? { room: FREE_LOOKS + (await appRoomOf(expertId, now)) + extra } : undefined);
  if (!extra) return;
  const id = newId();
  if (first) {
    await run(
      "INSERT INTO look_spots (id, expert_id, kind, spots, cycle_start, cycle_end, status, paid_at) VALUES (?, ?, 'grace', ?, ?, ?, 'free', ?)",
      id, expertId, extra, start, end, nowIso(),
    );
    const q = await renewalQuote(expertId, extra);
    await notifyPayout(expertId, {
      title: `Your ${looksWords(extra)} above ${FREE_LOOKS} are free until ${dayIn(end, tz)}`,
      body:
        `Your first ${FREE_LOOKS} published looks are free, and one you teach both as a tutorial and live counts as 2. Drafts are free. ` +
        `Each look above that now takes a look spot: from ${formatUsd(SPOT_CENTS)} a month, or less each in bundles (${SPOT_BUNDLE_WORDS}), ` +
        `charged to your card on file with the card processing fee and any applicable taxes. Yours are free until ${dayIn(end, tz)}. ` +
        `Then we’ll charge ${formatUsd(q.total)} for the looks above ${FREE_LOOKS} you keep. To pay less, choose which looks renew with Cancel renewal on your Looks page: ` +
        "the ones you don’t renew are deleted then, and learners who bought or booked one keep it.",
      path: "/studio/looks#spots",
    }).catch((err) => console.error(`[look spots] Couldn't tell artist ${expertId} about their free look spots.`, err));
    return;
  }
  const q = await renewalQuote(expertId, extra);
  await run(
    `INSERT INTO look_spots (id, expert_id, kind, spots, cycle_start, cycle_end, cents, tax_cents, tax_province, status)
     VALUES (?, ?, 'renew', ?, ?, ?, ?, ?, ?, 'pending')`,
    id, expertId, extra, start, end, q.cents, q.tax?.cents ?? 0, q.tax?.province ?? null,
  );
  await chargeRenewal((await one<SpotRow>("SELECT * FROM look_spots WHERE id = ?", id))!);
}

/**
 * Charges a renewal still waiting to be paid (a 'renew' row, pending) to the artist's saved card: paid, with its receipt,
 * or owed with their newest extra looks hidden (renewalUnpaid). When Stripe's answer is lost it stays pending, and the
 * scheduled jobs finish it once they know (payments.settleCardCharges, then spotsChargeSettled). Also used to charge
 * one again whose payment was never made.
 */
async function chargeRenewal(row: SpotRow) {
  const q = await renewalQuote(row.expert_id, row.spots);
  await run("UPDATE look_spots SET cents = ?, tax_cents = ?, tax_province = ? WHERE id = ? AND status = 'pending'", q.cents, q.tax?.cents ?? 0, q.tax?.province ?? null, row.id);
  const r = await chargeSpotsCard(row.expert_id, { refId: row.id, cents: q.cents, tax: q.tax, total: q.total, description: `Blurbule look spots renewed (${row.spots})` });
  if (r.kind === "unknown") {
    await run("UPDATE look_spots SET payment_id = ? WHERE id = ? AND status = 'pending'", r.paymentId, row.id);
    return;
  }
  if (r.kind === "paid") {
    await run("UPDATE look_spots SET status = 'paid', paid_at = ?, payment_id = ? WHERE id = ? AND status = 'pending'", nowIso(), r.paymentId, row.id);
    await mailSpotsReceipt(r.paymentId).catch((err) => console.error(`[look spots] Couldn't send the receipt for payment ${r.paymentId}.`, err));
    return;
  }
  await renewalUnpaid(
    { ...row, cents: q.cents, tax_cents: q.tax?.cents ?? 0 },
    r.kind === "declined" ? { paymentId: r.paymentId, total: r.total, why: r.why } : null,
    r.kind === "no-agreement" ? r.last4 : null,
  );
}

/**
 * A renewal the card couldn't pay (`declined`: its payment, total and why; null when there's no card to charge). Owed,
 * on their balance like their other charges (with GST/HST for an artist who lives in Canada), and their newest looks
 * beyond the free ones hidden until it's paid. The card isn't tried again now: it was just declined. `appCard`: the last
 * 4 digits of a card saved in the iPhone app, not charged for look spots until they agree to the website's card
 * agreement (the user approved the card agreement proposal, 2026-12-29), which paying on their Looks page asks for.
 */
async function renewalUnpaid(row: SpotRow, declined: { paymentId: string; total: number; why: string } | null, appCard: string | null = null) {
  const { expert_id: expertId, id, spots: extra } = row;
  const tz = await zoneOf(expertId);
  const key = `spots:${id}`;
  await chargeArtistFee(
    expertId,
    { key, cents: row.cents, memo: `Look spots: ${looksWords(extra)} above your ${FREE_LOOKS} free ones, ${dayIn(row.cycle_start, tz)} to ${dayIn(row.cycle_end, tz)}`, fee: "spots" },
    { collect: false },
  );
  // Once: whoever marks it owed first hides the looks and tells the artist.
  const marked = Number((await run("UPDATE look_spots SET status = 'owed', charge_key = ?, payment_id = ? WHERE id = ? AND status = 'pending'", key, declined?.paymentId ?? null, id)).changes);
  if (!marked) return;
  const hidden = await hideExtras(expertId);
  const owedCents = row.cents + row.tax_cents;
  await notifyPayout(expertId, {
    title: declined ? `We couldn’t charge your card ${formatUsd(declined.total)} for your look spots` : appCard ? "Your look spots weren’t paid" : "We couldn’t charge you for your look spots",
    body:
      `${declined ? `${declined.why.replace(/\.?$/, ".")} ` : appCard ? `Your card ending ${appCard} was saved in the Blurbule app, where it’s only for what you owe, so it wasn’t charged for your look spots. ` : "You have no card saved that we can charge. "}` +
      `What you owe for your ${looksWords(extra)} above ${FREE_LOOKS} (${formatUsd(owedCents)}) is on your balance, and comes off your future earnings. ` +
      `Until it’s paid, ${hidden.length === 1 ? "this look is" : "these looks are"} hidden: ${hidden.map((l) => `“${l.title}”`).join(", ")}. ` +
      `${appCard ? "Agree to use your card for look spots and pay it on your Looks page." : "Pay it from your Looks page, or save a new card on the Payouts page."} If it isn’t paid by ${dayIn(row.cycle_end, tz)}, ${hidden.length === 1 ? "it’s" : "they’re"} deleted. Learners who bought or booked ${hidden.length === 1 ? "it keep it" : "one keep it"}.`,
    path: "/studio/looks#spots",
  }).catch((err) => console.error(`[look spots] Couldn't tell artist ${expertId} their renewal is owed.`, err));
}

/**
 * A look spots row left pending: its card payment's outcome is known now (payments.settleCardCharges, which passes why a
 * card was declined), or its request stopped before it finished (settleStaleSpots). Settled from its latest payment, as
 * if the card had answered at once, and the artist hears what happened: paid, the purchase or renewal goes through with
 * its receipt; declined, a purchase isn't made and a renewal is owed; never charged (no payment, or one Stripe never
 * made), a purchase isn't made and a renewal is charged again. Its payment still pending: left for the jobs to find out.
 */
async function settlePendingSpots(row: SpotRow, why?: string) {
  if (row.status !== "pending") return;
  const p = await one<{ id: string; status: string; provider_ref: string | null; total_cents: number }>(
    "SELECT id, status, provider_ref, total_cents FROM payments WHERE kind = 'spots' AND ref_id = ? ORDER BY created_at DESC LIMIT 1",
    row.id,
  );
  if (p?.status === "pending") return;
  const tz = await zoneOf(row.expert_id);
  if (p?.status === "paid") {
    const done = await tx(async () => {
      if (!Number((await run("UPDATE look_spots SET status = 'paid', paid_at = ?, payment_id = ? WHERE id = ? AND status = 'pending'", nowIso(), p.id, row.id)).changes)) return false;
      // A purchase that starts their month, as buySpots does: only while none is running.
      if (row.kind === "buy" && Date.parse(row.cycle_end) > Date.now()) {
        await run(
          "UPDATE expert_profiles SET spots_until = ?, spots_day = ? WHERE user_id = ? AND (spots_until IS NULL OR spots_until <= ?)",
          row.cycle_end, dateOf(row.cycle_start, tz), row.expert_id, nowIso(),
        );
      }
      return true;
    });
    if (!done) return;
    await mailSpotsReceipt(p.id).catch((err) => console.error(`[look spots] Couldn't send the receipt for payment ${p.id}.`, err));
    if (row.kind === "buy") {
      await notifyPayout(row.expert_id, {
        title: "Your look spots are paid for",
        body: `Your card was charged ${formatUsd(p.total_cents)} for ${row.spots === 1 ? "1 look spot" : `${row.spots} look spots`}. You can add ${row.spots === 1 ? "1 more look" : `${row.spots} more looks`} until ${dayIn(row.cycle_end, tz)}.`,
        path: "/studio/looks#spots",
      }).catch((err) => console.error(`[look spots] Couldn't tell artist ${row.expert_id} their look spots are paid for.`, err));
    }
    return;
  }
  const declined = p?.provider_ref === "card-on-file-declined";
  if (row.kind === "buy") {
    if (!Number((await run("UPDATE look_spots SET status = 'failed', payment_id = ? WHERE id = ? AND status = 'pending'", p?.id ?? null, row.id)).changes)) return;
    await notifyPayout(row.expert_id, {
      title: "Your look spots weren’t bought",
      body: declined
        ? `${(why || "Your card was declined.").replace(/\.?$/, ".")} Nothing was charged. You can save a new card on the Payouts page, then buy them again from your Looks page.`
        : "The payment didn’t go through, so nothing was charged. You can buy them again from your Looks page.",
      path: "/studio/looks#spots",
    }).catch((err) => console.error(`[look spots] Couldn't tell artist ${row.expert_id} their look spots weren't bought.`, err));
    return;
  }
  if (row.kind !== "renew") return;
  if (declined && p) await renewalUnpaid(row, { paymentId: p.id, total: p.total_cents, why: why || "Your card was declined." });
  else await chargeRenewal(row);
}

/** A look spots payment whose outcome the scheduled jobs found out (payments.settleCardCharges): its row is settled from it. */
export async function spotsChargeSettled(paymentId: string, why?: string) {
  const row = await one<SpotRow>("SELECT s.* FROM look_spots s JOIN payments p ON p.ref_id = s.id AND p.kind = 'spots' WHERE p.id = ?", paymentId);
  if (row) await settlePendingSpots(row, why);
}

/** Look spots rows left pending longer than PENDING_MS whose payment isn't: settled from it (settlePendingSpots). */
export async function settleStaleSpots() {
  for (const row of await all<SpotRow>(
    `SELECT s.* FROM look_spots s WHERE s.status = 'pending' AND s.created_at < ?
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.kind = 'spots' AND p.ref_id = s.id AND p.status = 'pending')
      ORDER BY s.created_at LIMIT 20`,
    new Date(Date.now() - PENDING_MS).toISOString(),
  )) {
    if (timeUp()) break;
    await settlePendingSpots(row).catch((err) => console.error(`[look spots] Couldn't settle look spots ${row.id}.`, err));
  }
}

/**
 * Look spots whose card payment the artist's bank took back in a dispute our team ruled theirs (disputes.ts; the user,
 * 2026-12-19: treated "like an unpaid renewal"), owed again as the dispute's charge (`key`). For the month running:
 * owed like a renewal the card didn't pay, their newest looks above the free ones hidden until it's paid, and deleted
 * if it isn't by the month's end (spotsPaidCheck, lapse). A month already over has nothing to hide: what's owed is on
 * their balance like anything else (null). The looks hidden, and the day it has to be paid by.
 */
export async function spotsDisputed(paymentId: string, key: string): Promise<{ hidden: { id: string; title: string }[]; until: string } | null> {
  const row = await one<SpotRow>("SELECT s.* FROM look_spots s JOIN payments p ON p.ref_id = s.id AND p.kind = 'spots' WHERE p.id = ?", paymentId);
  if (!row || row.status !== "paid" || Date.parse(row.cycle_end) <= Date.now()) return null;
  if (!Number((await run("UPDATE look_spots SET status = 'owed', charge_key = ? WHERE id = ? AND status = 'paid'", key, row.id)).changes)) return null;
  return { hidden: await hideExtras(row.expert_id), until: dayIn(row.cycle_end, await zoneOf(row.expert_id)) };
}

/**
 * Hides an artist's newest looks beyond the free ones while a renewal is owed: drafts until it's paid. The oldest that
 * fit in the free ones stay, one taught both ways taking 2 of them. Those hidden.
 */
async function hideExtras(expertId: string) {
  const looks = await all<{ id: string; title: string; status: string; sell_tutorial: number; sell_live: number }>(
    `SELECT l.id, l.title, l.status, l.sell_tutorial, l.sell_live FROM looks l WHERE l.expert_id = ? AND ${COUNTS_SQL()} ORDER BY l.created_at, l.id`,
    expertId,
  );
  // Room paid for in the app covers looks too: only those beyond it and the free ones are hidden.
  const covered = FREE_LOOKS + (await appRoomOf(expertId));
  let counted = 0;
  const extra = looks.filter((l) => (counted += l.sell_tutorial && l.sell_live ? 2 : 1) > covered);
  const at = nowIso();
  for (const l of extra) {
    await run("UPDATE looks SET unpaid_at = ?, unpaid_published = ?, status = 'draft' WHERE id = ? AND unpaid_at IS NULL", at, l.status === "published" ? 1 : 0, l.id);
    // Requests waiting for an answer are declined and checkouts closed; sessions already confirmed go ahead.
    if (l.status === "published") await lookLeftSale(l.id);
  }
  return extra;
}

/**
 * Fits an artist's looks to their room for more looks, after the room paid for in the app changed (lib/app-spots.ts) or
 * spots bought here added some: the looks they chose not to keep whose day has come are deleted first (endUnrenewed);
 * then, with more looks than room, their newest published ones go back to drafts, which are free and don't count, marked
 * (unpaid_app) to come back; with room to spare, those come back on sale, oldest first, as many as fit and are still
 * ready. Nothing while a renewal here is owed: its own hiding stands. What went and what came back.
 * `opts.room`: the room to fit to instead, for a renewal here about to be charged (renewDue).
 */
export async function fitLooksToRoom(expertId: string, now = Date.now(), opts: { room?: number } = {}): Promise<{ off: string[]; back: string[] }> {
  const none = { off: [] as string[], back: [] as string[] };
  // A month of look spots here that has ended is settled first (renewed for the spots bought here, which fits the looks
  // itself), so the room it renews is counted: the app's room is settled before the site's (lib/scheduled.ts).
  if (opts.room === undefined) {
    const ep = await one<{ spots_until: string | null }>("SELECT spots_until FROM expert_profiles WHERE user_id = ?", expertId);
    if (ep?.spots_until && Date.parse(ep.spots_until) <= now) await renewDue(expertId, now);
  }
  const due = await unrenewed(expertId, new Date(now).toISOString());
  if (due.length) await endUnrenewed(expertId, due);
  const s = await spotsOf(expertId, now);
  if (s.owed) return none;
  // A renewal here whose card charge is still going through counts as its room meanwhile: its looks aren't taken off.
  const renewing = s.until
    ? Number((await one<{ n: number }>("SELECT COALESCE(SUM(spots), 0) AS n FROM look_spots WHERE expert_id = ? AND cycle_end = ? AND kind = 'renew' AND status = 'pending'", expertId, s.until))!.n)
    : 0;
  // `opts.room`: the room a renewal here is about to charge for (renewDue), before its look spots are paid.
  const room = opts.room ?? FREE_LOOKS + s.app + s.paid + renewing;
  // Under a lock on the artist's row, so two changes at once never both take looks off, or both bring them back.
  const r = await tx(async () => {
    await one("SELECT 1 FROM expert_profiles WHERE user_id = ? FOR UPDATE", expertId);
    let looks = await lookCount(expertId);
    const off: { id: string; title: string }[] = [];
    const back: { id: string; title: string }[] = [];
    if (looks > room) {
      // Newest first, published ones only: those our team hid or held stay as they are.
      for (const l of await all<{ id: string; title: string; weight: number }>(
        `SELECT l.id, l.title, ${LOOK_WEIGHT_SQL()} AS weight FROM looks l
          WHERE l.expert_id = ? AND l.status = 'published' AND ${COUNTS_SQL()} ORDER BY l.created_at DESC, l.id DESC`,
        expertId,
      )) {
        if (looks <= room) break;
        if (Number((await run("UPDATE looks SET status = 'draft', unpaid_app = 1, renew_off_until = NULL WHERE id = ? AND status = 'published'", l.id)).changes)) {
          looks -= Number(l.weight);
          off.push(l);
        }
      }
    } else {
      for (const l of await all<{ id: string; title: string; weight: number }>(
        `SELECT l.id, l.title, ${LOOK_WEIGHT_SQL()} AS weight FROM looks l
          WHERE l.expert_id = ? AND l.unpaid_app = 1 AND ${DRAFT_SQL()} ORDER BY l.created_at, l.id`,
        expertId,
      )) {
        if (looks + Number(l.weight) > room) continue;
        // On sale again only if it still has everything it needs (its artist may have changed it meanwhile).
        if ((await publishProblems(l.id)).length) continue;
        if (Number((await run("UPDATE looks SET status = 'published', unpaid_app = 0 WHERE id = ? AND status = 'draft' AND unpaid_app = 1", l.id)).changes)) {
          looks += Number(l.weight);
          back.push(l);
        }
      }
    }
    return { off, back };
  });
  // Requests waiting for an answer are declined and checkouts closed; sessions already confirmed go ahead.
  for (const l of r.off) await lookLeftSale(l.id);
  if (r.off.length) {
    const n = r.off.length;
    await notifyPayout(expertId, {
      title: n === 1 ? "One of your looks is off sale for now" : `${n} of your looks are off sale for now`,
      body:
        `Your room for more looks ended, so ${n === 1 ? "this look is" : "these looks are"} saved as ${n === 1 ? "a draft" : "drafts"}: ${r.off.map((l) => `“${l.title}”`).join(", ")}. ` +
        `${n === 1 ? "It goes" : "They go"} back on sale by ${n === 1 ? "itself" : "themselves"} when there’s room again. Learners who bought or booked one keep it.`,
      path: "/studio/looks",
    }).catch((err) => console.error(`[look spots] Couldn't tell artist ${expertId} their looks went off sale.`, err));
  }
  if (r.back.length) {
    const n = r.back.length;
    await notifyPayout(expertId, {
      title: n === 1 ? "Your look is back on sale" : `${n} of your looks are back on sale`,
      body: `There’s room again, so ${n === 1 ? "this look is" : "these looks are"} back on sale: ${r.back.map((l) => `“${l.title}”`).join(", ")}.`,
      path: "/studio/looks",
    }).catch((err) => console.error(`[look spots] Couldn't tell artist ${expertId} their looks are back on sale.`, err));
  }
  return { off: r.off.map((l) => l.title), back: r.back.map((l) => l.title) };
}

/** A renewal that was owed is paid (by card, or off their earnings): its looks come back, on sale again if they were. */
async function owedPaid(r: SpotRow) {
  const claimed = Number((await run("UPDATE look_spots SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'owed'", nowIso(), r.id)).changes) > 0;
  if (!claimed) return;
  const looks = await all<{ id: string; title: string; unpaid_published: number }>(
    "SELECT id, title, unpaid_published FROM looks WHERE expert_id = ? AND unpaid_at IS NOT NULL ORDER BY created_at, id",
    r.expert_id,
  );
  const back: string[] = [];
  for (const l of looks) {
    await run("UPDATE looks SET unpaid_at = NULL, unpaid_published = 0 WHERE id = ?", l.id);
    // On sale again only if it still has everything it needs (its artist may have changed it while it was hidden).
    if (l.unpaid_published && !(await publishProblems(l.id)).length) {
      await run(
        `UPDATE looks SET status = 'published' WHERE id = ? AND status = 'draft'
           AND removed_at IS NULL AND held_at IS NULL AND hidden_at IS NULL AND left_at IS NULL AND deleted_at IS NULL`,
        l.id,
      );
      back.push(l.title);
    }
  }
  if (!looks.length) return;
  await notifyPayout(r.expert_id, {
    title: "Your look spots are paid for",
    body:
      `Thanks. ${looks.length === 1 ? "Your hidden look is" : "Your hidden looks are"} yours again` +
      `${back.length ? `, and back on sale: ${back.map((t) => `“${t}”`).join(", ")}` : ""}.` +
      `${back.length < looks.length ? " Publish the others from your Looks page when they’re ready." : ""}`,
    path: "/studio/looks",
  }).catch((err) => console.error(`[look spots] Couldn't tell artist ${r.expert_id} their looks are back.`, err));
}

/** A renewal still owed when the next month begins: the looks hidden for it are deleted. It stays owed. */
async function lapse(r: SpotRow) {
  const claimed = Number((await run("UPDATE look_spots SET status = 'lapsed' WHERE id = ? AND status = 'owed'", r.id)).changes) > 0;
  if (!claimed) return;
  const looks = await all<{ id: string; title: string }>("SELECT id, title FROM looks WHERE expert_id = ? AND unpaid_at IS NOT NULL ORDER BY created_at, id", r.expert_id);
  for (const l of looks) await removeLook(l.id, null);
  if (!looks.length) return;
  await notifyPayout(r.expert_id, {
    title: `We deleted ${looks.length === 1 ? "your hidden look" : `your ${looks.length} hidden looks`}`,
    body:
      `What you owed for your look spots (${formatUsd(r.cents + r.tax_cents)}) wasn’t paid in time, so ${looks.length === 1 ? "the look" : "the looks"} hidden for it ` +
      `${looks.length === 1 ? "is" : "are"} deleted: ${looks.map((l) => `“${l.title}”`).join(", ")}. Learners who bought or booked ${looks.length === 1 ? "it keep it" : "one keep it"}. ` +
      "What you owe still comes off your future earnings, or is charged to your card when you save a new one on the Payouts page.",
    path: "/studio/looks",
  }).catch((err) => console.error(`[look spots] Couldn't tell artist ${r.expert_id} their hidden looks were deleted.`, err));
}

/**
 * Renewals that were owed and are paid now, by card or off the artist's earnings (oldest charges are paid first): their
 * looks come back. For one artist after they paid, or everyone (the scheduled jobs).
 */
export async function spotsPaidCheck(expertId?: string) {
  const rows = await all<SpotRow>(`SELECT * FROM look_spots WHERE status = 'owed'${expertId ? " AND expert_id = ?" : ""}`, ...(expertId ? [expertId] : []));
  for (const r of rows) {
    if (!r.charge_key || !(await chargeStillOwed(r.expert_id, feeKeys(r.charge_key)))) await owedPaid(r);
  }
}

/**
 * Deletes the looks an artist chose not to renew, once their month has ended (removeLook: learners who bought or booked
 * one keep it), and tells them. One that can't be deleted now is deleted by the scheduled jobs later (unrenewedLeft).
 */
async function endUnrenewed(expertId: string, looks: { id: string; title: string }[]) {
  const gone: string[] = [];
  for (const l of looks) {
    try {
      if (await removeLook(l.id, expertId)) gone.push(l.title);
    } catch (err) {
      console.error(`[look spots] Couldn't delete look ${l.id}, which its artist chose not to renew; trying again with the next run.`, err);
    }
  }
  if (!gone.length) return;
  await notifyPayout(expertId, {
    title: gone.length === 1 ? "We deleted the look you chose not to renew" : `We deleted the ${gone.length} looks you chose not to renew`,
    body:
      `Your month of look spots ended, so ${gone.length === 1 ? "the look you chose not to renew is" : "the looks you chose not to renew are"} deleted: ` +
      `${gone.map((t) => `“${t}”`).join(", ")}. Learners who bought or booked ${gone.length === 1 ? "it keep it" : "one keep it"}.`,
    path: "/studio/looks",
  }).catch((err) => console.error(`[look spots] Couldn't tell artist ${expertId} about the looks they chose not to renew.`, err));
}

/**
 * Looks still here though their artist chose not to renew them, PENDING_MS after their month ended (their deletion
 * failed, say): deleted now. For the scheduled jobs.
 */
async function unrenewedLeft(now: number) {
  const left = await all<{ id: string; expert_id: string; title: string }>(
    `SELECT l.id, l.expert_id, l.title FROM looks l WHERE l.renew_off_until IS NOT NULL AND l.renew_off_until <= ? AND ${COUNTS_SQL()}
      ORDER BY l.expert_id, l.created_at, l.id LIMIT 50`,
    new Date(now - PENDING_MS).toISOString(),
  );
  const byArtist = new Map<string, { id: string; title: string }[]>();
  for (const l of left) byArtist.set(l.expert_id, [...(byArtist.get(l.expert_id) ?? []), l]);
  for (const [expertId, looks] of byArtist) {
    if (timeUp()) break;
    await endUnrenewed(expertId, looks);
  }
}

/**
 * Which of an artist's looks renew with their look spots (Cancel renewal on their Looks page; the user, 2026-12-18: "the
 * cancel renewal button would mean they can choose how many looks they want to renew and the renewal payment will be
 * adjusted accordingly with the extra (unpaid) look spot deleted", and "a": the looks they don't renew are deleted). Of
 * the looks `shown` on the form, those in `keep` renew; each of the others stays until the running month ends, then is
 * deleted (renewDue). Looks made since the form opened aren't shown, so they keep renewing. Only while a month is
 * running and nothing is owed for one.
 */
export async function chooseRenewals(expertId: string, shown: string[], keep: string[]): Promise<{ ok: string } | { error: string }> {
  // A month that has just ended is settled first, so the choice is never for one that's over.
  await renewDue(expertId);
  const r = await tx<{ error: string } | { until: string }>(async () => {
    const ep = await one<{ spots_until: string | null }>("SELECT spots_until FROM expert_profiles WHERE user_id = ? FOR UPDATE", expertId);
    const until = ep?.spots_until && Date.parse(ep.spots_until) > Date.now() ? ep.spots_until : null;
    if (!until) return { error: "Your look spots aren’t renewing right now, so there’s nothing to cancel." };
    if (await one("SELECT 1 FROM look_spots WHERE expert_id = ? AND status = 'owed'", expertId)) {
      return { error: "Pay what you owe for your look spots first: then you can choose which looks renew." };
    }
    const kept = new Set(keep);
    // Each look of theirs that still counts, and isn't already going at the end of an earlier month (unrenewedLeft).
    for (const id of [...new Set(shown)].slice(0, 500)) {
      await run(
        `UPDATE looks SET renew_off_until = ? WHERE id = ? AND expert_id = ? AND ${COUNTS_SQL("looks")} AND (renew_off_until IS NULL OR renew_off_until = ?)`,
        kept.has(id) ? null : until, id, expertId, until,
      );
    }
    return { until };
  });
  if ("error" in r) return r;
  const s = await spotsOf(expertId);
  const day = dayIn(r.until, await zoneOf(expertId));
  if (!s.ending.length) return { ok: `Saved. All your looks renew on ${day}.` };
  const q = s.extra ? await renewalQuote(expertId, s.extra) : null;
  const n = s.ending.length;
  return {
    ok: `Saved. ${n === 1 ? "1 look is" : `${n} looks are`} deleted on ${day}, and ${q ? `your look spots renew for ${formatUsd(q.total)}` : "nothing renews"}.`,
  };
}

/**
 * Deletes a look (the user, 2026-12-15: "they can delete it but people that already bought it keep it (records of it
 * remains)"). One learners bought or booked goes from its artist's studio and off sale for good, and stays for those
 * learners with its records; it no longer counts towards the artist's looks. Any other is deleted with its photos, video
 * and the versions kept of it. Either way requests waiting for an answer are declined and checkouts closed
 * (lib/off-sale.ts); sessions already confirmed go ahead. "kept" or "deleted", or null when there was nothing to delete.
 */
export async function removeLook(lookId: string, actorId: string | null): Promise<"kept" | "deleted" | null> {
  const look = await getLook(lookId);
  if (!look || look.deleted_at) return null;
  // Our team's check of it, if one is open, closes (lib/look-checks.ts); one deleted with the look goes with it.
  if (await lookTaken(lookId)) {
    // Gone and its check closed together, before the slower work of taking it off sale (learners' emails), so a deleted
    // look is never left with a check waiting for our team.
    await tx(async () => {
      await run("UPDATE looks SET status = 'draft', deleted_at = ?, unpaid_at = NULL, unpaid_published = 0 WHERE id = ?", nowIso(), lookId);
      await closeChecks({ lookId });
    });
    await lookLeftSale(lookId, { actorId });
    return "kept";
  }
  // Checkouts under way for it can't be finished once it's gone, and the versions kept for them go with it.
  await lookLeftSale(lookId, { actorId });
  const photos = [look.photo_before, look.photo_front, look.photo_left, look.photo_right];
  // Tries of it go with it (lib/tries.ts), and their photos.
  const tryPhotos = await triesPhotosOf([lookId]);
  await forgetSnapshots(lookId, photos);
  await run("DELETE FROM look_favorites WHERE look_id = ?", lookId);
  await run("DELETE FROM looks WHERE id = ?", lookId);
  for (const f of [...photos, look.video_file, ...tryPhotos]) await deleteFile(f);
  return "deleted";
}

/**
 * Reminders 3 days before a month ends: what the renewal will charge and the looks the artist chose not to renew, or
 * the hidden looks that will be deleted.
 */
async function remindRenewals(now: number) {
  const soon = new Date(now + SPOT_REMIND_DAYS * DAY_MS).toISOString();
  for (const a of await all<{ user_id: string; spots_until: string; timezone: string }>(
    "SELECT e.user_id, e.spots_until, u.timezone FROM expert_profiles e JOIN users u ON u.id = e.user_id WHERE e.spots_until > ? AND e.spots_until <= ?",
    new Date(now).toISOString(), soon,
  )) {
    if (timeUp()) break;
    const s = await spotsOf(a.user_id, now);
    if (!s.owed && !s.extra && !s.ending.length) continue;
    const reminder = await claimReminder({ kind: "look_spots", refId: a.user_id, userId: a.user_id, step: `3d:${a.spots_until}`, deadline: a.spots_until });
    if (!reminder) continue;
    try {
      const day = dayIn(a.spots_until, a.timezone || "UTC");
      if (s.owed) {
        await notifyPayout(a.user_id, {
          title: `Pay for your look spots by ${day}`,
          body:
            `What you owe for your look spots (${formatUsd(s.owed.cents + s.owed.tax_cents)}) still isn’t paid, so ${s.hidden.length === 1 ? "this look is" : "these looks are"} hidden: ` +
            `${s.hidden.map((l) => `“${l.title}”`).join(", ")}. If it isn’t paid by ${day}, ${s.hidden.length === 1 ? "it’s" : "they’re"} deleted. ` +
            "Pay it from your Looks page, or save a new card on the Payouts page.",
          path: "/studio/looks#spots",
          reminder,
        });
      } else {
        // The looks they chose not to renew (chooseRenewals), deleted on the day.
        const n = s.ending.length;
        const going = n
          ? `On ${day}, ${n === 1 ? "the look you chose not to renew is" : `the ${n} looks you chose not to renew are`} deleted: ${s.ending.map((l) => `“${l.title}”`).join(", ")}. ` +
            `Learners who bought or booked ${n === 1 ? "it keep it" : "one keep it"}, and you can still tick ${n === 1 ? "it" : "them"} again under Cancel renewal on your Looks page before then.`
          : "";
        if (!s.extra) {
          await notifyPayout(a.user_id, {
            title: `Your look spots end on ${day}`,
            body: `Nothing will be charged on ${day}: the looks you keep are all free. ${going}`,
            path: "/studio/looks#spots",
            reminder,
          });
        } else {
          const q = await renewalQuote(a.user_id, s.extra);
          const usable = await usableCard(a.user_id);
          // A card saved in the iPhone app isn't charged for look spots until they agree to the website's card agreement
          // (the user approved the card agreement proposal, 2026-12-29), so the reminder asks for that first.
          const appCard = usable && !coversSpotsAndChecks(usable.debit_consent_version) ? usable : null;
          const card = appCard ? null : usable;
          // Without a card that works, nothing can be charged on the day, so the reminder doesn't say "we'll charge".
          const expired = !usable && !!(await artistCard(a.user_id));
          await notifyPayout(a.user_id, {
            title: `Your look spots renew on ${day}`,
            body:
              (card
                ? `On ${day} we’ll charge your card ending ${card.card_last4} ${formatUsd(q.total)} for your ${looksWords(s.extra)} above ${FREE_LOOKS}: `
                : `On ${day} your look spots renew: ${formatUsd(q.total)} for your ${looksWords(s.extra)} above ${FREE_LOOKS}, `) +
              `for a month, at bundle prices where they cost less, with the card processing fee and any applicable taxes. ` +
              "Every look counts but a draft, and one you teach both as a tutorial and live counts as 2. " +
              "To pay less, choose which looks renew with Cancel renewal on your Looks page before then. Look spots aren’t refunded once they renew." +
              (going ? ` ${going}` : "") +
              (card
                ? ""
                : appCard
                  ? ` Your card ending ${appCard.card_last4} was saved in the Blurbule app, where it’s only for what you owe: agree to use it for look spots on your Looks page first, or those looks will be hidden until it’s paid.`
                  : expired
                  ? " Your card on file has expired, so save a new one on the Payouts page first, or those looks will be hidden until it’s paid."
                  : " Save a card on the Payouts page first, or those looks will be hidden until it’s paid."),
            path: "/studio/looks#spots",
            reminder,
          });
        }
      }
    } catch (err) {
      console.error(`[look-spots] Couldn't remind artist ${a.user_id} about their look spots; trying again with the next run.`, err);
    } finally {
      // Kept once its email was sent or tried, as evidence (lib/reminders.ts). Let go when nothing was emailed (an error
      // on the way, say), so the next run sends it, and the other artists are still reminded (logic audit 2026-12-18).
      await forgetUnsent(reminder);
    }
  }
}

/**
 * The scheduled step (lib/scheduled.ts): renewals owed that are paid now, months that have ended (or extra looks with
 * none running), looks not renewed that are still here, then the reminders 3 days before.
 */
export async function settleLookSpots(now = Date.now()) {
  await spotsPaidCheck();
  const [at, since] = roomTimes(now);
  const due = await all<{ user_id: string }>(
    `SELECT e.user_id FROM expert_profiles e
      WHERE (e.spots_until IS NOT NULL AND e.spots_until <= ?)
         OR (e.spots_until IS NULL AND e.left_at IS NULL
             AND (SELECT COALESCE(SUM(${LOOK_WEIGHT_SQL()}), 0) FROM looks l WHERE l.expert_id = e.user_id AND ${COUNTS_SQL()})
               > ? + (SELECT COALESCE(MAX(${PLAN_ROOM_SQL("p", "?")}), 0) FROM app_spot_plans p WHERE p.expert_id = e.user_id AND ${PLAN_GIVES_ROOM_SQL("p", "?", "?")}))`,
    // spots_until; the free looks; PLAN_ROOM_SQL's two times; PLAN_GIVES_ROOM_SQL's three.
    at, FREE_LOOKS, at, at, at, at, since,
  );
  for (const a of due) {
    if (timeUp()) break;
    await renewDue(a.user_id, now).catch((err) => console.error(`[look spots] Couldn't renew artist ${a.user_id}'s look spots.`, err));
  }
  await unrenewedLeft(now).catch((err) => console.error("[look spots] Couldn't delete the looks left that their artists chose not to renew.", err));
  await remindRenewals(now);
}
