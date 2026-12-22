import type { FeatureKey } from "./face";

/**
 * What each feature option means, in a sentence: shown when someone points at or tabs to an option, read out with it,
 * and shown under the group once it's chosen (the user, 2026-12-20: "a popup that explains what the option is with a
 * picture"). The standard definitions, worded to agree with how the photo reading sorts faces (lib/faceScan.ts): eye
 * spacing against one eye's width, nose width against the gap between the inner eye corners, lips against the mouth's
 * width, tilt by the outer corners against the inner ones.
 */
export const FEATURE_HELP: Record<FeatureKey, Record<string, string>> = {
  faceShape: {
    oval: "A little longer than it is wide, with your forehead slightly wider than your jaw and a softly rounded chin.",
    round: "About as wide as it is long, with full cheeks and a soft, rounded jaw.",
    square: "About as wide as it is long, with a strong, angular jaw about as wide as your forehead.",
    heart: "Widest across your forehead, narrowing to a slimmer, often pointed chin.",
    oblong: "Clearly longer than it is wide, with your forehead, cheeks and jaw about the same width.",
    diamond: "Widest at your cheekbones, with a narrower forehead and jaw.",
  },
  eyeShape: {
    almond: "Longer than they are tall, tapering gently at both corners.",
    round: "Open and circular, so some white often shows above or below the coloured part of your eye.",
    narrow: "Long and slim, with little height between your upper and lower lids when your eyes are open.",
  },
  lidType: {
    "visible crease": "With eyes open, you can clearly see the lid and its crease.",
    hooded: "A fold of skin covers the crease and part of the lid when your eyes are open.",
    monolid: "No visible crease; the lid is smooth from lashes to brow.",
    "deep-set": "Eyes sit further back, so the brow bone casts a shadow over the lid.",
  },
  eyeTilt: {
    upturned: "Your outer corners sit higher than your inner corners.",
    straight: "Your inner and outer corners sit at about the same height.",
    downturned: "Your outer corners sit lower than your inner corners.",
  },
  eyeSpacing: {
    "close-set": "The gap between your eyes is narrower than one eye.",
    average: "The gap between your eyes is about the width of one eye.",
    "wide-set": "The gap between your eyes is wider than one eye.",
  },
  noseWidth: {
    narrow: "Your nose is narrower than the gap between your inner eye corners.",
    medium: "Your nose is about as wide as the gap between your inner eye corners.",
    wide: "Your nose is wider than the gap between your inner eye corners.",
  },
  lipFullness: {
    thin: "Your lips are slim from top to bottom for the width of your mouth.",
    medium: "Your lips are neither especially slim nor especially full for the width of your mouth.",
    full: "Your lips are plump, with plenty of height for the width of your mouth.",
  },
  lipBalance: {
    "fuller top lip": "Your top lip is as full as your bottom lip, or fuller.",
    balanced: "Your bottom lip is a little fuller than your top lip.",
    "fuller bottom lip": "Your bottom lip is much fuller than your top lip.",
  },
  browArch: {
    straight: "Your brows run fairly flat, with little or no peak.",
    "soft arch": "Your brows rise gently to a soft, rounded peak.",
    "high arch": "Your brows rise to a clear, high peak before the tail.",
  },
};
