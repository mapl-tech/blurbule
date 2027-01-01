import "server-only";
import type { User } from "@/lib/auth";
import { BADGE_SQL } from "@/lib/badge";
import { firstName } from "@/lib/names";
import { all, nowIso, one } from "@/lib/db";
import { expertBalance, usableCard } from "@/lib/payments";
import { payoutAccount } from "@/lib/payout-account";
import { taxReady } from "@/lib/tax";
import { bookingLabel, canJoin, hasEnded, inOvertime, openSlots, settleBookings, type Booking } from "@/lib/bookings";
import { bookingNoticeText, lookNoticeText, type BookingNotice, type LookNotice } from "@/lib/notifications";
import { hasArtistProfile } from "@/lib/studio";
import { formatUsd } from "@/lib/money";
import { mediaUrl } from "@/lib/media";
import { noticeSideSql } from "@/lib/portal";
import { formatWhen } from "@/components/ui";
import { LIVE_LOOK, type ReviewStatus } from "@/lib/queries";
import { CARD_WORKS, TAX_GIVEN } from "@/lib/card-sql";
import { checkOffer, type CheckOffer } from "@/lib/look-checks";

// The artist portal's overview: the set-up still to do, the money at a glance, then what's coming up, their looks, the
// money coming in, their free times, what's new and their profile. Each part shows a little and links to the rest. The
// site's /studio shows it, and the iPhone app's Studio tab (api/app/studio) is sent it, so both say the same.

type StudioLook = {
  id: string;
  title: string;
  status: "draft" | "published";
  review_status: ReviewStatus;
  after: string | null;
  price_cents: number;
  sales: number;
  sell_tutorial: number;
  sell_live: number;
  /** The Verified badge (lib/badge.ts). */
  badge: number;
};
type Upcoming = Booking & { name: string; look_title: string | null };
type Money = { id: string; type: "earning" | "reversal" | "payout" | "charge"; amount_cents: number; memo: string; available_at: string; created_at: string; apple_wait: number | boolean | null };
/** `title` and `path`: a notice with its own words (a video ready, our team's check or action on a look). */
type News = { id: string; created_at: string; read_at: string | null; title: string | null; path: string | null } & (
  | { kind: BookingNotice; booking_id: string; starts_at: string; minutes: number; status: string; name: string; look_id: null; look_title: null; review_note: null }
  | { kind: LookNotice | "look_video" | "moderation"; booking_id: null; starts_at: null; minutes: null; status: null; name: null; look_id: string; look_title: string; review_note: string | null }
);

export type OverviewLink = { href: string; label: string };

/**
 * Where the overview is shown, for what it says about our artist fees: the site; the iPhone app in the US; the app in
 * Canada; or the app anywhere else, or where its App Store country isn't known. In the app, look spots and our team's
 * check are bought through Apple in every country (the user, 2026-12-24: "the mobile app should take payments on the app
 * not link to the website"; 2026-12-25: both sold through Apple). The card on file stays on the site (2026-12-25): the
 * app in the US may send them there, logged in, and say what's paid there; the app in Canada may send them there only to
 * save the card, which pays what they owe, and says nothing of paying anything there (the user, 2026-12-28: "can the app
 * link to the website to allow them save a card (not pay for anything outsid the app)?", then "yes"); the app anywhere
 * else leaves out the card on file and what's charged to it (2026-12-22: "Canada no buying or mention").
 */
export type FeesShown = "site" | "app-link" | "app-card" | "app-none";
/** Whether the card on file, and the way to save it on the site, may be shown: everywhere but "app-none". */
export const showsCard = (fees: FeesShown) => fees !== "app-none";
/** Whether paying our fees on the site may be shown (look spots, team checks, what's owed): on the site and in the US app. */
export const showsPaying = (fees: FeesShown) => fees === "site" || fees === "app-link";
/** What a part says when it has nothing to list, with the way to start, if there is one. */
export type OverviewEmpty = { text: string; link: OverviewLink | null };

export type StudioOverview = {
  /** "Hey, Amara" */
  greeting: string;
  intro: string;
  /**
   * Hidden from learners after missing a session (bookings.hideArtist), or by our team after a report or a suspension,
   * until our team shows them again: why, and the way to tell us something; `end` follows the link.
   */
  hidden: { text: string; link: OverviewLink; end: string } | null;
  /** The four steps before the first learner, until every one is done. */
  checklist: { title: string; done: number; of: number; items: { done: boolean; label: string; href: string; hint: string | null }[] } | null;
  /** The payment kinds the checklist already asks for in its own words (lib/payment-issues.ts keys). */
  skipIssues: string[];
  /** Four figures. */
  stats: { value: string; label: string; href: string }[];
  next: {
    title: string;
    more: OverviewLink;
    /** `lookTitle`: as booked (none for a session booked without a look, shown as "Live session"). */
    items: { id: string; title: string; lookTitle: string | null; with: string; when: string; status: string | null; canJoin: boolean }[];
    empty: OverviewEmpty | null;
  };
  looks: {
    title: string;
    more: OverviewLink;
    /** Our team asked for a change to some: said above them. */
    change: string | null;
    items: { id: string; title: string; line: string; photo: string | null }[];
    empty: OverviewEmpty | null;
    /** A published tutorial our team could check now (components/CheckNudge.tsx). */
    check: CheckOffer | null;
  };
  money: {
    title: string;
    more: OverviewLink;
    /** `held`: not theirs to send yet. `loss`: money taken back (a payout is their money arriving in their bank, not a loss). */
    items: { id: string; memo: string; held: boolean; when: string; amount: string; loss: boolean }[];
    empty: OverviewEmpty | null;
  };
  hours: { title: string; more: OverviewLink; text: string };
  news: { title: string; more: OverviewLink; items: { id: string; text: string; href: string; isNew: boolean }[]; empty: OverviewEmpty | null };
  profile: { title: string; more: OverviewLink; text: string; page: OverviewLink | null };
};

/** What the overview says about a published look: how it's taught, its tutorial sales, and its Verified badge. */
function lookLine(l: StudioLook) {
  if (l.status !== "published") return "Draft: learners can’t see it yet";
  const parts = [
    l.sell_tutorial ? `${l.sales} sold at ${formatUsd(l.price_cents)}` : null,
    l.sell_live ? "taught live" : null,
    l.badge ? "Verified" : null,
    l.review_status === "changes" ? "needs a change" : null,
  ].filter(Boolean) as string[];
  const line = parts.join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

export async function studioOverview(user: Pick<User, "id" | "name" | "timezone">, fees: FeesShown = "site"): Promise<StudioOverview> {
  const card = showsCard(fees);
  // Sessions whose time has passed are closed out first (bookings.settleBookings), so everything below sees them settled.
  await settleBookings();
  const now = nowIso();
  // Everything the overview shows is then read at once rather than one after another: each of these only reads (the
  // user, 2026-12-31: "Things are really slow"; Studio waited for about 50 reads in a row).
  // card_ok: an expired or removed card pauses new bookings until a new one is saved (the user, 2026-12-15).
  // hidden_missed: hidden after missing a session (bookings.hideArtist), not by our team after a report or a suspension.
  // tax_ok: learners can't find them or book them until their tax information is in (the user, 2026-12-15).
  const pRead = one<{ live_enabled: number; hidden_at: string | null; hidden_missed: number; card_ok: number; tax_ok: number }>(
    `SELECT live_enabled, hidden_at, hidden_booking_id IS NOT NULL AS hidden_missed, ${CARD_WORKS("e")} AS card_ok,
            ${TAX_GIVEN("e")} AS tax_ok
       FROM expert_profiles e WHERE user_id = ?`,
    user.id,
  );
  // Looks taught live, each at its own length and price (the user, 2026-12-12); the shortest decides the open times shown.
  const liveRead = one<{ n: number; shortest: number | null }>(
    `SELECT COUNT(*) AS n, MIN(l.live_minutes) AS shortest FROM looks l WHERE l.expert_id = ? AND ${LIVE_LOOK}`,
    user.id,
  );
  const [pRow, liveRow, open, face, everyLook, toCheck, balance, upcomingRows, money, news, cardOk, taxOk, account, profileOk] = await Promise.all([
    pRead,
    liveRead,
    // Open times: counted as soon as the two above are in.
    Promise.all([pRead, liveRead]).then(async ([pr, lr]) => (pr!.live_enabled && lr!.shortest ? (await openSlots(user.id, lr!.shortest)).length : 0)),
    one<{ ok: number }>("SELECT 1 AS ok FROM face_profiles WHERE user_id = ? AND side = 'artist'", user.id),
    // Looks they deleted after learners bought them (lib/look-spots.ts) still count in their sales, not in their looks.
    all<StudioLook & { deleted_at: string | null }>(
      `SELECT l.id, l.title, l.status, l.review_status, l.photo_front AS after, l.price_cents, l.sell_tutorial, l.sell_live, l.deleted_at,
              ${BADGE_SQL} AS badge, (SELECT COUNT(*) FROM purchases pu WHERE pu.look_id = l.id) AS sales
         FROM looks l WHERE l.expert_id = ?
        ORDER BY l.status = 'published' DESC, l.review_status = 'changes' DESC, COALESCE(l.published_at, l.created_at) DESC`,
      user.id,
    ),
    // A published tutorial our team could check now: offered under their looks (components/CheckNudge.tsx).
    checkOffer(user.id),
    expertBalance(user.id),
    // Up next, by the Sessions list's own rule (sessions-list.ts sessionRows): not ended (a session left early while
    // Cloudflare saves its recording is past), and one running over its time still here, with its way back in (2026-12-30:
    // until then Studio kept the first and dropped the second).
    all<Upcoming>(
      `SELECT b.*, u.display_name AS name,
              COALESCE((SELECT s.title FROM look_snapshots s WHERE s.id = b.snapshot_id), (SELECT l.title FROM looks l WHERE l.id = b.look_id)) AS look_title
         FROM bookings b JOIN users u ON u.id = b.user_id
        WHERE b.expert_id = ? AND b.status IN ('confirmed','requested') AND b.ended_at IS NULL AND b.ends_at > ? ORDER BY b.starts_at LIMIT 20`,
      user.id,
      new Date(Date.now() - 6 * 3600_000).toISOString(),
    ),
    all<Money>(
      // A sale in the iPhone app is held until Apple pays Blurbule for it, too (lib/app-tutorials.ts).
      `SELECT id, type, amount_cents, memo, available_at, created_at,
              (SELECT p.provider = 'apple' AND p.apple_paid_at IS NULL FROM payments p WHERE p.id = ledger.payment_id) AS apple_wait
         FROM ledger WHERE expert_id = ? ORDER BY created_at DESC LIMIT 3`,
      user.id,
    ),
    all<News>(
      // The artist side's notices only: someone who also learns has theirs in the learner portal.
      `SELECT n.id, n.kind, n.created_at, n.read_at, n.title, n.path, n.booking_id, b.starts_at, b.minutes, b.status, u.display_name AS name,
              n.look_id, lk.title AS look_title, lk.review_note
         FROM notifications n
         LEFT JOIN bookings b ON b.id = n.booking_id
         LEFT JOIN users u ON u.id = b.user_id
         LEFT JOIN looks lk ON lk.id = n.look_id
        WHERE n.user_id = ? AND ${noticeSideSql("artist")} AND (u.id IS NOT NULL OR lk.id IS NOT NULL)
        ORDER BY n.created_at DESC LIMIT 3`,
      user.id,
    ),
    // The set-up steps (below): the card only where it's asked for.
    card ? usableCard(user.id) : null,
    taxReady(user.id),
    payoutAccount(user.id),
    hasArtistProfile(user.id),
  ]);
  const p = pRow!;
  const liveLooks = liveRow!;
  const looks = everyLook.filter((l) => !l.deleted_at);
  const published = looks.filter((l) => l.status === "published").length;
  const verifiedCount = looks.filter((l) => l.status === "published" && l.badge).length;
  const toChange = looks.filter((l) => l.status === "published" && l.review_status === "changes").length;
  const sales = everyLook.reduce((n, l) => n + l.sales, 0);
  const upcoming = upcomingRows.filter((b) => !hasEnded(b) || inOvertime(b)).slice(0, 3);

  // Publishing also needs their face profile and artist profile (lib/studio.ts publishProblems): while one is missing,
  // the last step says so and leads there.
  const first = !face
    ? { hint: "First, make your face profile.", href: "/studio/onboarding" }
    : !profileOk
      ? { hint: "First, write your artist profile.", href: "/studio/profile" }
      : null;
  // Four steps, in this order (the user, 2026-12-17: "add a card on file, add tax information, add where we pay you, then
  // publish your first look"; teaching live is no longer one).
  const steps: { done: boolean; label: string; href: string; hint: string | null }[] = [
    // Learners see their looks once it's saved (the user, 2026-12-12: "artists must save a card"; 2026-12-31: published
    // looks wait for it).
    ...(card ? [{ done: !!cardOk, label: "Add a card on file", href: "/studio/payouts?tab=card", hint: null }] : []),
    // Learners can't find their looks until it's in (the user, 2026-12-15: "tutorials stop selling").
    { done: taxOk, label: "Add your tax information", href: "/studio/payouts?tab=tax", hint: null },
    { done: !!account, label: "Add where we pay you", href: "/studio/payouts?tab=account", hint: null },
    published > 0 || !first
      ? { done: published > 0, label: "Publish your first look", href: "/studio/looks", hint: null }
      : { done: false, label: "Publish your first look", href: first.href, hint: first.hint },
  ];
  const doneCount = steps.filter((c) => c.done).length;
  // Shown until every step is done.
  const setUp = steps.every((c) => c.done);

  return {
    greeting: `Hey, ${firstName(user.name)}`,
    intro: "Your looks, sessions and earnings, all in one place.",
    hidden: p.hidden_at
      ? p.hidden_missed
        ? {
            text: "Learners can’t see or book you right now, because you didn’t join a session. Your other booked sessions still go ahead. Our team will be in touch, or ",
            // The topic it's about is chosen on the form already (lib/contact.ts).
            link: { href: "/contact?topic=live&from=/studio", label: "tell us what happened" },
            end: ".",
          }
        : {
            text: "Our team has hidden your profile, so learners can’t see or book you right now. Your booked sessions still go ahead, and our team will be in touch. Questions? ",
            link: { href: "/contact?topic=artist&from=/studio", label: "Contact us" },
            end: "",
          }
      : null,
    checklist: setUp ? null : { title: "Get ready for your first learner", done: doneCount, of: steps.length, items: steps },
    // The set-up list asks for a missing card, tax information and account itself: the payment note only says what else
    // needs them, like an expired card (components/PaymentNote.tsx).
    // Once a look is published without a card, its note shows anyway: it says learners can't see their looks yet (the
    // user, 2026-12-31; lib/payment-issues.ts).
    skipIssues: setUp ? [] : card && !published ? ["no-card", "no-tax", "no-account"] : ["no-tax", "no-account"],
    stats: [
      { value: formatUsd(balance.waiting), label: "Waiting to be sent", href: "/studio/earnings" },
      // What they owe, while they owe something (charged to their card, or off their future earnings); else what's been sent.
      // It opens What you owe on the site only where paying there may be shown; else the Earnings page (the app's own tab).
      balance.owed > 0
        ? { value: formatUsd(balance.owed), label: "You owe", href: showsPaying(fees) ? "/studio/payouts?tab=card#owed" : "/studio/earnings" }
        : { value: formatUsd(balance.sent), label: "Sent to you", href: "/studio/earnings" },
      { value: String(published), label: `Published look${published === 1 ? "" : "s"}`, href: "/studio/looks" },
      { value: String(sales), label: `Tutorial${sales === 1 ? "" : "s"} sold`, href: "/studio/looks" },
    ],
    next: {
      title: "Up next",
      more: { href: "/sessions", label: "All sessions" },
      items: upcoming.map((b) => ({
        id: b.id,
        // The look's title first, as booked (the user, 2026-12-18: "put the title here too"), as on Live sessions.
        title: b.look_title ?? "Live session",
        lookTitle: b.look_title,
        with: `Live with ${b.name}`,
        when: formatWhen(b.starts_at, user.timezone),
        // A request, a new time or a move still waiting for someone's answer.
        status: b.status === "requested" || b.proposed_at || b.move_asked_at ? bookingLabel(b, "artist") : null,
        canJoin: canJoin(b, "artist"),
      })),
      empty: upcoming.length
        ? null
        : p.live_enabled
          ? {
              // While hidden, with no usable card or with no look taught live, nobody can book them: the notice above and
              // the Availability part say why. Any learner can book an open time, not only close matches (experts/[id]/book).
              text: p.hidden_at || !p.card_ok || !p.tax_ok || !liveLooks.n ? "Nothing booked yet." : "Nothing booked yet. Learners can book any of your open times.",
              link: { href: "/studio/live", label: "Check my availability" },
            }
          : {
              text: "You’re not taking live sessions yet. Turn them on and learners can book a masterclass for one.",
              link: { href: "/studio/live", label: "Turn on live sessions" },
            },
    },
    looks: {
      title: "Your looks",
      more: { href: "/studio/looks", label: "All looks" },
      change:
        toChange > 0
          ? `${toChange === 1 ? "One of your looks needs" : `${toChange} of your looks need`} a change. Our team left a note on ${toChange === 1 ? "it" : "each"}.`
          : null,
      items: looks.slice(0, 3).map((l) => ({ id: l.id, title: l.title, line: lookLine(l), photo: mediaUrl(l.after) })),
      empty: looks.length
        ? null
        : { text: "No looks yet. Start with your signature look, the one people always ask you about.", link: { href: "/studio/looks", label: "Create your first look" } },
      check: toCheck ?? null,
    },
    money: {
      title: "Money in",
      more: { href: "/studio/earnings", label: "Your earnings" },
      items: money.map((m) => ({
        id: m.id,
        memo: m.memo,
        held: m.available_at > now || !!m.apple_wait,
        when: formatWhen(m.created_at, user.timezone, { hour: undefined, minute: undefined, timeZoneName: undefined }),
        amount: formatUsd(m.type === "payout" ? Math.abs(m.amount_cents) : m.amount_cents),
        loss: m.amount_cents < 0 && m.type !== "payout",
      })),
      empty: money.length
        ? null
        : { text: "No money in yet. It shows up here the moment a learner unlocks one of your tutorials, or you confirm a session they’ve booked.", link: null },
    },
    hours: {
      title: "Availability",
      more: { href: "/studio/live", label: "Your availability" },
      text:
        p.live_enabled && liveLooks.n > 0
          ? `${liveLooks.n} look${liveLooks.n === 1 ? "" : "s"} taught live. ${
              p.hidden_at
                ? p.hidden_missed
                  ? "Learners can’t book you until our team has looked into the session you missed."
                  : "Learners can’t book you while our team has your profile hidden."
                : !p.card_ok
                  ? card
                    ? "New bookings are paused until you save a new card on your Payouts page."
                    : "New bookings are paused for now."
                  : !p.tax_ok
                    ? "Learners can’t find you or book you until you fill in your tax information on your Payouts page."
                    : open === 0
                      ? "No open times right now, so nobody can book you."
                      : `${open} open time${open === 1 ? "" : "s"} learners can book.`
            }`
          : p.live_enabled
            ? "Live sessions are on, but no look is taught live yet. Open a look and tick Live session to set its length and price."
            : "Live sessions are off. Learners can still unlock your tutorials.",
    },
    news: {
      title: "What’s new",
      more: { href: "/notifications", label: "All notifications" },
      items: news.map((n) => ({
        id: n.id,
        // A notice with its own words keeps them: a video ready, or our team's check of a look.
        text: n.title
          ? n.title
          : n.look_id !== null
            ? lookNoticeText(n.kind === "look_verified" ? "look_verified" : "look_changes", n.look_title, n.review_note).title
            : bookingNoticeText(n.kind, { starts_at: n.starts_at, minutes: n.minutes, status: n.status }, n.name, true, user.timezone, n.created_at).title,
        href: n.path ?? (n.look_id ? `/studio/looks/${n.look_id}` : `/sessions/${n.booking_id}`),
        isNew: !n.read_at,
      })),
      empty: news.length ? null : { text: "All quiet for now. We’ll ping you when a learner books a session, and when there’s news about one of your looks.", link: null },
    },
    profile: {
      title: "Artist profile",
      more: { href: "/studio/profile", label: "Edit artist profile" },
      text:
        published === 0
          ? "Learners see your story, your styles and your looks here once you publish your first look."
          : verifiedCount === 0
            ? "Learners see your story, your styles and your looks. A tutorial that earns the Verified badge moves to the top of your page."
            : `Learners see your story, your styles and your looks, with your ${verifiedCount === 1 ? "Verified tutorial" : `${verifiedCount} Verified tutorials`} first.`,
      page: published > 0 ? { href: `/experts/${user.id}`, label: "See your page" } : null,
    },
  };
}
