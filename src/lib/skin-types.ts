/**
 * Skin types as the American Academy of Dermatology sorts them: normal, dry, oily and combination, by how much oil the
 * skin makes, and sensitive, which any of the four can also be (so it's asked separately). Each type comes with a tip
 * for how makeup goes on, worded as a suggestion, never a rule. Sources:
 *   https://www.aad.org/public/everyday-care/skin-care-basics/care/skin-care-tips-dermatologists-use (the five types)
 *   https://health.clevelandclinic.org/understanding-skin-types (what each feels like; the 30-minute check)
 *   https://www.aad.org/public/everyday-care/skin-care-secrets/prevent-skin-problems/test-skin-care-products (testing)
 */
export const SKIN_TYPES = [
  {
    value: "normal",
    label: "Normal",
    hint: "Comfortable all day: not shiny, not tight.",
    tip: "Most formulas should suit you, so go with whichever finish you like best: matte, satin or dewy.",
  },
  {
    value: "dry",
    label: "Dry",
    hint: "Feels tight, and can flake or look dull.",
    tip: "You might like to moisturise first and try a hydrating primer. Creams and liquids often sit better on dry skin than powders, so you could set just the places that need it.",
  },
  {
    value: "oily",
    label: "Oily",
    hint: "Shiny all over by midday, and pores look bigger.",
    tip: "You might like to start with an oil-free or mattifying primer, try oil-free, long-wear formulas and set the shiny areas with a little powder. Blotting papers can lift shine without moving your makeup.",
  },
  {
    value: "combination",
    label: "Combination",
    hint: "Shiny across your forehead, nose and chin, with normal or dry cheeks.",
    tip: "You could treat the two zones differently: mattify and set your forehead, nose and chin, and keep your cheeks hydrated.",
  },
] as const;

export type SkinType = (typeof SKIN_TYPES)[number]["value"];

export const isSkinType = (v: unknown): v is SkinType => SKIN_TYPES.some((t) => t.value === v);

export const skinTypeInfo = (v: SkinType) => SKIN_TYPES.find((t) => t.value === v)!;

/** "oily skin", "combination skin": the type as it reads mid-sentence. */
export const skinTypePhrase = (v: SkinType) => `${v} skin`;


