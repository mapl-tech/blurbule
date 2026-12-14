// What people agree to, shared by the pages that ask (sign-up, the face scan, unlocking a tutorial), the Privacy Policy
// and Terms pages, and the jobs that keep the promises. Change the wording of the face-scan consent and its version
// changes too, so every agreement on record can be matched to the words agreed to.

/** You must be this old to have an account. */
export const MIN_AGE = 18;

/** Face data is kept while someone uses Blurbule, and deleted after this many years without a logged-in visit. */
export const FACE_DATA_YEARS = 2;

/** The date of the card agreement's wording below, with a letter when it changed again the same day. */
export const DEBIT_CONSENT_VERSION = "2026-12-12b";

/** The date of the cancellation rules a learner ticks as they book a live session (SlotPicker), kept with the booking. */
export const CANCEL_POLICY_VERSION = "2026-12-13"; // a learner who can't make it within 24 hours, or doesn't join, gets a recording (2026-12-12b: the fee as a percentage)

/**
 * What an artist agrees to when they save their card (the user, 2026-12-12: "artists must save a card", charged "at
 * once", the rest "off their next payments"), in their own voice, beside the card form.
 */
export const DEBIT_CONSENT_TEXT =
  "I agree that Blurbule can charge this card for anything I owe it: a cancellation fee when I cancel a live session, a no-show fee when I don’t join one, the card fee of a refund that was my fault, or what a bank dispute that was my fault cost, with the card payment’s own fee added. Anything the card doesn’t cover comes off my future earnings.";

/** The date of the face-scan consent wording below, with a letter when it changed again the same day. */
export const FACE_CONSENT_VERSION = "2026-12-11c";

/** The face-scan consent, in the person's own voice, for the box they tick before choosing photos. */
export function faceConsentText(mode: "learner" | "expert") {
  const keep = `I agree to Blurbule measuring my face from my photo, on this device, and keeping my photo, measurements, skin tone, undertone and features to match me with ${mode === "expert" ? "learners" : "artists"}.`;
  const who =
    mode === "expert"
      ? "My skin tone, undertone and features are shown on my profile and next to my looks. My photo and measurements stay private: learners never see them, and only a few Blurbule staff can open them, when their work needs it."
      : "My photo and face data stay private: artists and other learners never see them, and only a few Blurbule staff can open them, when their work needs it.";
  const end = `Blurbule never sells my face data or uses it to identify me. I can delete it at any time, and it's deleted ${FACE_DATA_YEARS} years after my last visit.`;
  return `${keep} ${who} ${end}`;
}
