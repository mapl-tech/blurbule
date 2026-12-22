import { FEATURES, matchScore, type FaceProfileForMatch, type FeatureKey } from "./face";

// The made-up learner on an artist's own page (the user, 2026-12-17): the artist sees their page as learners do, with a
// match, a feature-by-feature comparison and tips, without a real learner's face. Worked out from the artist's own face
// each time the page is drawn, and never saved anywhere.

/** Plainly a sample: the page calls them a made-up learner wherever the name shows. */
export const SAMPLE_LEARNER_NAME = "Jordan";

/** The match the sample lands on: close, like a learner who'd meet the artist near the top of their deck. */
const AIM = { low: 85, high: 90 };

/** The features changed one at a time, those that count least first, until the match lands within AIM. */
const ORDER: FeatureKey[] = ["noseWidth", "lipBalance", "browArch", "eyeSpacing", "lipFullness", "faceShape", "eyeTilt", "eyeShape"];

/** The next option along, or the one before it at the end of the list. */
function neighbour(key: FeatureKey, value: string): string {
  const options = FEATURES[key].options as readonly string[];
  const i = options.indexOf(value);
  return i < 0 ? options[0] : (options[i + 1] ?? options[i - 1]);
}

/**
 * A learner who shares the artist's skin tone, undertone and skin type and most of their features, with a few changed
 * so the match comes out between 85% and 90% (lib/face.ts matchScore). The same artist always gets the same sample.
 */
export function sampleLearner(artist: FaceProfileForMatch): { name: string; profile: FaceProfileForMatch } {
  const profile: FaceProfileForMatch = {
    shades: [...artist.shades],
    undertone: artist.undertone,
    skinType: artist.skinType ?? null,
    features: { ...artist.features },
    measurements: null,
  };
  const score = () => matchScore(profile, artist).score;
  for (const key of ORDER) {
    if (score() <= AIM.high) break;
    const was = profile.features[key];
    if (!was) continue;
    profile.features[key] = neighbour(key, was);
    // Too far: put it back and try the next feature.
    if (score() < AIM.low) profile.features[key] = was;
  }
  return { name: SAMPLE_LEARNER_NAME, profile };
}
