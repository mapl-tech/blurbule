// What people agree to, shared by the pages that ask (sign-up, the face scan, unlocking a tutorial), the Privacy Policy
// and Terms pages, and the jobs that keep the promises. Change the wording of the face-scan consent and its version
// changes too, so every agreement on record can be matched to the words agreed to.

/** You must be this old to have an account. */
export const MIN_AGE = 18;

/** Face data is kept while someone uses Blurbule, and deleted after this many years without a logged-in visit. */
export const FACE_DATA_YEARS = 2;

/** The date of the card agreement's wording below, with a letter when it changed again the same day. */
export const DEBIT_CONSENT_VERSION = "2026-12-30"; // 2026-12-30: no prices, in the user's own shorter wording ("recurring monthly at the price shown, until I stop them" and "the team checks I ask for"), with the card processing fee and taxes sentence kept (the user, 2026-12-30: "yes"); it covers the same charges as before, so cards saved under earlier wordings stay agreed. 2026-12-29: "from $1.29 a month, at the price shown when I add them" for the look spots, and "team checks" as the rest of the site calls them (the user approved the card agreement proposal, 2026-12-29: previews/2026-12-29-card-agreement). 2026-12-24: look spots $1.29 (bundles $3.63, $5.71, $10.39) and checks $2.59, 30% added to everything bought (the user, 2026-12-24). 2026-12-20: much shorter (the user, 2026-12-20: "make this much simpler but contain necessary info. remember there is info all through the site and in terms as well"): the look spots' and checks' prices in short, then anything owed as the Terms of Service list it (the bundles, what counts, the free re-check, each live-session case and the 120 days are all there). 2026-12-19b: look spots are $0.99, with their bundles (the user, 2026-12-19: "make each extra look spot 99c not 25c"), and only published looks count (the user, 2026-12-19: "the draft should not take up a look spot"). 2026-12-19: look spot bundles (the user, 2026-12-19). 2026-12-18b: look spots are a month, not 28 days, and a look taught both ways counts as 2 (the user, 2026-12-18), and the no-show fee is for a session the learner joins (as the code always had it; cancel-policy audit). 2026-12-18: re-checks after changes our team asks for are free, and an early cancel's charge adds processing fees (what charging the card costs), as the code always charged. 2026-12-17c: the check is $1.99, not $2.50 (the user, 2026-12-17). b: our team's check of a tutorial, when the artist asks for one (the user, 2026-12-17); the card needed to publish and teach live, look spots, each live-session case named, no percentages (2026-12-15: repaying a share refunded after its payout; the card kept 120 days after deleting)

/**
 * The date of the card agreement on pages the iPhone app opens (DEBIT_CONSENT_APP_TEXT), after "app-", so a card saved
 * under it is told apart from one saved on the website (coversSpotsAndChecks).
 */
export const DEBIT_CONSENT_APP_VERSION = "app-2026-12-29";

/** The date of the cancellation rules a learner ticks as they book a live session (SlotPicker), kept with the booking. */
export const CANCEL_POLICY_VERSION = "2026-12-24"; // 2026-12-24: the fees as shares of the price learners see, which has a third added to the artist's: cancelling early, or neither joining, costs 7.5% of it (10% of the artist's price), and within 24 hours 15% (20% of the artist's), each with the card processing fee and the taxes on them (the user, 2026-12-24). 2026-12-19b: within 24 hours, a learner can have it recorded (no refund) or cancel for 20% of the price, the card processing fee and the taxes on them, the platform fee refunded (the user, 2026-12-19). 2026-12-19: a learner cancelling more than 24 hours before loses only the platform fee, the card processing fee and the taxes on them, no longer 20% of the price as well (the user, 2026-12-19). 2026-12-18b: "the card processing fee", as the other rules say it (wording only; cancel-policy audit). 2026-12-18: the full refund when the artist doesn't join is only when the learner joins, as the rules of 2026-12-15 and the code have it. 2026-12-17: the owner's wording, and the rules of 2026-12-16: a learner can cancel within 24 hours for a recording, no refund; an artist who cancels refunds the learner in full (2026-12-15b: the learner's 10% platform fee in the cancellation fee, and no recording counting as neither joining (2026-12-15: neither joining, or the learner away and the artist not joining: back less the fees (2026-12-13: a learner who can't make it within 24 hours, or doesn't join, gets a recording; 2026-12-12b: the fee as a percentage)

/**
 * What an artist agrees to when they save their card (the user, 2026-12-12: "artists must save a card", charged "at
 * once", the rest "off their next payments"), in their own voice, beside the card form. Short since 2026-12-20 (the user:
 * "make this much simpler but contain necessary info. remember there is info all through the site and in terms as
 * well"): what the card is charged for, how often or when, what's added, and what happens when it can't be charged; every case of what an artist can owe is in the Terms of Service (content/terms.md, Artist payouts),
 * which "Terms of Service" links to beside the card form (components/CardAgreement.tsx). No percentages, country or tax
 * names (2026-12-17, the user's notes). Since 2026-12-29 (the user approved the card agreement proposal): look spots
 * "from" their price, at the price shown when they're added, true for any number and any bundle; "team checks"; and
 * pages the iPhone app opens show DEBIT_CONSENT_APP_TEXT instead. Since 2026-12-30, no prices (the user: "do I have to
 * specify how much the look spots and team checks cost in the agreement box or can it just be kept short as they will
 * see the price at checkout anyway?", then their own wording, approved with "at the price shown" and the card fee
 * sentence): the price, the card processing fee, the taxes and the total show beside Pay every time, the renewal terms
 * under it, and the reminder 3 days before each renewal says the amount.
 */
export const DEBIT_CONSENT_TEXT =
  "I agree that Blurbule can charge this card for my look spots (recurring monthly at the price shown, until I stop them), the team checks I ask for, and anything I owe Blurbule under the Terms of Service, such as a fee when I cancel or miss a live session, or the cost of a refund or bank dispute that was my fault. The card processing fee and any applicable taxes are added to each charge. If the card can’t be charged, what I owe comes off my future earnings.";

/**
 * The card agreement on pages the iPhone app opens (the user approved the card agreement proposal, 2026-12-29): the same
 * sentence without the look spots and team checks, which the app sells through Apple (App Review Guidelines 3.1.1(a) and
 * 3.1.3), so a page it opens never asks to charge a card for them. Live sessions' fees, refunds and disputes stay
 * (3.1.3(d)).
 */
export const DEBIT_CONSENT_APP_TEXT =
  "I agree that Blurbule can charge this card for anything I owe Blurbule under the Terms of Service, such as a fee when I cancel or miss a live session, or the cost of a refund or bank dispute that was my fault. The card processing fee and any applicable taxes are added to each charge. If the card can’t be charged, what I owe comes off my future earnings.";

/**
 * Whether a card's agreement (expert_profiles.debit_consent_version) covers look spots and team checks: every website
 * wording does, and so do cards saved before the version was kept; the app's ("app-…") covers only what's owed, so the
 * website asks for its own once before it charges such a card for look spots or a team check (the user approved the
 * card agreement proposal, 2026-12-29).
 */
export const coversSpotsAndChecks = (version: string | null | undefined) => !version?.startsWith("app-");

/** Under the card agreement box (components/CardAgreement.tsx) left unticked: what the card was about to be used for. */
export const tickToUseCardFor = (what: string) => `Tick the box to use this card for ${what}.`;

/**
 * The date of the face-scan consent wording below, with a letter when it changed again the same day. 2026-12-14: the
 * wording for one photo used by both profiles was added; the learner and artist wordings are as they were. 2026-12-17:
 * the line about a few Blurbule staff opening the photo left the boxes (the user); the Privacy Policy still says who can.
 */
export const FACE_CONSENT_VERSION = "2026-12-17";

/**
 * What a face photo is agreed to be used for: matching a learner with artists, matching an artist with learners, or
 * both, for someone with both profiles. They have one photo however many profiles they have (the user, 2026-12-14).
 */
export type FaceUse = "learner" | "expert" | "both";

/** How every face-scan consent ends. */
const faceConsentEnd = `Blurbule never sells my face data or uses it to identify me. I can delete it at any time, and it’s deleted ${FACE_DATA_YEARS} years after my last visit.`;

/** The face-scan consent, in the person's own voice, for the box they tick before their photo is used. */
export function faceConsentText(use: FaceUse) {
  const keep = `I agree to Blurbule measuring my face from my photo, on this device, and keeping my photo, measurements, skin tone, undertone and features to match me with ${use === "both" ? "artists, and with learners for my artist profile" : use === "expert" ? "learners" : "artists"}.`;
  const who =
    use === "both"
      ? "My skin tone, undertone and features are shown on my artist profile and next to my looks. My photo and measurements stay private: artists and learners never see them."
      : use === "expert"
        ? "My skin tone, undertone and features are shown on my profile and next to my looks. My photo and measurements stay private: learners never see them."
        : "My photo and face data stay private: artists and other learners never see them.";
  return `${keep} ${who} ${faceConsentEnd}`;
}

/**
 * The consent for someone adding their second profile: the photo they already took is used for it too, so nothing is
 * measured again (lib/queries.ts shareFace). `to`: the profile it's now also for.
 */
export function faceShareText(to: "learner" | "expert") {
  const use =
    to === "expert"
      ? "I agree to Blurbule using my face photo, measurements, skin tone, undertone and features to match me with learners too. My skin tone, undertone and features are shown on my artist profile and next to my looks. My photo and measurements stay private: learners never see them."
      : "I agree to Blurbule using my face photo, measurements, skin tone, undertone and features to find my matches as a learner too. My photo and measurements stay private: artists and other learners never see them.";
  return `${use} ${faceConsentEnd}`;
}
