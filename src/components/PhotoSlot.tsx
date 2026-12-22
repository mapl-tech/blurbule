"use client";

import { useId } from "react";
import { PhotoSource } from "./PhotoSource";

export type PreparedImage = { blob: Blob; url: string; img: HTMLImageElement };

/**
 * Re-encodes a chosen photo as a JPEG of at most 1600px. Re-encoding also strips EXIF metadata
 * (such as GPS location) before anything is uploaded.
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  const srcUrl = URL.createObjectURL(file);
  try {
    const source = await loadImage(srcUrl);
    const scale = Math.min(1, 1600 / Math.max(source.naturalWidth, source.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(source.naturalWidth * scale);
    canvas.height = Math.round(source.naturalHeight * scale);
    canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", 0.9),
    );
    const url = URL.createObjectURL(blob);
    return { blob, url, img: await loadImage(url) };
  } finally {
    URL.revokeObjectURL(srcUrl);
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not read that image"));
    img.src = url;
  });
}

export type SlotStatus = { tone: "idle" | "working" | "ok" | "warn" | "error"; message: string };

/**
 * The one photo a face profile starts from: the photo, or an outline where it goes, beside how to take a good one and
 * the two ways to add it (take one, or upload one). A photo can also be dropped on the frame, on a computer.
 */
export function PhotoSlot({
  previewUrl,
  status,
  onFile,
  locked,
  onLocked,
}: {
  previewUrl: string | null;
  status: SlotStatus;
  onFile: (file: File) => void;
  /** Not ready for a photo yet (the consent box isn't ticked): a press calls onLocked instead. */
  locked?: boolean;
  onLocked?: () => void;
}) {
  const id = useId();
  const toneClass = {
    idle: "text-ink-3",
    working: "text-ink-2",
    ok: "text-sage",
    warn: "text-amber",
    error: "text-danger",
  }[status.tone];

  return (
    <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-10">
      <div
        className={`relative mx-auto aspect-[3/4] w-full max-w-[9rem] overflow-hidden sm:max-w-[15rem] rounded-[18px] bg-blush-100 transition-opacity ${locked ? "opacity-55" : ""}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const file = e.dataTransfer.files?.[0];
          if (locked) onLocked?.();
          else if (file) onFile(file);
        }}
      >
        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={previewUrl} alt="Your photo" className="absolute inset-0 size-full object-cover" />
        ) : (
          <>
            <span aria-hidden className="absolute inset-0 rounded-[18px] border border-line-strong/40" />
            {/* Where a face goes: the outline the camera shows, too. */}
            <svg viewBox="0 0 80 100" aria-hidden className="absolute inset-0 size-full text-rose-700/45">
              <ellipse cx="40" cy="45" rx="21" ry="28.5" fill="none" stroke="currentColor" strokeWidth="0.9" strokeDasharray="2.2 1.6" />
            </svg>
          </>
        )}
      </div>
      <div className="min-w-0">
        <ul role="list" className="flex flex-col gap-2 text-small text-ink-2">
          {[
            "Look straight at the camera, with no makeup on.",
            "Face a window: daylight shows your true skin tone.",
            "Pull your hair back and take off your glasses.",
          ].map((tip) => (
            <li key={tip} className="flex gap-2.5">
              <span aria-hidden className="mt-[0.55em] size-1.5 shrink-0 rounded-full bg-rose-700" />
              {tip}
            </li>
          ))}
        </ul>
        <div className="mt-6">
          <PhotoSource
            onFile={onFile}
            title="Take your photo"
            tip="Face a window and look straight at the camera, with your face inside the outline."
            guide
            take={previewUrl ? "Take a new photo" : "Take a photo"}
            upload={previewUrl ? "Upload a new one" : "Upload a photo"}
            primary={previewUrl ? "none" : "take"}
            locked={locked}
            onLocked={onLocked}
            stack
          />
        </div>
        <p id={`${id}-status`} className={`mt-3 min-h-[1.5em] text-small ${toneClass}`} aria-live="polite">
          {status.message}
        </p>
      </div>
    </div>
  );
}
