"use client";

import { SKIN_DEPTHS, UNDERTONES, UNDERTONE_UNSURE, shadesName, skinHex, type UndertoneAnswer } from "@/lib/face";
import { UndertoneArt } from "./ChoiceArt";
import { ChoiceGroup } from "./ChoiceGroup";

/**
 * Choosing a shade: one, or two side by side for someone between them. A shade next to the one chosen joins it, a
 * shade further away starts again from there, and of two chosen, either can be let go. One always stays chosen.
 */
export function toggleShade(value: number[], depth: number): number[] {
  if (value.includes(depth)) return value.length === 2 ? value.filter((v) => v !== depth) : value;
  const keep = value.find((v) => Math.abs(v - depth) === 1);
  return keep === undefined ? [depth] : [keep, depth].sort((a, b) => a - b);
}

/**
 * The ten skin shades as a shade card, Fair to Very deep: five across in two rows in a narrow space, and all ten in one
 * row once the picker has 36rem (a container query, so it fits a side column as well as a page). The six named shades
 * have the larger swatches and the steps between them smaller ones, so the scale reads as named shades with steps
 * between them, quietly; every name is set alike (the user, 2026-12-20: "award winning and not distracting"). Someone
 * between two chooses both, so neighbours always sit together. A chosen shade wears a ring and a tick. A shade a photo
 * placed the person on that they haven't kept carries a small camera; either way it's said in words too.
 */
export function ShadePicker({
  value,
  onChange,
  suggested,
  undertone,
  name = "depth",
  legend = "Skin tone",
  legendClassName = "field-label",
  hint = "Pick the shade closest to your jawline in daylight. Between two? Choose both.",
}: {
  value: number[];
  onChange: (shades: number[]) => void;
  /** The shades a photo placed the person on, marked "from your photo". */
  suggested?: number[] | null;
  /** Paints the swatches in this undertone once it's known. */
  undertone?: UndertoneAnswer | null;
  name?: string;
  legend?: string;
  /** The legend's look: a form's label by default, or a pane's heading. */
  legendClassName?: string;
  hint?: string;
}) {
  // The hint carries the rule (one shade, or two side by side), so it's read out with the group.
  const hintId = `${name}-hint`;
  return (
    <fieldset className="shade-pick" aria-describedby={hintId}>
      <legend className={legendClassName}>{legend}</legend>
      <p id={hintId} className="field-hint mt-0 mb-5">
        {hint}
        <span className="sr-only"> You can choose one shade, or two side by side. One always stays chosen.</span>
      </p>
      <div className="shade-wrap">
        <div className="shade-grid">
          {SKIN_DEPTHS.map((d) => {
            const fromPhoto = !!suggested?.includes(d.depth);
            const chosen = value.includes(d.depth);
            return (
              <label key={d.depth} className={d.named ? "shade-opt" : "shade-opt shade-step"}>
                <input
                  type="checkbox"
                  name={name}
                  value={d.depth}
                  checked={chosen}
                  onChange={() => onChange(toggleShade(value, d.depth))}
                  className="sr-only"
                />
                {/* The hairline is an inset shadow; the ring is a layer of its own that fades in (globals.css). */}
                <span aria-hidden className="shade-dot" style={{ background: skinHex(d.depth, undertone) }}>
                  <span className="shade-tick">
                    <svg viewBox="0 0 20 20">
                      <path d="m5 10.5 3.2 3.2L15 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                  {fromPhoto && !chosen && (
                    <span className="shade-cam">
                      <svg viewBox="0 0 20 20">
                        <path d="M3.5 7.5h3l1.5-2h4l1.5 2h3v8h-13z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
                        <circle cx="10" cy="11.3" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.7" />
                      </svg>
                    </span>
                  )}
                </span>
                <span className="shade-name">
                  {d.name}
                  {fromPhoto && <span className="sr-only">, from your photo</span>}
                </span>
              </label>
            );
          })}
        </div>
      </div>
      {suggested && suggested.length > 0 && (
        <p className="shade-from-photo field-hint mt-5">
          <svg viewBox="0 0 20 20" aria-hidden className="shade-from-photo-icon">
            <path d="M3.5 7.5h3l1.5-2h4l1.5 2h3v8h-13z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
            <circle cx="10" cy="11.3" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.7" />
          </svg>
          <span>
            {suggested.join() === value.join()
              ? `Your photo places you on ${shadesName(suggested)}. Keep ${suggested.length === 2 ? "them" : "it"} if that looks right, or choose again: light and cameras shift colour.`
              : `Your photo reads as ${shadesName(suggested)}. Light and cameras shift colour, so trust your own eye.`}
          </span>
        </p>
      )}
    </fieldset>
  );
}

/**
 * Warm, cool, neutral or olive, each with the everyday test that tells them apart, or "Not sure": cards with a drawing
 * of that test (skin against white paper in daylight, and the cast it shows there), in the person's own shade once
 * it's known, and a popup with it larger (the user, 2026-12-20: "Same for this section").
 */
export function UndertonePicker({
  value,
  onChange,
  depth,
  name = "undertone",
  nudged = false,
}: {
  value: UndertoneAnswer | null;
  onChange: (v: UndertoneAnswer) => void;
  depth?: number | null;
  name?: string;
  /** Continue was pressed without an undertone. */
  nudged?: boolean;
}) {
  const options: { value: UndertoneAnswer; label: string; hint: string }[] = [
    ...UNDERTONES,
    { value: UNDERTONE_UNSURE, label: "Not sure", hint: "That’s fine. It won’t count for or against your matches, and you can add it later from your profile." },
  ];
  return (
    <ChoiceGroup
      name={name}
      legend="Undertone"
      kind="cards"
      nudged={nudged}
      intro="Does your skin lean warm, cool, neutral or olive?"
      choices={options.map((u) => ({
        value: u.value,
        label: u.label,
        hint: u.hint,
        help: u.hint,
        art: <UndertoneArt undertone={u.value} depth={depth} />,
      }))}
      value={value}
      onChange={(v) => onChange(v as UndertoneAnswer)}
    />
  );
}
