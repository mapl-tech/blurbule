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
 * One AI portrait per skin depth step, made to show what that shade looks like. Never an artist: many artists share a
 * shade, and no one of them stands for it. Each was checked against its step by reading the face's skin, the same way
 * the skin tone finder reads a photo.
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
