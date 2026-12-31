"use client";

import { useActionForm } from "./useActionForm";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { readSkinPhoto, scanPhoto, type SkinPhoto } from "@/lib/faceScan";
import {
  FEATURES,
  FEATURE_KEYS,
  type FeatureKey,
  type Measurements,
  type PartialFeatureSet,
  type UndertoneAnswer,
} from "@/lib/face";
import { PhotoSlot, prepareImage, type SlotStatus } from "./PhotoSlot";
import { FeaturePicker } from "./FeaturePicker";
import { andList, focusChoiceGroup } from "./ChoiceGroup";
import { ShadePicker, UndertonePicker } from "./SkinTonePicker";
import { noFaceNote, SkinSpotPhoto, SPOT_NOTE_TONE, spotNote, wholeFaceNote, type Spot, type SpotNote } from "./SkinSpotPhoto";
import { SkinTypePicker, type SkinTypeChoice } from "./SkinTypePicker";
import type { SkinType } from "@/lib/skin-types";
import { AgreementNote, Field, HeardAboutField, NameFields, NewPasswordField, NewsletterTick, useBrowserTimezone } from "./AuthForms";
import { BeforeAfter } from "./ui";
import { signupInline, type AuthState } from "@/app/actions/auth";
import { faceConsentText } from "@/lib/legal";
import Link from "next/link";

type Mode = "learner" | "expert";
type Step = "photos" | "features" | "tone" | "preview";

/** The one photo a face profile starts from: accepted once it has a blob to save. */
type Photo = { blob: Blob | null; url: string | null; status: SlotStatus };
const noPhoto = (): Photo => ({ blob: null, url: null, status: { tone: "idle", message: "" } });

/** The most matches shown before signing up: the closest ones (the user, 2026-12-17: "3 closest matches at most"). */
const PREVIEW_MATCHES = 3;

type Preview = {
  count: number;
  /** Each artist's top look, before and after, as file ids. */
  top: { id: string; name: string; score: number; before: string | null; after: string | null; reasons: string[] }[];
};

export function FaceProfileWizard({
  mode,
  signedIn,
  next,
  initial,
  shadesFromFinder,
  note,
  both = false,
}: {
  mode: Mode;
  signedIn: boolean;
  next: string;
  initial?: { shades: number[]; undertone: UndertoneAnswer; features: PartialFeatureSet; skinType: SkinType | null } | null;
  /** Shades confirmed on the skin tone finder before signing up: they're kept, so nobody finds them twice. */
  shadesFromFinder?: number[] | null;
  /** A line under the first step's intro: for someone with both profiles, that this one photo is for both. */
  note?: string;
  /**
   * They learn and teach: the photo is for both profiles (the user, 2026-12-14: "only one picture will be taken whether
   * they have 1 or 2 profiles"), so the consent covers both uses and saving it updates both.
   */
  both?: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("photos");
  const [photo, setPhoto] = useState<Photo>(noPhoto);
  const [measurements, setMeasurements] = useState<Measurements | null>(null);
  const [detected, setDetected] = useState<PartialFeatureSet>({});
  const [features, setFeatures] = useState<PartialFeatureSet>(initial?.features ?? {});
  // The front photo read for skin tone, on this device: the whole face first, then any spot the ring is moved to.
  const [skin, setSkin] = useState<SkinPhoto | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  /** What the ring reads once it's moved off the whole face. */
  const [spotShades, setSpotShades] = useState<number[] | null>(null);
  const [skinNote, setSkinNote] = useState<SpotNote | null>(null);
  // The latest photo: a reading that finishes after a newer photo arrived is dropped.
  const job = useRef(0);
  const [shades, setShades] = useState<number[]>(shadesFromFinder ?? initial?.shades ?? []);
  const [undertone, setUndertone] = useState<UndertoneAnswer | null>(initial?.undertone ?? null);
  // Someone redoing their profile keeps their answer; "Not sure yet" stays a choice they make, not a default.
  const [skinType, setSkinType] = useState<SkinTypeChoice | null>(initial?.skinType ?? null);
  const [consent, setConsent] = useState(false);
  // Set when someone taps a photo before agreeing: the consent box says what to do and takes the focus.
  const [nudge, setNudge] = useState(false);
  const consentBox = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  // The step whose Continue was pressed with questions unanswered: they're flagged, and named under the step.
  const [nudged, setNudged] = useState<Step | null>(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const steps: Step[] = mode === "learner" && !signedIn ? ["photos", "features", "tone", "preview"] : ["photos", "features", "tone"];
  const stepIndex = steps.indexOf(step);

  const shownStep = useRef(step);
  useEffect(() => {
    // Move focus to the new heading when the step changes (not on first load) so screen readers announce it. The new
    // step starts at its top straight away: the site's smooth scrolling is for links to a section, not for this.
    if (shownStep.current === step) return;
    shownStep.current = step;
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [step]);

  async function handleFile(file: File) {
    // Nothing is measured before the consent box is ticked, however the photo was chosen.
    if (!consent) {
      setNudge(true);
      return;
    }
    // A warning about the last photo (or about having none) goes when a new one is chosen.
    setError(null);
    const mine = ++job.current;
    const latest = () => mine === job.current;
    setSkin(null);
    setSpot(null);
    setSpotShades(null);
    setSkinNote(null);
    // What an earlier photo measured goes with it: a new photo that can't be read never carries the old one's.
    setMeasurements(null);
    setDetected({});
    setPhoto((p) => ({ ...p, status: { tone: "working", message: "Reading your photo…" } }));
    let prepared;
    try {
      prepared = await prepareImage(file);
    } catch {
      if (latest()) setPhoto({ blob: null, url: null, status: { tone: "error", message: "We couldn’t open that image. Try a JPG or PNG." } });
      return;
    }
    if (!latest()) return URL.revokeObjectURL(prepared.url);
    setPhoto({ blob: null, url: prepared.url, status: { tone: "working", message: "Finding your features…" } });

    const scan = await scanPhoto(prepared.img);
    if (!latest()) return URL.revokeObjectURL(prepared.url);
    if (!scan.ok && scan.reason !== "load_failed") {
      setPhoto({
        blob: null,
        url: prepared.url,
        status: {
          tone: "error",
          message:
            scan.reason === "multiple_faces"
              ? "We see more than one face. Use a photo with only you in it."
              : "We couldn’t find a face. Use a clear, well-lit photo, facing the camera.",
        },
      });
      return;
    }
    if (scan.ok && scan.detectedAngle !== "front") {
      setPhoto({ blob: null, url: prepared.url, status: { tone: "error", message: "Your head is turned. Face the camera straight on." } });
      return;
    }
    if (scan.ok) {
      setMeasurements(scan.measurements);
      setDetected(scan.suggested);
      // Pre-fill suggestions, but never overwrite something the person already chose.
      setFeatures((f) => ({ ...scan.suggested, ...f }));
    }
    setPhoto({
      blob: prepared.blob,
      url: prepared.url,
      status: scan.ok
        ? { tone: "ok", message: "Great shot. Features found." }
        : { tone: "warn", message: "Feature scan unavailable. You can still choose your features yourself." },
    });

    // The skin step shows this photo with the ring on it: on the whole face's reading, or in the middle, ready to move.
    const read = await readSkinPhoto(prepared.img);
    if (!latest()) return;
    setSkin(read);
    if (read.face.ok) {
      const face = read.face.reading;
      setSpot(read.face.spot);
      setSkinNote(wholeFaceNote(face));
      // The same rule: a shade already chosen, here or on the skin tone finder, stays.
      setShades((chosen) => (chosen.length ? chosen : face.shades));
    } else {
      setSpot({ x: 0.5, y: 0.5 });
      setSkinNote(noFaceNote(read.face.reason));
    }
  }

  /** Reads the spot the ring is on: the shade follows it, and the note catches up at the end of the gesture. */
  function readSpot(x: number, y: number, settle: boolean) {
    if (!skin) return;
    const read = skin.at(x, y);
    setSpot({ x, y });
    if (!read) return;
    setSpotShades(read.shades);
    setShades(read.shades);
    if (settle) setSkinNote(spotNote(read, skin));
  }

  function readWholeFace() {
    if (!skin?.face.ok) return;
    const { reading, spot: cheek } = skin.face;
    setSpot(cheek);
    setSpotShades(null);
    setShades(reading.shades);
    setSkinNote(wholeFaceNote(reading));
  }

  const photosReady = !!photo.blob && consent;
  const featureGap = FEATURE_KEYS.filter((k) => !features[k]);
  const featuresReady = featureGap.length === 0;
  const toneGap = [
    ...(shades.length === 0 ? ["skin tone"] : []),
    ...(undertone === null ? ["undertone"] : []),
    ...(skinType === null ? ["skin type"] : []),
  ];
  const toneReady = toneGap.length === 0;
  /** What's still to choose on this step, said plainly, until it's chosen (named, so nobody hunts for it). */
  const gapMessage =
    step === "features" && featureGap.length
      ? `Choose your ${andList(featureGap.map((k) => FEATURES[k].label.toLowerCase()))} to continue.`
      : step === "tone" && toneGap.length
        ? toneGap.length === 1 && toneGap[0] === "skin type"
          ? "Choose your skin type, or “Not sure yet”, to continue."
          : toneGap.length === 1 && toneGap[0] === "undertone"
            ? "Choose your undertone, or “Not sure”, to continue."
            : `Choose your ${andList(toneGap)} to continue.${toneGap.includes("skin tone") ? "" : " “Not sure” is one of the choices for each."}`
        : null;
  /** How many of this step's questions are answered, shown by Continue. */
  const counted =
    step === "features" ? { done: FEATURE_KEYS.length - featureGap.length, of: FEATURE_KEYS.length } : step === "tone" ? { done: 3 - toneGap.length, of: 3 } : null;
  const skinTypeValue = skinType === "unsure" ? null : skinType;

  function goNext() {
    setError(null);
    if (step === "photos" && !photosReady) {
      setError(
        !consent
          ? "Tick the box to agree to how your photo is used, then add it."
          : photo.url && !photo.blob
            ? "This photo can’t be used. Take or upload another, facing the camera straight on."
            : "Add your photo to continue.",
      );
      return;
    }
    // Questions still open: each is flagged where it is, the first is brought into view and focused, and the line
    // under the step names them all.
    if (step === "features" && !featuresReady) {
      setNudged("features");
      focusChoiceGroup(featureGap[0]);
      return;
    }
    if (step === "tone" && !toneReady) {
      setNudged("tone");
      focusChoiceGroup(shades.length === 0 ? "depth" : undertone === null ? "undertone" : "skinType");
      return;
    }
    setNudged(null);
    if (step === "tone" && !steps.includes("preview")) {
      void save();
      return;
    }
    setStep(steps[stepIndex + 1]);
  }

  async function save() {
    setSaving(true);
    setError(null);
    const fd = new FormData();
    fd.append("front", photo.blob!, "front.jpg");
    // Private on both sides: an artist's looks carry their own before and after photos. The profiles the consent covered:
    // the photo is saved to all of them, and someone on both has one photo for both.
    fd.append("for", both ? "learner,artist" : mode === "expert" ? "artist" : "learner");
    fd.append(
      "data",
      JSON.stringify({ shades, undertone, skinType: skinTypeValue, features, detected, measurements, consent: true }),
    );
    const res = await fetch("/api/face-profile", { method: "POST", body: fd });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Your profile wasn’t saved. Try again in a moment.");
      setSaving(false);
      return;
    }
    router.push(next);
    router.refresh();
  }

  // Learner preview: show real matches before asking for an account.
  useEffect(() => {
    if (step !== "preview") return;
    fetch("/api/match-preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shades, undertone, skinType: skinTypeValue, features, measurements }),
    })
      .then((r) => r.json())
      .then(setPreview)
      .catch(() => setPreview({ count: 0, top: [] }));
  }, [step, shades, undertone, skinTypeValue, features, measurements]);

  const titles: Record<Step, string> = {
    photos: mode === "expert" ? "Start with a bare canvas" : "One selfie, zero makeup",
    features: "Did we get you right?",
    tone: "Let’s talk skin",
    preview: "Your Blurbule matches are in",
  };
  const intros: Record<Step, string> = {
    photos:
      mode === "expert"
        ? "No makeup, straight on, natural light. It’s only for matching you with learners: they never see it."
        : "Just your bare face, straight on, in natural light. That’s all we need to find your matches.",
    features:
      mode === "expert"
        ? "We measured most of these from your photo, but you know your face better than we do. Change anything that’s off: your answers help decide which learners you match."
        : "We measured most of these from your photo. Change anything that doesn’t feel right: we match on what you choose.",
    tone:
      mode === "expert"
        ? "Skin tone counts most in matching: it’s how learners who share your shade find you. Your skin type tells them whether your formulas will behave on skin like theirs."
        : "Skin tone counts most in matching: it decides whose shade picks will work on you. Your skin type helps us show which formulas suit you.",
    preview: "Create a free account to save your face profile and swipe through every match.",
  };

  return (
    <div className="container-page max-w-[880px] pt-8 md:pt-14">
      <ol role="list" className="mb-6 flex gap-2" aria-label="Progress">
        {steps.map((s, i) => (
          <li
            key={s}
            className={`h-1.5 flex-1 rounded-full ${i <= stepIndex ? "bg-rose-700" : "bg-blush-200"}`}
            aria-current={i === stepIndex ? "step" : undefined}
          >
            <span className="sr-only">
              Step {i + 1} of {steps.length}: {titles[s]}
              {i < stepIndex ? " (done)" : ""}
            </span>
          </li>
        ))}
      </ol>
      <p className="s-label s-label-peach mb-4">
        Step {stepIndex + 1} of {steps.length}
      </p>
      <h1 ref={headingRef} tabIndex={-1} className="display display-2 text-ink outline-none">
        {titles[step]}
      </h1>
      <p className={`lede mt-4 max-w-[640px] ${step === "photos" && note ? "mb-5" : step === "photos" ? "mb-6 sm:mb-10" : "mb-10"}`}>{intros[step]}</p>
      {step === "photos" && note && <p className="notice notice-info mb-10 max-w-[640px]">{note}</p>}

      {step === "photos" && (
        <>
          <PhotoSlot
            previewUrl={photo.url}
            status={photo.status}
            onFile={handleFile}
            locked={!consent}
            onLocked={() => {
              setNudge(true);
              consentBox.current?.focus();
              consentBox.current?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
            }}
          />
          {/* The agreement sits under the photo buttons (the user, 2026-12-17), and still comes first: the buttons stay
              locked, nothing is measured, and nothing leaves this device, until the box is ticked. */}
          <div className={`card mt-8 p-4 md:p-5 ${nudge && !consent ? "ring-2 ring-rose-700" : ""}`}>
            <label className="flex cursor-pointer items-start gap-3">
              <input
                ref={consentBox}
                type="checkbox"
                checked={consent}
                onChange={(e) => {
                  setConsent(e.target.checked);
                  setNudge(false);
                  setError(null);
                }}
                aria-describedby={nudge && !consent ? "consent-nudge" : undefined}
                className="mt-1 size-5 shrink-0 accent-[var(--berry)]"
              />
              <span className="text-small">{faceConsentText(both ? "both" : mode)}</span>
            </label>
            {nudge && !consent && (
              <p id="consent-nudge" className="mt-3 ml-8 text-label font-semibold text-rose-700" role="alert">
                Tick this box first. Nothing is measured until you agree.
              </p>
            )}
            <p className="mt-1 ml-8 text-label">
              <Link href="/privacy#biometric-data" target="_blank" className="link inline-flex min-h-11 items-center">
                How we handle face data<span className="sr-only"> (opens in a new tab)</span>
              </Link>
            </p>
          </div>
        </>
      )}

      {step === "features" && (
        <FeaturePicker
          value={features}
          detected={detected}
          onChange={(k: FeatureKey, v) => setFeatures((f) => ({ ...f, [k]: v }))}
          nudged={nudged === "features"}
          photoUrl={photo.url}
        />
      )}

      {step === "tone" && (
        <div className="flex flex-col gap-10">
          {/* The photo beside the shades, to compare with and to read: photo first on a phone, on the left from md. */}
          <div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] md:gap-10">
            {photo.url && (
              <div className="min-w-0">
                <div className="flex flex-col items-center rounded-[16px] bg-blush-100 p-3 sm:p-4">
                  <SkinSpotPhoto
                    url={photo.url}
                    alt="Your photo"
                    photo={skin}
                    spot={spot}
                    onSpot={readSpot}
                    imgClassName="max-h-[min(60vh,440px)]"
                  />
                  {skin?.face.ok && spotShades && (
                    <button type="button" className="btn btn-secondary btn-sm mt-4" onClick={readWholeFace}>
                      Read my whole face
                    </button>
                  )}
                </div>
                <p
                  role="status"
                  className={`mt-4 min-h-[1.5em] text-center text-small text-pretty ${skinNote ? SPOT_NOTE_TONE[skinNote.tone] : ""}`}
                >
                  {skinNote?.text}
                </p>
              </div>
            )}
            <ShadePicker
              value={shades}
              onChange={setShades}
              suggested={spotShades ?? (skin?.face.ok ? skin.face.reading.shades : null)}
              undertone={undertone}
              hint={
                photo.url
                  ? "Or pick the shade closest to your jawline in daylight. Between two? Choose both."
                  : undefined
              }
            />
          </div>
          <UndertonePicker value={undertone} onChange={setUndertone} depth={shades[0] ?? null} nudged={nudged === "tone"} />
          <SkinTypePicker value={skinType} onChange={setSkinType} nudged={nudged === "tone"} depth={shades[0] ?? null} />
        </div>
      )}

      {step === "preview" && <PreviewStep preview={preview} onSignedUp={save} saving={saving} />}

      {nudged === step && gapMessage && (
        <p className="notice notice-error mt-6" role="alert">
          {gapMessage}
        </p>
      )}
      {error && (
        <p className="notice notice-error mt-6" role="alert">
          {error}
        </p>
      )}

      {step !== "preview" && (
        <div className="mt-8 flex flex-col-reverse gap-3 sm:flex-row sm:items-start sm:justify-between">
          {stepIndex > 0 ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setNudged(null);
                setStep(steps[stepIndex - 1]);
              }}
            >
              Back
            </button>
          ) : (
            <span />
          )}
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:flex-wrap sm:justify-end sm:gap-x-5">
            {counted && (
              <p className="wiz-count" data-done={counted.done === counted.of ? "" : undefined}>
                {counted.done === counted.of && (
                  <svg viewBox="0 0 16 16" aria-hidden focusable="false">
                    <path d="M3.5 8.4l2.9 2.9L12.6 5" />
                  </svg>
                )}
                {counted.done} of {counted.of} chosen
              </p>
            )}
            <button type="button" className="btn btn-primary w-full sm:w-auto sm:min-w-56" onClick={goNext} disabled={saving}>
              {saving
                ? "Saving…"
                : step === "tone" && !steps.includes("preview")
                  ? mode === "expert" || next !== "/matches"
                    ? "Save and continue"
                    : "Save and see my matches"
                  : step === "tone"
                    ? "See my matches"
                    : "Continue"}
            </button>
            {step === "features" && mode === "learner" && <p className="wiz-later">You can change these later in your face profile.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

function PreviewStep({ preview, onSignedUp, saving }: { preview: Preview | null; onSignedUp: () => void; saving: boolean }) {
  const [state, action, pending] = useActionForm<AuthState, FormData>(signupInline, undefined);
  const tz = useBrowserTimezone();
  const fired = useRef(false);

  useEffect(() => {
    if (state?.ok && !fired.current) {
      fired.current = true;
      onSignedUp();
    }
  }, [state, onSignedUp]);

  const fe = state?.fieldErrors ?? {};

  return (
    <div className="grid gap-8 md:grid-cols-[1fr_400px]">
      <section aria-labelledby="preview-h">
        <h2 id="preview-h" className="display display-4 mb-4 text-ink" aria-live="polite">
          {preview === null
            ? "Finding your matches…"
            : preview.count === 0
              ? "No close matches yet"
              : "Your closest matches"}
        </h2>
        {preview?.count === 0 && (
          <p className="text-ink-2">
            Save your profile and we’ll let you know when a new artist matches you.
          </p>
        )}
        {!!preview?.top.length && (
          <ul role="list" className="border-t border-line">
            {preview.top.slice(0, PREVIEW_MATCHES).map((m) => (
              <li key={m.id} className="flex items-center gap-4 border-b border-line py-4 sm:gap-5">
                {/* The artist's top look: the finished photo with the bare face in its corner, as on every match. */}
                <div className="w-32 shrink-0 sm:w-40">
                  <BeforeAfter before={m.before} after={m.after} name={m.name} size="sm" sizes="(min-width: 640px) 160px, 128px" />
                </div>
                <div className="min-w-0">
                  <p className="display text-[22px] leading-tight text-ink">{m.name}</p>
                  <p className="text-label font-semibold text-rose-700">{m.score}% match</p>
                  <p className="text-label text-ink-2">{m.reasons.join(", ")}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card self-start p-6 md:p-7" aria-labelledby="save-h">
        <h2 id="save-h" className="display display-4 text-ink">
          Save your profile
        </h2>
        <p className="mt-1 mb-5 text-small text-ink-2">It’s free. You only pay when you unlock a tutorial or book a live session.</p>
        <form onSubmit={action} className="flex flex-col gap-4" noValidate>
          <input type="hidden" name="side" value="learner" />
          <input type="hidden" name="timezone" value={tz} />
          <NameFields role="learner" errors={fe} />
          <Field label="Email" name="email" type="email" autoComplete="email" inputMode="email" error={fe.email} />
          <NewPasswordField error={fe.password} />
          <HeardAboutField />
          <NewsletterTick boxed />
          <AgreementNote />
          <button className="btn btn-primary w-full" disabled={pending || saving}>
            {pending || saving ? "Saving your profile…" : "Create account and see matches"}
          </button>
          <p className="text-center text-label text-ink-3">Your photo stays private to your account.</p>
        </form>
      </section>
    </div>
  );
}
