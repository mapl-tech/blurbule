import "server-only";
import type { Look } from "@/lib/queries";
import { appChecksGoingThrough, cantCheck, checkQuote, checkedItems, inAppGoingThrough, lookCheckOf } from "@/lib/look-checks";
import { artistCard, usableCard } from "@/lib/payments";
import { coversSpotsAndChecks } from "@/lib/legal";
import { taxLabel } from "@/lib/sales-tax";
import { formatInZone } from "@/lib/zones";

// Where the Verified badge stands for a published tutorial, in its publishing card: worked out once for the site's
// editor (app/studio/looks/[id]) and the iPhone app (api/app/studio/looks/[id]). Awarded, and by whom; with our team;
// what to change and a free check again; or not yet, with our team's check offered (the user, 2026-12-17: the look
// verification, now $1.99, and "Sleekly let artists know that the verification badge puts more confidence in learners to
// purchase their look"; lib/look-checks.ts), its price line by line.

export type VerifiedBox =
  | { state: "awarded"; text: string }
  | { state: "waiting"; lead: string; text: string }
  | { state: "changes"; title: string; checked: string; missed: string[]; note: string | null; again: string; button: string }
  | {
      state: "not";
      lead: string;
      text: string;
      /** Our team's check, one of our artist fees: shown only where paying may be said. */
      offer: null | {
        title: string;
        text: string;
        /** Opened at first: our team checked an earlier video, or they came from the offer on the overview. */
        open: boolean;
        card:
          | { kind: "ready"; quote: { cents: number; taxLabel: string | null; taxCents: number; cardFee: number; total: number }; last4: string; agree: boolean }
          | { kind: "save"; text: string; button: string; href: string };
      };
    };

export async function verifiedBoxOf(look: Look, awarded: boolean, userId: string, tz: string, offerOpen = false): Promise<VerifiedBox> {
  const check = await lookCheckOf(look.id);
  const day = (iso: string | null) => (iso ? formatInZone(iso, tz, { month: "long", day: "numeric" }) : "");
  if (awarded) {
    const byTeam = check?.status === "passed" && check.video_file === look.video_file;
    return {
      state: "awarded",
      text: byTeam
        ? "Our team checked it and found it complete, so it comes first on your page."
        : "A learner who bought it ticked every item on their checklist, with no problem reported, so it comes first on your page.",
    };
  }
  if (check?.status === "waiting" || check?.status === "pending") {
    return {
      state: "waiting",
      lead: "With our team.",
      text:
        check.status === "pending"
          ? "Your payment for its check is going through. Refresh the page in a minute."
          : `${check.checks ? "You asked us to check it again" : "You had it checked"} on ${day(check.asked_at)}. We’ll let you know when it’s done.`,
    };
  }
  if (check?.status === "changes") {
    const missed = checkedItems(check).filter((i) => !i.ticked && i.id !== "else");
    return {
      state: "changes",
      title: "What to change for the Verified badge",
      checked: `Our team checked it on ${day(check.checked_at)}.${missed.length ? " Not met yet:" : ""}`,
      missed: missed.map((i) => i.text),
      note: check.note ? `Our team says: ${check.note}` : null,
      again: "Once you’ve made the changes, ask us to check it again. It’s free.",
      button: "Check it again, free",
    };
  }
  const why = await cantCheck(look);
  // Its check being paid for in the app, not yet confirmed by Apple (the user, 2026-12-30, the money proposal's fix 2):
  // said in place of the card, so it isn't paid for twice.
  if (!why && (await appChecksGoingThrough(userId)).has(look.id)) return { state: "waiting", ...inAppGoingThrough() };
  const card = why ? null : await usableCard(userId);
  const saved = why || card ? null : await artistCard(userId);
  const q = why ? null : await checkQuote(userId);
  const earlier = check?.status === "passed";
  return {
    state: "not",
    lead: "Not Verified yet.",
    text: "It gets the Verified badge once a learner who buys it ticks every item on their checklist, with no problem reported. Verified tutorials come first on your page.",
    offer: q
      ? {
          title: "Or have our team check it now",
          text: `A Verified badge gives learners more confidence to buy your look.${
            earlier ? " Our team’s check was for your earlier video, so this one needs its own." : ""
          } Our team watches your tutorial and ticks a completion checklist. If something needs changing, we’ll tell you what, and check it again for free.`,
          // The user's shorter words (2027-01-01); that only our check can give the badge once it's paid for stays in the
          // Terms ("Once an artist has paid for our check, only our check can give it").
          open: earlier || offerOpen,
          card: card
            ? {
                kind: "ready",
                quote: { cents: q.cents, taxLabel: q.tax ? taxLabel(q.tax.province) : null, taxCents: q.tax?.cents ?? 0, cardFee: q.cardFee, total: q.total },
                last4: card.card_last4!,
                // A card saved in the iPhone app: the website's card agreement is asked once in the form (2026-12-29).
                agree: !coversSpotsAndChecks(card.debit_consent_version),
              }
            : {
                kind: "save",
                text: saved ? "Your card on file has expired. Save a new one on your Payouts page to have it checked." : "The check is charged to the card you save on your Payouts page.",
                button: saved ? "Save a new card" : "Save a card",
                href: "/studio/payouts?tab=card",
              },
        }
      : null,
  };
}
