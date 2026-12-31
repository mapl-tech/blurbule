import "server-only";
import { randomUUID } from "node:crypto";
import type { JWSRenewalInfoDecodedPayload, JWSTransactionDecodedPayload } from "@apple/app-store-server-library";
import { all, one, run, tx, nowIso } from "./db";
import { appleNotification, appleRenewalInfo, appleTransaction } from "./apple-iap";
import { APPLE_COMMISSION, applePricePointAtLeast } from "./app-store";
import { newPaymentId, refundPayment } from "./payments";
import { COUNTS_SQL, FREE_LOOKS, LOOK_WEIGHT_SQL, SPOTS_MAX_BUY, fitLooksToRoom, looksWords, spotsMonthCents, spotsOf } from "./look-spots";
import { appPlanOf, type AppSpotPlan } from "./app-spot-room";
import { timeUp } from "./job-runs";
import { centsOfTutorialProduct } from "./app-tutorials";
import { formatUsd } from "./money";
import { mailTeamAlert } from "./mails";

// Look spots in the iPhone app, as an App Store subscription (the user, 2026-12-25: "yes" to what Claude described):
//   - "Room for N more looks", 1 to 20, each its own auto-renewable subscription in one subscription group, ranked so
//     more room is a higher level (Apple: level 1 offers the most). Its price is the site's for N spots (bundles
//     included, the third added, at the next price Apple allows: lib/look-spot-rules.ts spotsMonthCents, the same on
//     both since 2026-12-28); Apple adds any taxes, and
//     there's no card fee (the user, 2026-12-24: the website's price "differ[s] by its card fee").
//   - It renews on the day they subscribed in the app. More room starts at once, Apple crediting what's left of the
//     old (an upgrade); less room starts at the next renewal (a downgrade), after the app asks which looks to keep, as
//     the site's Cancel renewal does: the others are deleted that day. Cancelling is in their Apple subscriptions, which
//     the app opens; the app then asks which looks to keep when the month ends.
//   - A payment Apple can't take, a refund or the month ending without a renewal ends the room: the newest looks that no
//     longer fit go back to drafts and come back on sale when there's room again (look-spots.fitLooksToRoom). Room set to
//     renew waits up to a day for Apple's renewal after its month ends (the user, 2026-12-30; app-spot-room.RENEWAL_WAIT_MS),
//     and the site never charges for, or records as owed, looks the app's room paid for (look-spots.renewDue).
//   - An artist already paying for spots on the site sees their room in the app but can't buy room there until that
//     month is over, and the site doesn't sell spots while the app's room runs, so nobody pays twice.
//   - Each charge for it (the first month, each renewal, more room part-way through a month) is kept as a payment, kind
//     'room' (the user, 2026-12-30: "record each App Store renewal as a payment ... -> yes"; db/39): keepRoomPayment.
// What Apple signs (the transactions and renewal information the app sends, and Apple's server notifications) is checked
// in lib/apple-iap.ts; where each subscription stands is kept in app_spot_plans (db/36).

export const ROOM_PRODUCT_PREFIX = "com.blurbule.app.room.";

/** The App Store product for room for `n` more looks. */
export const roomProductId = (n: number) => `${ROOM_PRODUCT_PREFIX}${n}`;

/** The room an App Store product gives, or null for any other product. */
export function roomOfProduct(id: string | null | undefined): number | null {
  const m = id?.match(/^com\.blurbule\.app\.room\.(\d{1,2})$/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= SPOTS_MAX_BUY ? n : null;
}

/** Room for `n` more looks a month in the app, in US cents: the site's price for n spots, already a price Apple allows. */
export const roomAppPriceCents = (n: number) => applePricePointAtLeast(spotsMonthCents(n));

/** Its level in the subscription group: 1 for the most room (20 more looks), 20 for the least. */
export const roomLevel = (n: number) => SPOTS_MAX_BUY + 1 - n;

/** The App Store account token the app gives Apple with each purchase, made the first time it's asked for. */
export async function appAccountToken(userId: string): Promise<string> {
  const have = await one<{ app_account_token: string | null }>("SELECT app_account_token FROM users WHERE id = ?", userId);
  if (have?.app_account_token) return have.app_account_token;
  await run("UPDATE users SET app_account_token = ? WHERE id = ? AND app_account_token IS NULL", randomUUID(), userId);
  return (await one<{ app_account_token: string }>("SELECT app_account_token FROM users WHERE id = ?", userId))!.app_account_token;
}

const iso = (ms: number | undefined | null) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);

/** The country of an App Store storefront (Apple's three letters), as payments keep it: US or CA, else as Apple said. */
const COUNTRY: Record<string, string> = { USA: "US", CAN: "CA" };

/**
 * What a charge for room came to, in US cents: what Apple signed, in a US storefront; elsewhere the US price of its
 * room, its equal (as the app's tutorials are kept: app-tutorials.recordAppleTutorial). Null when the artist paid
 * nothing for it: a free offer, or room shared with them through Family Sharing (its owner paid).
 */
function roomChargeCents(t: JWSTransactionDecodedPayload, spots: number): number | null {
  if (String(t.inAppOwnershipType ?? "") === "FAMILY_SHARED") return null;
  if (typeof t.price === "number" && t.price <= 0) return null;
  if (t.currency === "USD" && typeof t.price === "number") return Math.round(t.price / 10);
  return roomAppPriceCents(spots);
}

/**
 * Keeps a charge Apple signed for room as a payment (the user, 2026-12-30), once per Apple transaction, whether or not
 * it's the newest: kind 'room', paid by the artist (user_id and expert_id both, as a check bought in the app is), in US
 * cents, with Apple's commission and nothing for an artist's share. More room part-way through a month is a charge of
 * its own; Apple gives back what was left of the old month itself without saying how much (its monthly statement has
 * it), so the old one stays as it was charged. Inside applyRoomTransaction's transaction.
 */
async function keepRoomPayment(t: JWSTransactionDecodedPayload, spots: number, expertId: string): Promise<boolean> {
  const cents = roomChargeCents(t, spots);
  if (cents === null || !t.transactionId || !t.originalTransactionId) return false;
  const appleCents = Math.round(cents * APPLE_COMMISSION);
  const { changes } = await run(
    `INSERT OR IGNORE INTO payments (id, user_id, expert_id, kind, ref_id, price_cents, user_fee_cents, expert_fee_cents, total_cents, expert_net_cents,
       platform_cents, status, provider, provider_ref, paid_at, buyer_country, transfer_ref,
       apple_transaction_id, apple_environment, apple_cents, apple_storefront, apple_currency, apple_price_milli)
     VALUES (?, ?, ?, 'room', ?, ?, 0, 0, ?, 0, ?, 'paid', 'apple', ?, ?, ?, 'none', ?, ?, ?, ?, ?, ?)`,
    await newPaymentId(), expertId, expertId, t.originalTransactionId, cents, cents, cents - appleCents, t.transactionId, iso(t.purchaseDate) ?? nowIso(),
    t.storefront ? (COUNTRY[t.storefront] ?? t.storefront) : null,
    t.transactionId, String(t.environment), appleCents, t.storefront ?? null, t.currency ?? null, typeof t.price === "number" ? t.price : null,
  );
  return Number(changes) > 0;
}

/** "January 24, 2027", in UTC: for our team's emails, which give exact dates. */
const utcDay = (at: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" }).format(new Date(at));

/**
 * Apple charged for room while look spots bought on the website for the same days were running (the user, 2026-12-30:
 * "yes" to the money proposal's fix 1, refunds "by hand"): the app asks again before Apple's sheet opens, but two phones,
 * or a purchase a family organiser approves later, can still get here. Nothing is refunded by itself: our team is
 * emailed with the artist, both purchases, the days they share and what each cost, and refunds the website's
 * overlapping days by hand if it's right to. Once per Apple charge (keepRoomPayment's payment is new).
 */
async function tellTeamRoomOverlap(expertId: string, t: JWSTransactionDecodedPayload, spots: number) {
  const bought = iso(t.purchaseDate);
  const ends = iso(t.expiresDate);
  if (!bought || !ends) return;
  const site = await all<{ id: string; spots: number; cycle_start: string; cycle_end: string; cents: number; tax_cents: number; status: string; payment_id: string | null }>(
    `SELECT id, spots, cycle_start, cycle_end, cents, tax_cents, status, payment_id FROM look_spots
      WHERE expert_id = ? AND status IN ('paid','owed') AND cycle_end > ? AND cycle_start < ? ORDER BY cycle_start, created_at`,
    expertId, bought, ends,
  );
  if (!site.length) return;
  const who = await one<{ display_name: string; email: string }>("SELECT display_name, email FROM users WHERE id = ?", expertId);
  const paid = await one<{ id: string; price_cents: number; apple_currency: string | null; apple_price_milli: number | null }>(
    "SELECT id, price_cents, apple_currency, apple_price_milli FROM payments WHERE apple_transaction_id = ? AND kind = 'room'",
    t.transactionId,
  );
  const appleAmount = paid?.apple_currency && typeof paid.apple_price_milli === "number"
    ? new Intl.NumberFormat("en-US", { style: "currency", currency: paid.apple_currency }).format(Number(paid.apple_price_milli) / 1000)
    : formatUsd(paid?.price_cents ?? 0);
  const DAY = 86_400_000;
  const lines = site.map((r) => {
    const from = Math.max(Date.parse(r.cycle_start), Date.parse(bought));
    const to = Math.min(Date.parse(r.cycle_end), Date.parse(ends));
    const shared = Math.max(1, Math.round((to - from) / DAY));
    const month = Math.max(1, Math.round((Date.parse(r.cycle_end) - Date.parse(r.cycle_start)) / DAY));
    return `Website: ${r.spots} look spot${r.spots === 1 ? "" : "s"}, ${utcDay(r.cycle_start)} to ${utcDay(r.cycle_end)}, ${formatUsd(Number(r.cents))}${
      Number(r.tax_cents) ? ` plus ${formatUsd(Number(r.tax_cents))} tax` : ""
    } (${r.status}${r.payment_id ? `, payment ${r.payment_id}` : ""}). Shared with the app’s room: ${utcDay(new Date(from).toISOString())} to ${utcDay(new Date(to).toISOString())}, ${shared} of its ${month} days.`;
  });
  await mailTeamAlert(
    "Look spots paid for twice: in the app and on the website",
    [
      `${who?.display_name ?? "An artist"} (${who?.email ?? expertId}) paid Apple for room for ${spots} more look${spots === 1 ? "" : "s"} while look spots bought on the website were running.`,
      `App: ${appleAmount}${paid ? ` (payment ${paid.id})` : ""}, Apple transaction ${t.transactionId}, ${utcDay(bought)} to ${utcDay(ends)}.`,
      ...lines,
      "Nothing was refunded automatically. If it’s right to, refund the website’s overlapping days by hand. Only Apple can refund the app’s charge.",
    ],
    `/admin/people/${expertId}`,
    "orders",
  );
}

/** Apple refunded (or revoked) a charge for room: its payment is kept refunded too, once. The room ends with it. */
async function roomRefunded(t: JWSTransactionDecodedPayload) {
  if (!t.transactionId) return;
  const p = await one<{ id: string; status: string }>("SELECT id, status FROM payments WHERE apple_transaction_id = ? AND kind = 'room'", t.transactionId);
  if (p?.status === "paid") await refundPayment(p.id, "Refunded by Apple", { memo: "Apple refunded the artist", fault: "nobody", byApple: true });
}

/** Apple reversed a refund it had made (REFUND_REVERSED): the payment stands again, as the room does. */
async function roomRefundReversed(t: JWSTransactionDecodedPayload) {
  if (!t.transactionId) return;
  await run(
    "UPDATE payments SET status = 'paid', refunded_cents = 0, refunded_at = NULL, refund_reason = NULL WHERE apple_transaction_id = ? AND kind = 'room' AND status = 'refunded'",
    t.transactionId,
  );
}

export type Applied = { plan: AppSpotPlan } | { error: string; status: number };

/**
 * Applies a transaction Apple signed for room (checked: lib/apple-iap.ts), with its renewal information when there is
 * some. Whose it is: the artist its subscription was already theirs, or the one whose App Store account token it carries.
 * `from` is the artist the app sent it for (a notification from Apple has none): it must be theirs. Only newer
 * information changes anything: a transaction by its purchase date, renewal information by when Apple signed it.
 * Then their looks are fitted to their room (look-spots.fitLooksToRoom).
 */
export async function applyRoomTransaction(t: JWSTransactionDecodedPayload, renewal: JWSRenewalInfoDecodedPayload | null, from?: string): Promise<Applied> {
  const spots = roomOfProduct(t.productId);
  const otid = t.originalTransactionId;
  if (!spots || !otid || !t.transactionId || typeof t.purchaseDate !== "number" || typeof t.expiresDate !== "number") {
    return { error: "That isn’t a purchase of room for more looks.", status: 400 };
  }
  if (renewal && renewal.originalTransactionId !== otid) return { error: "That renewal information is for another subscription.", status: 400 };
  const purchased = t.purchaseDate;
  let fresh = false;
  const r = await tx<Applied>(async () => {
    const existing = await one<AppSpotPlan>("SELECT * FROM app_spot_plans WHERE original_transaction_id = ? FOR UPDATE", otid);
    const owner = t.appAccountToken ? await one<{ id: string }>("SELECT id FROM users WHERE app_account_token = ?", t.appAccountToken.toLowerCase()) : null;
    const expertId = existing?.expert_id ?? owner?.id ?? null;
    if (!expertId) return { error: "We couldn’t tell whose purchase this is.", status: from ? 403 : 202 };
    // One Apple Account's subscription is one artist's: never another's room.
    if (from && expertId !== from) return { error: "This Apple Account already pays for room for more looks on another Blurbule account.", status: 409 };
    const now = nowIso();
    // The transaction: newer than what's kept (an upgraded one, replaced at once by the higher level, never is).
    const newer = !t.isUpgraded && (!existing || purchased >= Date.parse(existing.purchased_at));
    const sameTx = !!existing && t.transactionId === existing.last_transaction_id;
    const txFields = newer || sameTx
      ? { product_id: t.productId!, spots, expires_at: iso(t.expiresDate)!, last_transaction_id: t.transactionId, purchased_at: iso(t.purchaseDate)!, revoked_at: iso(t.revocationDate), environment: String(t.environment) }
      : null;
    // The renewal information: newer than what's kept.
    const renewNewer = !!renewal && typeof renewal.signedDate === "number" && (!existing?.renewal_signed_at || renewal.signedDate >= Date.parse(existing.renewal_signed_at));
    const curSpots = txFields?.spots ?? existing?.spots ?? spots;
    const nextSpots = renewNewer ? roomOfProduct(renewal!.autoRenewProductId) : null;
    const renewFields = renewNewer
      ? {
          auto_renew: renewal!.autoRenewStatus === 1 ? 1 : 0,
          renew_spots: nextSpots && nextSpots !== curSpots ? nextSpots : null,
          grace_until: iso(renewal!.gracePeriodExpiresDate),
          billing_retry: renewal!.isInBillingRetryPeriod ? 1 : 0,
          renewal_signed_at: iso(renewal!.signedDate),
        }
      : null;
    if (!existing) {
      await run(
        `INSERT INTO app_spot_plans (original_transaction_id, expert_id, environment, product_id, spots, renew_spots, auto_renew, expires_at, grace_until,
                                     billing_retry, revoked_at, last_transaction_id, purchased_at, renewal_signed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        otid, expertId, String(t.environment), t.productId!, spots, renewFields?.renew_spots ?? null, renewFields?.auto_renew ?? 1, iso(t.expiresDate)!,
        renewFields?.grace_until ?? null, renewFields?.billing_retry ?? 0, iso(t.revocationDate), t.transactionId, iso(t.purchaseDate)!,
        renewFields?.renewal_signed_at ?? null, now, now,
      );
    } else if (txFields || renewFields) {
      const set = { ...(txFields ?? {}), ...(renewFields ?? {}) };
      // A renewal that has happened leaves nothing pending to change at the next one.
      if (txFields && !renewFields && existing.renew_spots === txFields.spots) Object.assign(set, { renew_spots: null });
      const cols = Object.keys(set);
      await run(
        `UPDATE app_spot_plans SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE original_transaction_id = ?`,
        ...cols.map((c) => (set as Record<string, string | number | null>)[c]), now, otid,
      );
    }
    // The charge itself, kept as a payment once (the user, 2026-12-30).
    fresh = await keepRoomPayment(t, spots, expertId);
    return { plan: (await one<AppSpotPlan>("SELECT * FROM app_spot_plans WHERE original_transaction_id = ?", otid))! };
  });
  if ("plan" in r) {
    // A new charge while website look spots ran: our team hears, to refund the website's days by hand.
    if (fresh && !t.revocationDate) {
      await tellTeamRoomOverlap(r.plan.expert_id, t, spots).catch((err) =>
        console.error(`[app spots] Couldn't tell our team about Apple transaction ${t.transactionId} overlapping website look spots.`, err),
      );
    }
    // Refunded by Apple (its REFUND notification, or the app sending the transaction after): the payment too.
    if (t.revocationDate) await roomRefunded(t);
    // Looks they chose not to keep stay chosen only while they're still going (cancelled, or less room next time).
    const p = r.plan;
    if (p.auto_renew && !p.renew_spots) await run("UPDATE looks SET renew_off_until = NULL WHERE expert_id = ? AND renew_off_until = ?", p.expert_id, p.expires_at);
    await fitLooksToRoom(p.expert_id);
  }
  return r;
}

/**
 * What the app sends after a purchase, after Apple's subscriptions sheet closes, and when the app opens: the signed
 * transactions and renewal information StoreKit has for room (Product.SubscriptionInfo.Status). Each is checked, paired by
 * subscription, and applied for `expertId`. The first refusal, or null.
 */
export async function syncFromApp(expertId: string, transactions: string[], renewals: string[]): Promise<string | null> {
  const checkedRenewals = (await Promise.all(renewals.slice(0, 10).map((j) => appleRenewalInfo(j)))).filter((x) => !!x).map((x) => x!.value);
  for (const jws of transactions.slice(0, 10)) {
    const t = await appleTransaction(jws);
    if (!t) return "Apple’s confirmation didn’t check out. Try again in a moment.";
    if (!roomOfProduct(t.value.productId)) continue;
    const renewal = checkedRenewals.find((x) => x.originalTransactionId === t.value.originalTransactionId) ?? null;
    const r = await applyRoomTransaction(t.value, renewal, expertId);
    if ("error" in r) return r.error;
  }
  return null;
}

/**
 * One of Apple's App Store Server Notifications (version 2): checked, handled once (by its notificationUUID), and the
 * subscription it's about updated from its signed transaction and renewal information. "ok" (answered 200, also for
 * one already handled, a test, or one about something else), "bad" (it didn't check out: answered 400), or "later"
 * (it couldn't be applied now: answered 500, and Apple sends it again).
 */
export async function handleAppleNotification(signedPayload: string): Promise<"ok" | "bad" | "later"> {
  const n = await appleNotification(signedPayload);
  if (!n) return "bad";
  const body = n.value;
  const uuid = body.notificationUUID;
  if (!uuid) return "bad";
  const claimed = Number(
    (
      await run(
        `INSERT INTO app_store_notifications (notification_uuid, notification_type, subtype, original_transaction_id, received_at)
         VALUES (?, ?, ?, NULL, ?) ON CONFLICT (notification_uuid) DO NOTHING`,
        uuid, String(body.notificationType ?? ""), body.subtype ? String(body.subtype) : null, nowIso(),
      )
    ).changes,
  );
  if (!claimed) return "ok";
  try {
    const signedTx = body.data?.signedTransactionInfo;
    if (!signedTx) return "ok";
    const t = await appleTransaction(signedTx);
    if (!t) throw new Error("its transaction didn't check out");
    await run("UPDATE app_store_notifications SET original_transaction_id = ? WHERE notification_uuid = ?", t.value.originalTransactionId ?? null, uuid);
    // A tutorial bought in the app (lib/app-tutorials.ts): bought (when the app didn't get to say so), refunded, or a
    // refund reversed. Nothing else about one changes anything.
    // Our team's check of tutorials bought in the app (lib/app-checks.ts), the same way.
    if (t.value.productId === "com.blurbule.app.check") {
      const type = String(body.notificationType ?? "");
      const checks = await import("./app-checks");
      if (type === "ONE_TIME_CHARGE") {
        const r = await checks.recordAppleCheck(t.value, t.env);
        if ("error" in r && r.status >= 500) throw new Error(r.error);
      } else if (type === "REFUND" || type === "REVOKE") await checks.appleCheckRefunded(t.value);
      else if (type === "REFUND_REVERSED") await checks.appleCheckRefundReversed(t.value);
      return "ok";
    }
    if (centsOfTutorialProduct(t.value.productId)) {
      const type = String(body.notificationType ?? "");
      const tutorials = await import("./app-tutorials");
      if (type === "ONE_TIME_CHARGE") {
        const r = await tutorials.recordAppleTutorial(t.value, t.env);
        if ("error" in r && r.status >= 500) throw new Error(r.error);
      } else if (type === "REFUND" || type === "REVOKE") await tutorials.appleRefunded(t.value);
      else if (type === "REFUND_REVERSED") await tutorials.appleRefundReversed(t.value);
      return "ok";
    }
    if (!roomOfProduct(t.value.productId)) return "ok";
    const signedRenewal = body.data?.signedRenewalInfo;
    const renewal = signedRenewal ? await appleRenewalInfo(signedRenewal) : null;
    if (signedRenewal && !renewal) throw new Error("its renewal information didn't check out");
    await applyRoomTransaction(t.value, renewal?.value ?? null);
    // Apple reversed a refund it had made: the payment stands again (the transaction gave the room back above).
    if (String(body.notificationType ?? "") === "REFUND_REVERSED") await roomRefundReversed(t.value);
    return "ok";
  } catch (err) {
    // Let go, so Apple's next try is handled.
    await run("DELETE FROM app_store_notifications WHERE notification_uuid = ?", uuid);
    console.error(`[app spots] Couldn't apply Apple's notification ${uuid}; Apple sends it again.`, err);
    return "later";
  }
}

/** "January 24", in time zone `tz`. */
const dayIn = (at: string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "long", day: "numeric" }).format(new Date(at));

/** The most looks (as they count) an artist can keep when their room becomes `room` more: the free ones and that. */
const keepable = (room: number, sitePaid: number) => FREE_LOOKS + room + sitePaid;

/** A look of theirs that counts, for choosing which to keep. */
type KeepLook = { id: string; title: string; weight: number; keep: boolean };

/**
 * What the app's Looks tab shows of room for more looks, in the site's words: how many looks they have of how many,
 * their subscription and what happens next, whether they can choose room here, and when their room is going down
 * (cancelled, or less next time) with more looks than will fit, the looks to choose from. Prices come from the App Store
 * in the artist's own currency, so the app adds them.
 */
export async function roomState(expertId: string, tz: string, now = Date.now()) {
  const s = await spotsOf(expertId, now);
  const plan = await appPlanOf(expertId, now);
  const total = FREE_LOOKS + s.app + s.paid;
  const lines: string[] = [`${s.looks} of ${looksWords(total)}`];
  // Spots paid for on the site this month, or owed for: their room shows, and room isn't sold here until it's over.
  const site = s.owed ? "owed" : s.until && s.paid ? "running" : null;
  let why: string | null = null;
  if (s.owed) why = "Room for more looks can’t be added here while a look spot payment is owed.";
  else if (site === "running") why = `Your ${s.paid === 1 ? "look spot runs" : `${s.paid} look spots run`} until ${dayIn(s.until!, tz)}. You can choose room for more looks here once they’re over.`;
  // "Room for 3 more: $3.69 a month, renews January 24.": the app puts the App Store's price between the two.
  let planLine: { room: string; next: string; notice: string | null } | null = null;
  if (plan) {
    const day = dayIn(plan.expires_at, tz);
    const next = !plan.auto_renew ? `ends ${day}.` : plan.renew_spots ? `becomes room for ${plan.renew_spots} more on ${day}.` : `renews ${day}.`;
    const notice = plan.grace_until && Date.parse(plan.expires_at) <= now ? `Apple couldn’t take your last payment. It tries again until ${dayIn(plan.grace_until, tz)}.` : null;
    planLine = { room: `Room for ${plan.spots} more`, next, notice };
  }
  lines.push(`${FREE_LOOKS} are free.`);
  // Going down at the end of the month: the looks above what will fit, to choose from.
  let keep: { until: string; most: number; looks: KeepLook[]; chosen: boolean } | null = null;
  if (plan && (!plan.auto_renew || plan.renew_spots)) {
    const most = keepable(plan.auto_renew ? plan.renew_spots ?? 0 : 0, s.until && Date.parse(s.until) > Date.parse(plan.expires_at) ? s.paid : 0);
    const looks = await all<{ id: string; title: string; weight: number; renew_off_until: string | null }>(
      `SELECT l.id, l.title, ${LOOK_WEIGHT_SQL()} AS weight, l.renew_off_until FROM looks l WHERE l.expert_id = ? AND ${COUNTS_SQL()} ORDER BY l.created_at, l.id`,
      expertId,
    );
    if (looks.reduce((n, l) => n + Number(l.weight), 0) > most) {
      keep = {
        until: dayIn(plan.expires_at, tz),
        most,
        looks: looks.map((l) => ({ id: l.id, title: l.title, weight: Number(l.weight), keep: l.renew_off_until !== plan.expires_at })),
        chosen: looks.some((l) => l.renew_off_until === plan.expires_at),
      };
    }
  }
  return {
    free: FREE_LOOKS,
    looks: s.looks,
    total,
    lines,
    plan: plan
      ? { spots: plan.spots, renewSpots: plan.renew_spots, autoRenew: !!plan.auto_renew, expires: plan.expires_at, productId: plan.product_id, line: planLine }
      : null,
    canChoose: !why,
    why,
    products: Array.from({ length: SPOTS_MAX_BUY }, (_, i) => ({ n: i + 1, productId: roomProductId(i + 1) })),
    keep,
  };
}

/**
 * Which looks an artist keeps when their room goes down at the end of the month (cancelled, or less room next time),
 * chosen in the app as the site's Cancel renewal chooses: of the looks `shown`, those in `keep` stay; each of the others
 * is deleted when the month ends (look-spots.fitLooksToRoom, and the site's scheduled step for looks not renewed). What
 * they keep must fit.
 */
export async function chooseRoomKeep(expertId: string, tz: string, shown: string[], keep: string[]): Promise<{ ok: string } | { error: string }> {
  const s = await spotsOf(expertId);
  const plan = await appPlanOf(expertId);
  if (!plan || (plan.auto_renew && !plan.renew_spots)) return { error: "Your room for more looks isn’t going down, so there’s nothing to choose." };
  const most = keepable(plan.auto_renew ? plan.renew_spots ?? 0 : 0, s.until && Date.parse(s.until) > Date.parse(plan.expires_at) ? s.paid : 0);
  const kept = new Set(keep);
  const looks = await all<{ id: string; weight: number }>(`SELECT l.id, ${LOOK_WEIGHT_SQL()} AS weight FROM looks l WHERE l.expert_id = ? AND ${COUNTS_SQL()}`, expertId);
  const shownSet = new Set(shown.slice(0, 500));
  // Looks not on the form (made since it opened) are kept.
  const weight = looks.filter((l) => !shownSet.has(l.id) || kept.has(l.id)).reduce((n, l) => n + Number(l.weight), 0);
  if (weight > most) {
    return { error: `Keep looks that count as ${looksWords(most)} at most: one you teach both as a tutorial and live counts as 2.` };
  }
  await tx(async () => {
    await one("SELECT 1 FROM expert_profiles WHERE user_id = ? FOR UPDATE", expertId);
    for (const id of shownSet) {
      await run(
        `UPDATE looks SET renew_off_until = ? WHERE id = ? AND expert_id = ? AND ${COUNTS_SQL("looks")} AND (renew_off_until IS NULL OR renew_off_until = ?)`,
        kept.has(id) ? null : plan.expires_at, id, expertId, plan.expires_at,
      );
    }
  });
  const going = looks.filter((l) => shownSet.has(l.id) && !kept.has(l.id)).length;
  const day = dayIn(plan.expires_at, tz);
  return { ok: going ? `Saved. ${going === 1 ? "1 look is" : `${going} looks are`} deleted on ${day}. Learners who bought or booked one keep it.` : `Saved. You keep all your looks.` };
}

/**
 * The scheduled step (lib/scheduled.ts), run before the site's look spots: artists whose room paid for in the app ended
 * or came back lately (a month over without a renewal, after the day's wait for one, a grace period run out, or one
 * Apple's notifications didn't reach us about), their looks fitted to their room.
 */
export async function settleAppSpots(now = Date.now()) {
  const since = new Date(now - 40 * 86_400_000).toISOString();
  for (const a of await all<{ expert_id: string }>(
    "SELECT DISTINCT expert_id FROM app_spot_plans WHERE expires_at > ? OR grace_until > ? OR updated_at > ?",
    since, since, since,
  )) {
    if (timeUp()) break;
    await fitLooksToRoom(a.expert_id, now).catch((err) => console.error(`[app spots] Couldn't fit artist ${a.expert_id}'s looks to their room.`, err));
  }
}
