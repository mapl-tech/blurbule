"use client";

import { useActionForm } from "./useActionForm";
import { useState } from "react";
import { updateFaceDetails, type ProfileState } from "@/app/actions/profile";
import { FeaturePicker } from "./FeaturePicker";
import { ShadePicker, UndertonePicker } from "./SkinTonePicker";
import { SkinTypePicker, type SkinTypeChoice } from "./SkinTypePicker";
import type { FeatureKey, PartialFeatureSet, UndertoneAnswer } from "@/lib/face";
import type { SkinType } from "@/lib/skin-types";

export function FaceDetailsForm({
  initial,
}: {
  initial: { shades: number[]; undertone: UndertoneAnswer; skinType: SkinType | null; features: PartialFeatureSet; detected: PartialFeatureSet };
}) {
  const [state, action, pending] = useActionForm<ProfileState, FormData>(updateFaceDetails, undefined);
  const [shades, setShades] = useState<number[]>(initial.shades);
  const [undertone, setUndertone] = useState<UndertoneAnswer | null>(initial.undertone);
  const [features, setFeatures] = useState<PartialFeatureSet>(initial.features);
  // A saved profile with no type yet shows "Not sure yet" picked: that's what an empty answer means.
  const [skinType, setSkinType] = useState<SkinTypeChoice>(initial.skinType ?? "unsure");
  return (
    <form onSubmit={action} className="flex flex-col gap-10">
      <ShadePicker value={shades} onChange={setShades} undertone={undertone} />
      <UndertonePicker value={undertone} onChange={setUndertone} depth={shades[0]} />
      <SkinTypePicker value={skinType} onChange={setSkinType} depth={shades[0]} />
      <FeaturePicker
        value={features}
        detected={initial.detected}
        onChange={(k: FeatureKey, v) => setFeatures((f) => ({ ...f, [k]: v }))}
        doneLine="Change anything that’s off, then save."
      />
      {state?.error && <p className="notice notice-error" role="alert">{state.error}</p>}
      {state?.ok && <p className="notice notice-success" role="status">{state.ok}</p>}
      <button className="btn btn-primary self-start" disabled={pending}>{pending ? "Saving…" : "Save changes"}</button>
    </form>
  );
}
