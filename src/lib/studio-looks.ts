import "server-only";
import { all, one } from "@/lib/db";
import { CARD_LOOK_ORDER } from "@/lib/queries";
import { BADGE_SQL } from "@/lib/badge";
import { formatUsd } from "@/lib/money";
import { isFullLook, lookKindLabel } from "@/lib/look-kinds";
import { lengthWords } from "@/lib/booking-rules";
import { FREE_LOOKS, looksWords, renewalQuote, spotHistory, spotsOf } from "@/lib/look-spots";
import { usableCard } from "@/lib/payments";
import { coversSpotsAndChecks } from "@/lib/legal";
import type { LookState } from "@/lib/look-status";
import { CARD_WORKS } from "@/lib/card-sql";

// The artist's looks, as the site's Looks page (studio/looks) lists them and the iPhone app's Looks tab
// (api/app/studio/looks) does too, in the same words: each look with where it stands, how it's taught and at what price,
// and what it still needs; which one learners see on the artist's card; and where the artist stands with look spots.

/** One of the artist's looks, as their Looks page needs it. */
export type StudioLook = LookState & {
  id: string; title: string; kind: string; badge: number; price_cents: number; photo_before: string | null; photo_front: string | null;
  ticked: number; sell_tutorial: number; sell_live: number; live_minutes: number | null; live_price_cents: number | null; checking: string | null;
};

/** The artist's looks, drafts and published, newest first (not deleted ones). */
export async function studioLooksOf(userId: string): Promise<StudioLook[]> {
  return all<StudioLook>(
    `SELECT l.id, l.title, l.status, l.kind, ${BADGE_SQL} AS badge, l.price_cents, l.photo_before, l.photo_front, l.removed_at, l.held_at,
            l.hidden_at, l.unpaid_at, l.sell_tutorial, l.sell_live, l.live_minutes, l.live_price_cents, l.renew_off_until,
            EXISTS (SELECT 1 FROM checklists c WHERE c.kind = 'tutorial' AND c.look_id = l.id AND c.video_file = l.video_file) AS ticked,
            (SELECT k.status FROM look_checks k WHERE k.look_id = l.id AND k.status IN ('pending','waiting','changes')
              ORDER BY k.created_at DESC LIMIT 1) AS checking,
            NOT EXISTS (SELECT 1 FROM expert_profiles e WHERE e.user_id = l.expert_id AND ${CARD_WORKS("e")}) AS waiting_card
       FROM looks l WHERE l.expert_id = ? AND l.deleted_at IS NULL ORDER BY l.created_at DESC`,
    userId,
  );
}

/**
 * The look learners see on the artist's card in the decks, with the gold star (lib/queries.ts CARD_LOOK_ORDER): the
 * published full look they starred, else the one chosen for them. Their other published full looks can be starred instead.
 */
export async function cardLookOf(userId: string): Promise<string | null> {
  const row = await one<{ id: string }>(
    `SELECT l.id FROM looks l JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE l.expert_id = ? AND l.status = 'published' AND l.kind = 'full' ORDER BY ${CARD_LOOK_ORDER} LIMIT 1`,
    userId,
  );
  return row?.id ?? null;
}

/** A look that can be the one on their card: published, and a full look. */
export const starrable = (l: { status: string; kind: string }) => l.status === "published" && l.kind === "full";

/** What the list says under "All your looks": the star's sentence only while there's a starred look. */
export function allLooksIntro(cardLook: string | null, looks: { status: string; kind: string }[]) {
  return (
    "Drafts and published, newest first. Open a look to change it or publish it." +
    (cardLook
      ? looks.filter(starrable).length > 1
        ? " Learners see your starred look first on your card as they swipe through artists, and can tap through more of your full looks. To put another first, tap its star."
        : " Learners see your starred look on your card as they swipe through artists."
      : "")
  );
}

/**
 * What a look's card says under its title, one line each, in order (the site styles each kind its own way): how it's
 * taught, with its own price (the user, 2026-12-12; its price only, not how many sold: the user, 2026-12-20); then the
 * Verified badge (lib/badge.ts), a checklist still to tick for a video on sale since before checklists began
 * (lib/checklists.ts), and our team's check under way, in the words of its page (VerifiedBox in studio/looks/[id]).
 */
export type LookLineKind = "kind" | "tutorial" | "live" | "unset" | "verified" | "checklist" | "checking" | "changes";
export function lookLines(l: StudioLook): { kind: LookLineKind; text: string }[] {
  const lines: { kind: LookLineKind; text: string }[] = [];
  if (!isFullLook(l.kind)) lines.push({ kind: "kind", text: lookKindLabel(l.kind) });
  if (l.sell_tutorial) lines.push({ kind: "tutorial", text: `Tutorial: ${l.price_cents ? formatUsd(l.price_cents) : "no price yet"}` });
  if (l.sell_live) {
    lines.push({ kind: "live", text: `Live: ${l.live_minutes && l.live_price_cents ? `${lengthWords(l.live_minutes)}, ${formatUsd(l.live_price_cents)}` : "no length and price yet"}` });
  }
  if (!l.sell_tutorial && !l.sell_live) lines.push({ kind: "unset", text: "Not set up yet" });
  if (l.status === "published" && l.badge) lines.push({ kind: "verified", text: "Verified" });
  if (l.status === "published" && l.sell_tutorial && !l.ticked) lines.push({ kind: "checklist", text: "Tick the checklist for your video" });
  if (l.status === "published" && !l.badge && (l.checking === "waiting" || l.checking === "pending")) lines.push({ kind: "checking", text: "With our team for its check" });
  if (l.status === "published" && !l.badge && l.checking === "changes") lines.push({ kind: "changes", text: "What to change for the Verified badge" });
  return lines;
}

/** "January 12", in the artist's own time zone. */
export const dayIn = (iso: string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "long", day: "numeric" }).format(new Date(iso));

/** "“Glow”, “Soft glam” and “Bold brow”". */
const titles = (looks: { title: string }[]) => {
  const t = looks.map((l) => `“${l.title}”`);
  return t.length < 2 ? t.join("") : `${t.slice(0, -1).join(", ")} and ${t[t.length - 1]}`;
};

/**
 * Where the artist stands with look spots (lib/look-spots.ts; the user, 2026-12-15: "the looks should have 3 maximum free
 * (tutorials and live sessions combined)"), in the words of the Looks page's Look spots box: how many they use and have
 * room for, and what renews when, only while something does (the user, 2026-12-19: "simplify it greatly, condense the
 * information greatly with the important things still there").
 */
export async function spotSummary(userId: string, tz: string) {
  const s = await spotsOf(userId);
  const card = await usableCard(userId);
  // A card saved in the iPhone app isn't charged for look spots until they agree to the website's card agreement (the
  // user approved the card agreement proposal, 2026-12-29): its renewal line doesn't say it's charged to the card.
  const cardForSpots = !!card && coversSpotsAndChecks(card.debit_consent_version);
  const renewal = s.until && s.extra ? await renewalQuote(userId, s.extra) : null;
  const history = await spotHistory(userId);
  // Free for the month running (they had looks above the free ones before look spots began).
  const free = !!s.until && history.some((r) => r.cycle_end === s.until && r.kind === "grace");
  // Above the free ones with no spot: only for a moment, while a month that just ended renews.
  const renewing = !s.owed && !s.until && s.extra > 0;
  // Choosing which looks renew (the user, 2026-12-18): while a month runs and something renews, or they've chosen already.
  const choosing = !s.owed && !!s.until && (s.extra > 0 || s.ending.length > 0);
  // One taught both as a tutorial and live counts as 2 (the user, 2026-12-18): the pans and words count that way.
  const usedFree = Math.min(s.looks, FREE_LOOKS);
  // Room paid for in the iPhone app (an App Store subscription) counts as look spots here (lib/app-spots.ts).
  const spots = s.paid + s.app;
  const usedPaid = Math.min(Math.max(0, s.looks - FREE_LOOKS), spots);
  // Room to publish: drafts are free, one at a time (the user, 2026-12-19), so a look takes its room when it's published.
  const room = s.room
    ? `room for ${s.room} more ${s.room === 1 ? "look" : "looks"}`
    : s.owed
      ? "nothing more can be published until what you owe is paid"
      : s.app
        ? "choose more room in the Blurbule app to publish another"
        : "buy a look spot to publish another";
  const day = s.until ? dayIn(s.until, tz) : null;
  const held = `${s.paid === 1 ? "Your look spot is" : `Your ${s.paid} look spots are`} ${free ? "free" : "paid"} until ${day}`;
  // What renews and when, only while something does (what's owed has its own box).
  const renews = renewing
    ? "Your look spots are renewing now: check back in a few minutes."
    : s.owed || !day
      ? null
      : renewal
        ? `${s.paid ? `${held}. Then` : `On ${day},`} ${looksWords(s.extra)} above ${FREE_LOOKS} ${s.extra === 1 ? "renews" : "renew"} for ` +
          `${formatUsd(renewal.total)}${card && cardForSpots ? `, charged to your card ending ${card.card_last4}` : ""}.`
        : s.paid
          ? `${held}, and nothing renews then${s.ending.length ? ": the looks you keep are all free" : ""}.`
          : null;
  const twoWays = s.twoWays > 0 ? (s.twoWays === 1 ? "1 look is taught both ways, so it counts twice." : `${s.twoWays} looks are taught both ways, so each counts twice.`) : null;
  const ending =
    !s.owed && day && s.ending.length > 0
      ? `${s.ending.length === 1 ? "1 look you chose not to renew is deleted" : `${s.ending.length} looks you chose not to renew are deleted`} on ${day}.`
      : null;
  // A renewal their card couldn't pay: what's hidden, when it's deleted.
  const owed = s.owed
    ? {
        title: card && !cardForSpots ? "Your look spots weren’t paid" : "We couldn’t charge your card for your look spots",
        body:
          (s.hidden.length
            ? `Until it’s paid, ${s.hidden.length === 1 ? "this look is" : "these looks are"} hidden: ${titles(s.hidden)}. ` +
              `If it isn’t paid by ${dayIn(s.owed.cycle_end, tz)}, ${s.hidden.length === 1 ? "it’s" : "they’re"} deleted, and learners ` +
              `who bought or booked ${s.hidden.length === 1 ? "it keep it" : "one keep it"}. `
            : "") + "It’s on your balance meanwhile, so it also comes off your future earnings.",
      }
    : null;
  // Their room paid for in the app: changed there, and the site sells no spots meanwhile (look-spots.buySpots).
  const app = s.app
    ? `Your ${s.app === 1 ? "look spot is" : `${s.app} look spots are`} an App Store subscription. Change or cancel it on the Looks tab in the Blurbule app.`
    : null;
  // The website's Looks page asks for the website's card agreement before a renewal it would charge to such a card.
  const agreeToRenew = !!renewal && !!card && !cardForSpots && !renewing && !s.owed;
  return { s, card, history, renewing, choosing, usedFree, usedPaid, spots, room, day, renews, twoWays, ending, owed, app, agreeToRenew };
}
