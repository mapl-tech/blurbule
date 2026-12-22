"use client";

import { SKIN_TYPES, type SkinType } from "@/lib/skin-types";
import { SkinTypeArt } from "./ChoiceArt";
import { ChoiceGroup } from "./ChoiceGroup";

/** "unsure" is a real answer: someone who doesn't know yet isn't made to guess. */
export type SkinTypeChoice = SkinType | "unsure";

/**
 * Skin type, the American Academy of Dermatology's four, plus "Not sure yet", as cards like the undertone's: each with
 * a drawing of where shine or dryness sits, in the person's own shade once it's known, and a popup with it larger.
 */
export function SkinTypePicker({
  value,
  onChange,
  nudged = false,
  depth,
}: {
  value: SkinTypeChoice | null;
  onChange: (v: SkinTypeChoice) => void;
  /** Continue was pressed without a skin type. */
  nudged?: boolean;
  /** The person's shade, to draw the faces in. */
  depth?: number | null;
}) {
  const options: { value: SkinTypeChoice; label: string; hint: string }[] = [
    ...SKIN_TYPES.map((t) => ({ value: t.value, label: t.label, hint: t.hint })),
    { value: "unsure", label: "Not sure yet", hint: "No problem. You can add it later from your profile." },
  ];
  return (
    <ChoiceGroup
      name="skinType"
      legend="Skin type"
      kind="cards"
      nudged={nudged}
      intro="How does your skin feel by midday, before any makeup? It changes which formulas sit best on you."
      choices={options.map((o) => ({
        value: o.value,
        label: o.label,
        hint: o.hint,
        help: o.hint,
        art: <SkinTypeArt type={o.value} depth={depth} />,
      }))}
      value={value}
      onChange={(v) => onChange(v as SkinTypeChoice)}
    />
  );
}
