"use client";

import { FEATURES, FEATURE_KEYS, MANUAL_FEATURES, type FeatureKey, type PartialFeatureSet } from "@/lib/face";
import { FEATURE_HELP } from "@/lib/feature-help";
import { cap } from "@/lib/text";
import { FeatureArt } from "./ChoiceArt";
import { ChoiceGroup, focusChoiceGroup } from "./ChoiceGroup";

/**
 * The nine features, each a card of picture tiles: what the photo read is marked, what's still to choose is counted at
 * the top and flagged on its card, and every option explains itself with a picture (the user, 2026-12-20).
 */
export function FeaturePicker({
  value,
  detected,
  onChange,
  nudged = false,
  photoUrl,
  doneLine = "Change anything that’s off, then continue.",
}: {
  value: PartialFeatureSet;
  detected: PartialFeatureSet;
  onChange: (key: FeatureKey, v: string) => void;
  /** Continue was pressed with features still to choose: their cards say so. */
  nudged?: boolean;
  /** The photo the features were read from, shown beside the count. */
  photoUrl?: string | null;
  /** What to do once all nine are chosen: in the face-profile steps, carry on; on the face-details page, save. */
  doneLine?: string;
}) {
  const missing = FEATURE_KEYS.filter((k) => !value[k]);
  const total = FEATURE_KEYS.length;
  return (
    <div className="fp">
      <div className="fp-summary">
        {photoUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoUrl} alt="" className="fp-photo" width={52} height={52} decoding="async" />
        )}
        <div className="fp-progress">
          <p className="fp-count" aria-live="polite">
            {missing.length ? `${total - missing.length} of ${total} chosen` : `All ${total} chosen`}
          </p>
          <span className="fp-meter" aria-hidden>
            {FEATURE_KEYS.map((k) => (
              <span key={k} data-done={value[k] ? "" : undefined} />
            ))}
          </span>
        </div>
        {missing.length > 0 ? (
          <div className="fp-left">
            <span className="fp-left-words">Still to choose:</span>
            {missing.map((k) => (
              <button key={k} type="button" className="fp-jump" onClick={() => focusChoiceGroup(k)}>
                {FEATURES[k].label}
              </button>
            ))}
          </div>
        ) : (
          <p className="fp-left fp-all">{doneLine}</p>
        )}
      </div>
      <div className="fp-grid">
        {FEATURE_KEYS.map((key) => {
          const f = FEATURES[key];
          const manual = MANUAL_FEATURES.includes(key);
          const read = detected[key];
          return (
            <ChoiceGroup
              key={key}
              name={key}
              legend={f.label}
              wide={key === "faceShape"}
              explain
              nudged={nudged && !value[key]}
              intro={manual ? "Your call: photos can’t show this reliably." : undefined}
              chip={
                !manual && read ? (
                  <span className="cg-chip">
                    <svg viewBox="0 0 16 16" aria-hidden focusable="false">
                      <rect x="1.5" y="4" width="13" height="9.5" rx="2.2" />
                      <path d="M5.5 4l1.2-1.8h2.6L10.5 4" />
                      <circle cx="8" cy="8.7" r="2.4" />
                    </svg>
                    From your photo: {read}
                  </span>
                ) : undefined
              }
              choices={(f.options as readonly string[]).map((opt) => ({
                value: opt,
                label: cap(opt),
                help: FEATURE_HELP[key][opt] ?? "",
                art: <FeatureArt feature={key} option={opt} />,
                tag: !manual && read === opt ? "From your photo" : undefined,
              }))}
              value={value[key]}
              onChange={(v) => onChange(key, v)}
            />
          );
        })}
      </div>
    </div>
  );
}
