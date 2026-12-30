import { shadesName } from "./face";
import type { SkinPhoto, SkinReading } from "./faceScan";

// What the skin step says under the photo: what the whole face reads as, what one spot reads as, or why there's no face
// to read. Used by the site's face profile steps (components/SkinSpotPhoto.tsx) and, built into its face reader, by the
// iPhone app (ios/Tools/face-assets.mjs), so both say the same thing about the same photo.

export type SpotNote = { tone: "working" | "ok" | "warn" | "error"; text: string };

/** How far (CIELAB L*) a spot can stray from the whole face before it's likely catching the light or in shadow. */
const STRAY = 9;

/** What the whole face reads as, and how to read one spot instead. */
export function wholeFaceNote(read: SkinReading): SpotNote {
  return {
    tone: "ok",
    text: `Your whole face places you on ${shadesName(read.shades)}. To read one spot instead, tap your cheek or jaw, or move the ring.`,
  };
}

/** What one spot reads as, and whether, against the whole face, it's likely catching the light or in shadow. */
export function spotNote(read: SkinReading, photo: SkinPhoto): SpotNote {
  const face = photo.face.ok ? photo.face.reading : null;
  const lighter = face && read.L - face.L > STRAY;
  const deeper = face && face.L - read.L > STRAY;
  return {
    tone: lighter || deeper ? "warn" : "ok",
    text:
      `This spot places you on ${shadesName(read.shades)}.` +
      (lighter ? " It’s much lighter than the rest of your face, so it may be catching the light." : "") +
      (deeper ? " It’s much deeper than the rest of your face, so it may be in shadow." : ""),
  };
}

/** Why the whole face couldn't be read, and what to do instead. */
export function noFaceNote(reason: "no_face" | "multiple_faces" | "load_failed"): SpotNote {
  return {
    tone: "warn",
    text:
      reason === "multiple_faces"
        ? "There’s more than one face in this photo. Tap your own cheek or jaw to read your skin."
        : reason === "load_failed"
          ? "The face reader didn’t load, so tap your cheek or jaw to read your skin."
          : "We couldn’t find a face in this photo. Tap your cheek or jaw to read your skin.",
  };
}
