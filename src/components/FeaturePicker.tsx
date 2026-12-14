"use client";

import { FEATURES, FEATURE_KEYS, MANUAL_FEATURES, type FeatureKey, type PartialFeatureSet } from "@/lib/face";
import { cap } from "@/lib/text";

const LID_HELP: Record<string, string> = {
  "visible crease": "With eyes open, you can clearly see the lid and its crease.",
  hooded: "A fold of skin covers the crease and part of the lid when your eyes are open.",
  monolid: "No visible crease; the lid is smooth from lashes to brow.",
  "deep-set": "Eyes sit further back, so the brow bone casts a shadow over the lid.",
};

export function FeaturePicker({
  value,
  detected,
  onChange,
}: {
  value: PartialFeatureSet;
  detected: PartialFeatureSet;
  onChange: (key: FeatureKey, v: string) => void;
}) {
  return (
    <div className="flex flex-col gap-7">
      {FEATURE_KEYS.map((key) => {
        const f = FEATURES[key];
        const manual = MANUAL_FEATURES.includes(key);
        return (
          <fieldset key={key}>
            <legend className="field-label flex flex-wrap items-center gap-2">
              {f.label}
              {manual ? (
                <span className="chip">Your call: photos can&apos;t show this reliably</span>
              ) : detected[key] ? (
                <span className="chip">From your photo: {detected[key]}</span>
              ) : null}
            </legend>
            <div className="flex flex-wrap gap-2">
              {f.options.map((opt) => (
                <label key={opt} className="option-pill">
                  <input
                    type="radio"
                    name={key}
                    value={opt}
                    checked={value[key] === opt}
                    onChange={() => onChange(key, opt)}
                    className="sr-only"
                  />
                  {cap(opt)}
                </label>
              ))}
            </div>
            {key === "lidType" && value.lidType && <p className="field-hint">{LID_HELP[value.lidType]}</p>}
          </fieldset>
        );
      })}
    </div>
  );
}
