"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { Cross, Snapshot, Upload } from "./icons";

/** What the upload button takes: the formats phones and computers save photos in. */
export const PHOTO_TYPES = "image/jpeg,image/png,image/webp,image/heic";

/** A phone or tablet, where "Take a photo" opens the device's own camera app: it takes better photos than a page can. */
const touchFirst = () => matchMedia("(pointer: coarse) and (hover: none)").matches;

/**
 * The two ways to add a photo: take one with the camera, or upload one. On a phone or tablet, taking one opens the
 * device's own camera; on a computer, a camera window in the page, with a live preview. Either way the photo arrives
 * as a file, as an upload does.
 */
export function PhotoSource({
  onFile,
  title = "Take a photo",
  tip,
  guide,
  take = "Take a photo",
  upload = "Upload a photo",
  primary = "take",
  disabled,
  locked,
  onLocked,
  stack,
  inline,
}: {
  onFile: (file: File) => void;
  /** The camera window's heading. */
  title?: string;
  /** One line under the camera's picture: how to take a good one. */
  tip: string;
  /** Outlines where a face goes in the camera's picture. */
  guide?: boolean;
  take?: string;
  upload?: string;
  /** Which of the two is the main action on the page, if either. */
  primary?: "take" | "upload" | "none";
  disabled?: boolean;
  /** Not ready for a photo yet (an agreement comes first): a press calls onLocked instead. */
  locked?: boolean;
  onLocked?: () => void;
  /** Full-width buttons, one above the other, below the sm breakpoint. */
  stack?: boolean;
  /** The two buttons join the row they're placed in, beside its other buttons. */
  inline?: boolean;
}) {
  const uploadInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false);

  function startCamera() {
    if (locked) return onLocked?.();
    if (touchFirst()) cameraInput.current?.click();
    else setCamera(true);
  }

  function startUpload() {
    if (locked) return onLocked?.();
    uploadInput.current?.click();
  }

  function picked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) onFile(file);
  }

  const look = (kind: "take" | "upload") => `btn ${primary === kind ? "btn-primary" : "btn-secondary"} gap-2 ${stack ? "w-full sm:w-auto" : ""}`;

  return (
    <>
      <div className={inline ? "contents" : `flex gap-2 ${stack ? "flex-col sm:flex-row sm:flex-wrap" : "flex-wrap"}`}>
        <button type="button" className={look("take")} onClick={startCamera} disabled={disabled}>
          <Snapshot className="size-[18px]" />
          {take}
        </button>
        <button type="button" className={look("upload")} onClick={startUpload} disabled={disabled}>
          <Upload className="size-[18px]" />
          {upload}
        </button>
      </div>
      {/* The buttons above are what people use; these only open the picker and the camera app. */}
      <input ref={uploadInput} type="file" accept={PHOTO_TYPES} className="sr-only" tabIndex={-1} aria-hidden onChange={picked} />
      <input ref={cameraInput} type="file" accept="image/*" capture="user" className="sr-only" tabIndex={-1} aria-hidden onChange={picked} />
      {camera && (
        <CameraWindow
          title={title}
          tip={tip}
          guide={guide}
          onDone={(file, thenUpload) => {
            setCamera(false);
            if (file) onFile(file);
            if (thenUpload) uploadInput.current?.click();
          }}
        />
      )}
    </>
  );
}

type Phase = "starting" | "live" | "taken" | "failed";

/**
 * The camera in a window over the page, on a computer. The camera runs only while the window is open, and the picture
 * is mirrored, like a mirror; the photo it takes isn't, like a camera's. The photo is the middle of the picture at 3:4 (a phone selfie's shape),
 * exactly what the window shows.
 */
function CameraWindow({
  title,
  tip,
  guide,
  onDone,
}: {
  title: string;
  tip: string;
  guide?: boolean;
  /** The photo taken, or null; `thenUpload` when they'd rather upload one. */
  onDone: (file: File | null, thenUpload?: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const result = useRef<{ file: File | null; thenUpload?: boolean }>({ file: null });
  const [phase, setPhase] = useState<Phase>("starting");
  const [problem, setProblem] = useState("");
  const [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null);
  const titleId = useId();

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => () => void (shot && URL.revokeObjectURL(shot.url)), [shot]);

  // The camera starts with the window and stops with it.
  useEffect(() => {
    const v = video.current;
    let stream: MediaStream | null = null;
    let stopped = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("No camera API here", "NotSupportedError");
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "user", width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (stopped || !v) return stream.getTracks().forEach((t) => t.stop());
        v.srcObject = stream;
        await v.play();
        if (!stopped) setPhase("live");
      } catch (err) {
        if (stopped) return;
        const name = err instanceof DOMException ? err.name : "";
        setProblem(
          name === "NotAllowedError" || name === "SecurityError"
            ? "Your browser isn’t letting this page use the camera. Allow the camera for this site in your browser’s settings, or upload a photo instead."
            : name === "NotFoundError" || name === "OverconstrainedError"
              ? "We couldn’t find a camera on this device. Upload a photo instead."
              : name === "NotReadableError"
                ? "Another app is using your camera. Close it and try again, or upload a photo instead."
                : "Your camera didn’t start here. Upload a photo instead.",
        );
        setPhase("failed");
      }
    })();
    return () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
      if (v) v.srcObject = null;
    };
  }, []);

  /** Closes the window; its close event hands back the result, however it closed (Escape included). */
  function finish(file: File | null, thenUpload?: boolean) {
    result.current = { file, thenUpload };
    dialog.current?.close();
  }

  function takePhoto() {
    const v = video.current;
    if (!v?.videoWidth) return;
    const { videoWidth: vw, videoHeight: vh } = v;
    const sw = Math.min(vw, vh * 0.75);
    const sh = Math.min(vh, vw / 0.75);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(sw);
    canvas.height = Math.round(sh);
    canvas.getContext("2d")?.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        setShot({ blob, url: URL.createObjectURL(blob) });
        setPhase("taken");
      },
      "image/jpeg",
      0.92,
    );
  }

  // The same two buttons in every phase, so focus stays where it was as their jobs change.
  const main = {
    starting: { label: "Take photo", act: () => {}, off: true },
    live: { label: "Take photo", act: takePhoto, off: false },
    taken: { label: "Use this photo", act: () => shot && finish(new File([shot.blob], "camera.jpg", { type: "image/jpeg" })), off: false },
    failed: { label: "Upload a photo instead", act: () => finish(null, true), off: false },
  }[phase];
  const other = {
    starting: { label: "Cancel", act: () => finish(null) },
    live: { label: "Cancel", act: () => finish(null) },
    taken: { label: "Retake", act: () => setPhase("live") },
    failed: { label: "Close", act: () => finish(null) },
  }[phase];

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={() => onDone(result.current.file, result.current.thenUpload)}
      className="m-auto max-h-[calc(100dvh-24px)] w-[min(calc(100%-24px),460px)] overflow-y-auto rounded-[28px] border-0 bg-paper p-4 text-ink shadow-[0_28px_70px_-28px_rgb(58_29_25/0.55)] backdrop:bg-[rgb(58_29_25/0.5)] sm:p-5"
    >
      <div className="flex items-center justify-between gap-3 pl-1">
        <h2 id={titleId} className="display text-[22px] leading-tight text-ink">
          {title}
        </h2>
        <button
          type="button"
          onClick={() => finish(null)}
          className="grid size-11 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-blush-100 hover:text-ink"
        >
          <Cross className="size-5" />
          <span className="sr-only">Close the camera</span>
        </button>
      </div>

      {/* As tall as fits: the window never needs scrolling to reach its buttons. */}
      <div className="relative mx-auto mt-3 aspect-[3/4] w-full max-w-[calc((100dvh-250px)*0.75)] overflow-hidden rounded-[20px] bg-blush-100">
        <video
          ref={video}
          muted
          playsInline
          aria-hidden
          className={`size-full -scale-x-100 object-cover ${phase === "live" ? "" : "invisible"}`}
        />
        {phase === "taken" && shot && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shot.url} alt="The photo you just took" className="absolute inset-0 size-full object-cover" />
        )}
        {phase === "live" && guide && (
          <svg viewBox="0 0 80 100" aria-hidden className="pointer-events-none absolute inset-0 size-full">
            <ellipse cx="40" cy="45" rx="21" ry="28.5" fill="none" stroke="white" strokeOpacity="0.9" strokeWidth="0.7" strokeDasharray="2.2 1.6" />
          </svg>
        )}
        {phase === "starting" && (
          <p className="absolute inset-0 grid place-items-center p-8 text-center text-small text-ink-2">
            Starting your camera… Your browser may ask you first.
          </p>
        )}
        {phase === "failed" && (
          <p role="alert" className="absolute inset-0 grid place-items-center p-8 text-center text-small text-ink">
            {problem}
          </p>
        )}
      </div>

      <p className="mt-3 text-center text-small text-pretty text-ink-2">
        {phase === "taken" ? "Happy with it? Use it, or take another." : phase === "failed" ? "Nothing was recorded." : tip}
      </p>
      <p role="status" className="sr-only">
        {phase === "live" ? "Your camera is on." : phase === "taken" ? "Photo taken." : ""}
      </p>

      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-center">
        <button type="button" className="btn btn-secondary w-full sm:w-auto" onClick={other.act}>
          {other.label}
        </button>
        <button type="button" className="btn btn-primary w-full gap-2 sm:w-auto sm:min-w-44" onClick={main.act} disabled={main.off}>
          {phase !== "failed" && phase !== "taken" && <Snapshot className="size-[18px]" />}
          {main.label}
        </button>
      </div>
    </dialog>
  );
}
