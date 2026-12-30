import { hasSide, profileSide, type User } from "@/lib/auth";
import type { Side } from "@/lib/sides";
import { FEATURE_HELP } from "@/lib/feature-help";
import { FEATURES, FEATURE_KEYS, MANUAL_FEATURES, SKIN_DEPTHS, UNDERTONES, UNDERTONE_UNSURE } from "@/lib/face";
import { FACE_CONSENT_VERSION, faceConsentText, faceShareText } from "@/lib/legal";
import { faceAnswers, getFaceProfile } from "@/lib/queries";
import { SKIN_TYPES } from "@/lib/skin-types";
import { cap } from "@/lib/text";

// The iPhone app's face profile steps: the same steps as the site's /start (a learner) and /studio/onboarding (someone
// who only teaches), with the site's own words and choices, so the app never keeps its own copy of them. The words are
// the site's, word for word: e2e/app-face-setup checks each one is still in the site's components, so a change there
// shows up here. The app reads the photo with the site's own reader (ios/Tools/face-assets.mjs) and saves through the
// same code as the site (lib/face-save.ts).

type Mode = "learner" | "expert";

/** The words on each step, for a learner or an artist (components/FaceProfileWizard.tsx and the pickers it uses). */
function words(mode: Mode) {
  const expert = mode === "expert";
  return {
    progress: { step: "Step {n} of {total}" },
    photos: {
      title: expert ? "Start with a bare canvas" : "One selfie, zero makeup",
      intro: expert
        ? "Only for matching you with learners. They never see it."
        : "That’s all it takes to find your matches.",
      // components/PhotoSlot.tsx
      tips: [
        "Look straight at the camera, no makeup.",
        "Face a window for your true skin tone.",
        "Hair back, glasses off.",
      ],
      take: "Take a photo",
      takeAgain: "Take a new photo",
      upload: "Upload a photo",
      uploadAgain: "Upload a new one",
      cameraTip: "Face a window and fit your face in the outline.",
      photoLabel: "Your photo",
      reading: "Reading your photo…",
      finding: "Finding your features…",
      found: "Great shot. Features found.",
      unavailable: "Feature scan unavailable. You can still choose your features yourself.",
      unreadable: "We couldn’t open that image. Try a JPG or PNG.",
      manyFaces: "We see more than one face. Use a photo with only you in it.",
      noFace: "We couldn’t find a face. Use a clear, well-lit photo, facing the camera.",
      turned: "Your head is turned. Face the camera straight on.",
      consentNudge: "Tick this box first. Nothing is measured until you agree.",
      privacyLink: "How we handle face data",
      needConsent: "Tick the box to agree to how your photo is used, then add it.",
      cantUse: "This photo can’t be used. Take or upload another, facing the camera straight on.",
      needPhoto: "Add your photo to continue.",
    },
    features: {
      title: "Did we get you right?",
      intro: expert
        ? "Change anything that’s off. Your answers decide which learners you match."
        : "Change anything that doesn’t look right. We match on what you choose.",
      // components/FeaturePicker.tsx and ChoiceGroup.tsx
      manual: "Your call: photos can’t show this reliably.",
      fromPhoto: "From your photo",
      stillToChoose: "Still to choose:",
      done: "Change anything that’s off, then continue.",
      allChosen: "All {total} chosen",
      chosen: "{done} of {total} chosen",
      choose: "Choose one",
      chooseOne: "Choose one to continue",
      explain: "Tap an option to see what it means.",
      later: expert ? null : "You can change these later in your face profile.",
      gap: "Choose your {list} to continue.",
    },
    tone: {
      title: "Let’s talk skin",
      intro: expert
        ? "Skin tone counts most: it’s how learners with your shade find you."
        : "Skin tone counts most in your matches. Skin type helps us show formulas that suit you.",
      // components/SkinTonePicker.tsx
      shadeLegend: "Skin tone",
      shadeHint: "Or pick the shade closest to your jawline in daylight. Between two? Choose both.",
      shadeRule: "You can choose one shade, or two side by side. One always stays chosen.",
      photoKept: "Your photo places you on {shades}. Keep {it} if that looks right, or choose again: light and cameras shift colour.",
      photoChanged: "Your photo reads as {shades}. Light and cameras shift colour, so trust your own eye.",
      wholeFace: "Read my whole face",
      undertoneLegend: "Undertone",
      undertoneIntro: "Does your skin lean warm, cool, neutral or olive?",
      // components/SkinTypePicker.tsx
      skinTypeLegend: "Skin type",
      skinTypeIntro: "How does your skin feel by midday, before makeup?",
      // What's still to choose, as components/FaceProfileWizard.tsx names it.
      gapNames: { shades: "skin tone", undertone: "undertone", skinType: "skin type" },
      gapSkinType: "Choose your skin type, or “Not sure yet”, to continue.",
      gapUndertone: "Choose your undertone, or “Not sure”, to continue.",
      gap: "Choose your {list} to continue.",
      gapNotSure: " “Not sure” is one of the choices for each.",
    },
    buttons: {
      next: "Continue",
      back: "Back",
      saving: "Saving…",
      // An artist's next page is their studio; a learner's is their matches.
      save: expert ? "Save and continue" : "See my matches",
    },
    saveFailed: "Your profile wasn’t saved. Try again in a moment.",
  };
}

/** The words for using the photo an artist already took to find matches too (components/ShareFace.tsx, to learner). */
/** components/ShareFace.tsx's words, for the profile the photo is shared to. */
const shareWords = (to: Side) =>
  to === "artist"
    ? {
        title: "Your face photo, for teaching too",
        intro: "Your learner photo can match you with learners too. Just agree to how it’s used.",
        caption: "Your face photo, from your learner profile. Learners and other artists never see it.",
        photoLabel: "Your face photo",
        consent: faceShareText("expert"),
        privacyLink: "How we handle face data",
        use: "Use my photo and continue",
        retake: "Take a new photo instead",
        footnote: "A new photo replaces the one on your learner profile too, so you always have just one.",
      }
    : {
        title: "Your face photo, for learning too",
        intro: "Your artist photo can find your matches too. Just agree to how it’s used.",
        caption: "Your face photo, from your artist profile. Artists and other learners never see it.",
        photoLabel: "Your face photo",
        consent: faceShareText("learner"),
        privacyLink: "How we handle face data",
        use: "Use my photo and see my matches",
        retake: "Take a new photo instead",
        footnote: "A new photo replaces the one on your artist profile too, so you always have just one.",
      };

/** Every choice on the steps, with what it means, from the site's own lists. */
function vocabulary() {
  return {
    features: FEATURE_KEYS.map((key) => ({
      key,
      label: FEATURES[key].label,
      // The site asks for these without a suggestion: a photo can't show them reliably.
      manual: MANUAL_FEATURES.includes(key),
      options: (FEATURES[key].options as readonly string[]).map((value) => ({ value, label: cap(value), help: FEATURE_HELP[key][value] ?? "" })),
    })),
    shades: SKIN_DEPTHS.map((d) => ({ depth: d.depth, name: d.name, named: d.named, hex: d.hex })),
    undertones: [
      ...UNDERTONES.map((u) => ({ value: u.value, label: u.label, hint: u.hint })),
      { value: UNDERTONE_UNSURE, label: "Not sure", hint: "No problem! It won’t affect your matches, and you can add it later." },
    ],
    skinTypes: [
      ...SKIN_TYPES.map((t) => ({ value: t.value, label: t.label, hint: t.hint })),
      { value: "unsure", label: "Not sure yet", hint: "No problem. You can add it later from your profile." },
    ],
  };
}

/**
 * What the app shows when someone sets up their face profile: the steps (with their answers so far when they're taking a
 * new photo), the page that uses the photo an artist already took, or nothing to do when their profile is there and
 * they haven't asked to retake it. As the site decides on /start and /studio/onboarding.
 */
export async function faceSetUpPlan(user: User, retake: boolean, asked: string | null = null) {
  // As the site's save answers someone on neither side (lib/face-save.ts).
  if (!user.learns && !user.teaches) return { kind: "noSide" as const, error: "Start learning or teaching first, then add your photo." };
  // The side the app asks for (its artist portal asks for the artist profile, as the site's /studio/onboarding), if
  // they're on it; else the one their face profile is for.
  const side: Side = (asked === "learner" || asked === "artist") && hasSide(user, asked) ? asked : profileSide(user);
  const mode: Mode = side === "artist" ? "expert" : "learner";
  const existing = await getFaceProfile(user.id, side);
  if (existing && !retake) return { kind: "done" as const, side };
  // Someone on both sides takes one photo for both profiles, and agrees to both uses.
  const both = side === "learner" ? user.teaches : user.learns;
  // A second profile: the photo they took for the other one is the one for this too, once they agree (ShareFace).
  const other = both && !existing ? await getFaceProfile(user.id, side === "artist" ? "learner" : "artist") : undefined;
  if (other && !retake) {
    return {
      kind: "share" as const,
      side,
      photo: other.photo_front ? `/api/media/${other.photo_front}` : null,
      words: shareWords(side),
      privacy: "/privacy#biometric-data",
    };
  }
  const otherName = side === "learner" ? "artist" : "learner";
  return {
    kind: "steps" as const,
    side,
    mode,
    both,
    for: both ? "learner,artist" : side,
    consent: { text: faceConsentText(both ? "both" : mode), version: FACE_CONSENT_VERSION },
    privacy: "/privacy#biometric-data",
    note: both
      ? existing || other
        ? `You have one face photo for both your profiles, so a new one replaces it on your ${otherName} profile too.`
        : "This one photo is for both your learner and artist profiles, so you won’t need another."
      : null,
    initial: existing ? faceAnswers(existing) : other ? faceAnswers(other) : null,
    words: words(mode),
    vocabulary: vocabulary(),
  };
}
