"use client";

import { SKIN_TYPES, type SkinType } from "@/lib/skin-types";

/** "unsure" is a real answer: someone who doesn't know yet isn't made to guess. */
export type SkinTypeChoice = SkinType | "unsure";

/** Skin type, the American Academy of Dermatology's four, plus "Not sure yet". Styled like the undertone cards beside it. */
export function SkinTypePicker({ value, onChange }: { value: SkinTypeChoice | null; onChange: (v: SkinTypeChoice) => void }) {
  const options: { value: SkinTypeChoice; label: string; hint: string }[] = [
    ...SKIN_TYPES.map((t) => ({ value: t.value, label: t.label, hint: t.hint })),
    { value: "unsure", label: "Not sure yet", hint: "No problem. You can add it later from your profile." },
  ];
  return (
    <fieldset>
      <legend className="field-label">Skin type</legend>
      <p className="field-hint mt-0 mb-4">How does your skin feel by midday, before any makeup? It changes which formulas sit best on you.</p>
      <div className="@container">
        <div className="grid grid-cols-1 gap-2 @lg:grid-cols-2">
          {options.map((o) => (
            <label
              key={o.value}
              className="card flex cursor-pointer gap-3 p-4 has-[:checked]:border-berry has-[:checked]:bg-berry-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-berry"
            >
              <input
                type="radio"
                name="skinType"
                value={o.value}
                checked={value === o.value}
                onChange={() => onChange(o.value)}
                className="mt-1 size-5 shrink-0 accent-[var(--berry)]"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{o.label}</span>
                <span className="block text-label text-ink-2">{o.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
    </fieldset>
  );
}
