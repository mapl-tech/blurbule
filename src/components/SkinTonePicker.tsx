"use client";

import { SKIN_DEPTHS, UNDERTONES, UNDERTONE_UNSURE, shadesName, skinHex, type UndertoneAnswer } from "@/lib/face";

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
 * The ten skin shades as swatches, Fair to Very deep. The six named shades are set in bold and the in-between steps
 * plainly, so the scale reads as named shades with steps between them. Someone between two chooses both, so
 * neighbours always sit together: a column, Fair at the top, in a narrow space, and all ten in a row once the picker
 * has 42rem (a container query, so it fits a side column as well as a page), where the in-between names wrap after
 * their dash.
 */
export function ShadePicker({
  value,
  onChange,
  suggested,
  undertone,
  name = "depth",
  legend = "Skin tone",
  hint = "Pick the shade closest to your jawline in daylight. Between two? Choose both.",
}: {
  value: number[];
  onChange: (shades: number[]) => void;
  /** The shades a photo placed the person on, marked "from photo". */
  suggested?: number[] | null;
  /** Paints the swatches in this undertone once it's known. */
  undertone?: UndertoneAnswer | null;
  name?: string;
  legend?: string;
  hint?: string;
}) {
  return (
    <fieldset>
      <legend className="field-label">{legend}</legend>
      <p className="field-hint mt-0 mb-5">{hint}</p>
      <div className="@container">
        <div className="flex flex-col gap-1 @2xl:grid @2xl:grid-cols-10 @2xl:gap-x-2 @2xl:gap-y-5">
          {SKIN_DEPTHS.map((d) => (
            <label
              key={d.depth}
              className="flex min-h-12 cursor-pointer items-center gap-3 rounded-[14px] px-2 py-1.5 has-[:checked]:bg-berry-soft @2xl:min-h-0 @2xl:flex-col @2xl:gap-2 @2xl:rounded-none @2xl:p-0 @2xl:text-center @2xl:has-[:checked]:bg-transparent"
            >
              <input
                type="checkbox"
                name={name}
                value={d.depth}
                checked={value.includes(d.depth)}
                onChange={() => onChange(toggleShade(value, d.depth))}
                className="peer sr-only"
              />
              {/* The hairline is a border, not a shadow: the chosen ring and the focus ring are box-shadows. */}
              <span
                aria-hidden
                className="block size-10 shrink-0 rounded-full border border-black/10 ring-offset-2 ring-offset-paper transition-shadow peer-checked:ring-3 peer-checked:ring-berry peer-focus-visible:ring-3 peer-focus-visible:ring-ink @2xl:size-12"
                style={{ background: skinHex(d.depth, undertone) }}
              />
              <span className={`text-small leading-tight text-balance @2xl:text-label ${d.named ? "font-semibold text-ink" : "text-ink-2"}`}>
                {d.name}
              </span>
              {suggested?.includes(d.depth) && (
                <span className="ml-auto text-tag leading-tight text-berry @2xl:-mt-1 @2xl:ml-0 @2xl:text-[12px]">from photo</span>
              )}
            </label>
          ))}
        </div>
      </div>
      {suggested && suggested.length > 0 && (
        <p className="field-hint mt-5">
          {suggested.join() === value.join()
            ? `Your photo places you on ${shadesName(suggested)}. Keep ${suggested.length === 2 ? "them" : "it"} if that looks right, or choose again: light and cameras shift colour.`
            : `Your photo reads as ${shadesName(suggested)}. Light and cameras shift colour, so trust your own eye.`}
        </p>
      )}
    </fieldset>
  );
}

/**
 * Warm, cool, neutral or olive, each with the everyday test that tells them apart, or "Not sure". Given a depth, each
 * undertone shows that shade in it, so the difference is visible as well as described.
 */
export function UndertonePicker({
  value,
  onChange,
  depth,
  name = "undertone",
}: {
  value: UndertoneAnswer | null;
  onChange: (v: UndertoneAnswer) => void;
  depth?: number | null;
  name?: string;
}) {
  const options: { value: UndertoneAnswer; label: string; hint: string }[] = [
    ...UNDERTONES,
    { value: UNDERTONE_UNSURE, label: "Not sure", hint: "That’s fine. It won’t count for or against your matches, and you can add it later from your profile." },
  ];
  return (
    <fieldset>
      <legend className="field-label">Undertone</legend>
      <p className="field-hint mt-0 mb-4">Does your skin lean warm, cool, neutral or olive?</p>
      {/* Two across once the picker has 32rem, so the cards don't squeeze in a side column. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-2 @lg:grid-cols-2">
          {options.map((u) => (
            <label
              key={u.value}
              className="card flex cursor-pointer gap-3 p-4 has-[:checked]:border-berry has-[:checked]:bg-berry-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-berry"
            >
              <input
                type="radio"
                name={name}
                value={u.value}
                checked={value === u.value}
                onChange={() => onChange(u.value)}
                className="mt-1 size-5 shrink-0 accent-[var(--berry)]"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{u.label}</span>
                <span className="block text-label text-ink-2">{u.hint}</span>
              </span>
              {depth && u.value !== UNDERTONE_UNSURE && (
                <span
                  aria-hidden
                  className="mt-0.5 block size-7 shrink-0 rounded-full"
                  style={{ background: skinHex(depth, u.value), boxShadow: "inset 0 0 0 1px rgb(0 0 0 / 0.1)" }}
                />
              )}
            </label>
          ))}
        </div>
      </div>
    </fieldset>
  );
}
