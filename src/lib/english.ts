// English only (the user, 2026-12-12: "the inputs on the form should be in english as well (scrap the thing about
// translating the site)"). What artists write for learners to read (their bio, look titles, step names, product details
// and captions) is refused when it has letters from another alphabet: Chinese, Arabic, Cyrillic and so on. Accented
// Latin letters (é, ñ, ô) are fine, since brand and shade names use them. Other languages written in Latin letters can't
// be told apart from English here: our team's check catches those.

/** A letter that isn't from the Latin alphabet. */
const OTHER_ALPHABET = /[^\P{L}\p{Script=Latin}]/u;

export const NOT_ENGLISH = "Write this in English.";

/** Whether `text` has letters from an alphabet other than the Latin one. */
export function notInEnglish(text: string | null | undefined) {
  return !!text && OTHER_ALPHABET.test(text.normalize("NFKC"));
}

/** For a form's text field: `.refine(...inEnglish())` refuses text written in another alphabet. */
export function inEnglish() {
  return [(text: string) => !notInEnglish(text), { error: NOT_ENGLISH }] as const;
}
