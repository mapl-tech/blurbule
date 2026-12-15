// What people agree to, shared by the pages that ask (sign-up, the face scan, unlocking a tutorial), the Privacy Policy
// and Terms pages, and the jobs that keep the promises. Change the wording of the face-scan consent and its version
// changes too, so every agreement on record can be matched to the words agreed to.

/** You must be this old to have an account. */
export const MIN_AGE = 18;

/** Face data is kept while someone uses Blurbule, and deleted after this many years without a logged-in visit. */
export const FACE_DATA_YEARS = 2;

/** The date of the card agreement's wording below, with a letter when it changed again the same day. */
export const DEBIT_CONSENT_VERSION = "2026-12-15"; // repaying a share refunded after its payout; the card kept 120 days after deleting

/** The date of the cancellation rules a learner ticks as they book a live session (SlotPicker), kept with the booking. */
export const CANCEL_POLICY_VERSION = "2026-12-15"; // neither joining, or the learner away and the artist not joining: back less the fees (2026-12-13: a learner who can't make it within 24 hours, or doesn't join, gets a recording; 2026-12-12b: the fee as a percentage)

/**
 * What an artist agrees to when they save their card (the user, 2026-12-12: "artists must save a card", charged "at
 * once", the rest "off their next payments"), in their own voice, beside the card form.
 */
export const DEBIT_CONSENT_TEXT =
  "I agree that Blurbule can charge this card for anything I owe it: a cancellation fee when I cancel a live session, a no-show fee when I don’t join one, the card fee of a refund that was my fault, what was sent to me for a sale refunded after I was paid when the refund was my fault, or what a bank dispute that was my fault cost, with the card payment’s own fee added. Anything the card doesn’t cover comes off my future earnings. If I delete my artist profile, Blurbule keeps the card with Stripe for 120 days, for a bank dispute that comes in late, then removes it.";

/**
 * The date of the face-scan consent wording below, with a letter when it changed again the same day. 2026-12-14: the
 * wording for one photo used by both profiles was added; the learner and artist wordings are as they were.
 */
export const FACE_CONSENT_VERSION = "2026-12-14";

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
      ? "My skin tone, undertone and features are shown on my artist profile and next to my looks. My photo and measurements stay private: artists and learners never see them, and only a few Blurbule staff can open them, when their work needs it."
      : use === "expert"
        ? "My skin tone, undertone and features are shown on my profile and next to my looks. My photo and measurements stay private: learners never see them, and only a few Blurbule staff can open them, when their work needs it."
        : "My photo and face data stay private: artists and other learners never see them, and only a few Blurbule staff can open them, when their work needs it.";
  return `${keep} ${who} ${faceConsentEnd}`;
}

/**
 * The consent for someone adding their second profile: the photo they already took is used for it too, so nothing is
 * measured again (lib/queries.ts shareFace). `to`: the profile it's now also for.
 */
export function faceShareText(to: "learner" | "expert") {
  const use =
    to === "expert"
      ? "I agree to Blurbule using my face photo, measurements, skin tone, undertone and features to match me with learners too. My skin tone, undertone and features are shown on my artist profile and next to my looks. My photo and measurements stay private: learners never see them, and only a few Blurbule staff can open them, when their work needs it."
      : "I agree to Blurbule using my face photo, measurements, skin tone, undertone and features to find my matches as a learner too. My photo and measurements stay private: artists and other learners never see them, and only a few Blurbule staff can open them, when their work needs it.";
  return `${use} ${faceConsentEnd}`;
}
