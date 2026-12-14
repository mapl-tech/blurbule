import { FEATURES, type FeatureComparison, type FeatureKey } from "./face";
import { isSkinType, skinTypeInfo } from "./skin-types";

type Option<K extends FeatureKey> = (typeof FEATURES)[K]["options"][number];

/**
 * A gentle tip for each feature where a learner's face differs from an artist's, chosen by the learner's own feature:
 * everyday makeup know-how for fitting a tutorial to their face, worded as a suggestion, never a rule (the user,
 * 2026-12-11: tips should sound like tips, not "compulsory or gospel"). Skin-type tips live with the skin types.
 */
const TIPS: { [K in FeatureKey]: Record<Option<K>, string> } = {
  lidType: {
    "visible crease": "You might like to blend transition colour right into your crease and soften it upwards.",
    hooded: "You might like to take crease colour a little above your natural crease, checking with your eyes open so it stays in view.",
    monolid: "You could build colour up from the lash line in soft layers, checking with your eyes open, and tightline for definition.",
    "deep-set": "You might like to keep lighter or shimmery shades on the lid, with a soft matte shade just above the crease.",
  },
  eyeShape: {
    almond: "Most eye looks suit almond eyes, so you could follow the steps as they are.",
    round: "You could stretch liner and shadow a little outwards at the outer corners for a longer shape, if you like it.",
    narrow: "You might like to keep liner fine along the lashes and add a touch of shimmer to the centre of the lid.",
  },
  eyeTilt: {
    upturned: "You could add a soft touch of shadow under the outer lower lashes to balance the lift.",
    straight: "You could angle any wing slightly upwards for a lifted look, or keep it straight: both work.",
    downturned: "You might like to angle liner and outer-corner shadow upwards and keep the lower outer corner light.",
  },
  eyeSpacing: {
    "close-set": "You might like to keep your inner corners light and bright, with deeper shades towards the outer corners.",
    average: "Most placements suit you, so you could follow the steps as they are.",
    "wide-set": "You could take a little deeper shadow towards your inner corners.",
  },
  noseWidth: {
    narrow: "Nose contour is optional: if the look has some, you could adjust where it sits to suit your nose, or leave it out.",
    medium: "Nose contour is optional: if the look has some, you could adjust where it sits to suit your nose, or leave it out.",
    wide: "Nose contour is optional: if the look has some, you could adjust where it sits to suit your nose, or leave it out.",
  },
  lipFullness: {
    thin: "You could line just on your natural lip line. Lighter or glossy shades add fullness, if that’s what you’re after.",
    medium: "You could follow the lip steps as they are, tracing liner along your own shape.",
    full: "You might like to line along your natural lip line and blot between layers so the colour sits evenly.",
  },
  lipBalance: {
    "fuller top lip": "If you’d like more balance, you could add a touch of gloss to the centre of your bottom lip.",
    balanced: "You could follow the lip steps as they are, tracing liner along your own shape.",
    "fuller bottom lip": "If you’d like more balance, you could define your cupid’s bow with a little liner or highlight.",
  },
  browArch: {
    straight: "You might like to follow your own straight brows rather than drawing in an arch.",
    "soft arch": "You could follow your own soft arch and fill along it.",
    "high arch": "You could fill along your natural arch and keep the tail soft.",
  },
  faceShape: {
    oval: "Most blush and contour placements suit an oval face, so you could follow the steps as they are.",
    round: "You might like to place contour just under your cheekbones and sweep blush a little higher, towards your temples.",
    square: "You could soften contour at the corners of your jaw and keep blush on the apples of your cheeks.",
    heart: "You might like to contour at your temples and under your cheekbones, and keep your chin soft.",
    oblong: "You could sweep blush across your cheeks rather than up towards your temples.",
    diamond: "You might like to highlight your forehead and chin, and place blush just below your cheekbones.",
  },
};

/** Different skin tones need different shades more than different techniques. */
const SKIN_TONE_TIP = "Shades are the part to swap: you might like to choose foundation, concealer and powder in your own shade and keep the technique.";

/** The tip for a feature-by-feature row where you and the artist differ, or null when you're the same or haven't said. */
export function featureTip(row: FeatureComparison): string | null {
  if (!row.yours || row.likeness === null || row.likeness === "same") return null;
  if (row.key === "skin") return SKIN_TONE_TIP;
  if (row.key === "skinType") return isSkinType(row.yours) ? skinTypeInfo(row.yours).tip : null;
  return (TIPS[row.key] as Record<string, string>)[row.yours] ?? null;
}
