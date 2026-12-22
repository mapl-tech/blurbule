import type { StaticImageData } from "next/image";
import fair from "@/assets/tones/1.jpg";
import fairLight from "@/assets/tones/2.jpg";
import light from "@/assets/tones/3.jpg";
import lightMedium from "@/assets/tones/4.jpg";
import medium from "@/assets/tones/5.jpg";
import mediumTan from "@/assets/tones/6.jpg";
import tan from "@/assets/tones/7.jpg";
import tanDeep from "@/assets/tones/8.jpg";
import deep from "@/assets/tones/9.jpg";
import veryDeep from "@/assets/tones/10.jpg";

/**
 * One portrait per skin depth step, to show what that shade looks like. Never an artist: many artists share a shade, and
 * no one of them stands for it. Made new for Blurbule on 2026-12-18 (the user: "i want new realistic head
 * shots with the shades we've agreed on"), not cut from anyone's picture: one woman per step of the Monk Skin Tone
 * Scale, bare-faced but moisturized, with natural hair worn loose, facing the camera. The user picked each face from
 * several. All but Light had their exposure changed, as a camera's exposure setting would, so each reads as its own step
 * and the faces from Medium to Deep step evenly: Fair's lifted by a fifth of a stop; Tan's, Tan–deep's and Deep's
 * lowered by about half a stop, Medium–tan's and Very deep's by a sixth, and Fair–light's, Light–medium's and
 * Medium's by a tenth of a stop or less. Fair–light's hair was brought forward over her ears with a photo edit. The
 * skin tone finder places a photo on the scale by how these faces read (lib/face.ts, FACE_L). A version with the same
 * light on every face was tried the same day; the user kept these.
 */
export const TONE_FACES: Partial<Record<number, StaticImageData>> = {
  1: fair,
  2: fairLight,
  3: light,
  4: lightMedium,
  5: medium,
  6: mediumTan,
  7: tan,
  8: tanDeep,
  9: deep,
  10: veryDeep,
};
