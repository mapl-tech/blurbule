"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { shadesName } from "@/lib/face";
import type { SkinPhoto, SkinReading } from "@/lib/faceScan";

export type Spot = { x: number; y: number };
export type SpotNote = { tone: "working" | "ok" | "warn" | "error"; text: string };

/** The colour of each kind of note under the photo. */
export const SPOT_NOTE_TONE: Record<SpotNote["tone"], string> = {
  working: "text-ink-2",
  ok: "text-ink-2",
  warn: "text-amber",
  error: "text-danger",
};

/** How far (CIELAB L*) a spot can stray from the whole face before it's likely catching the light or in shadow. */
const STRAY = 9;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** What the whole face reads as, and how to read one spot instead. */
export function wholeFaceNote(read: SkinReading): SpotNote {
  return {
    tone: "ok",
    text: `Your whole face places you on ${shadesName(read.shades)}. To read one spot instead, tap your cheek or jaw, or move the ring.`,
  };
}

/** What one spot reads as, and whether, against the whole face, it's likely catching the light or in shadow. */
export function spotNote(read: SkinReading, photo: SkinPhoto): SpotNote {
  const face = photo.face.ok ? photo.face.reading : null;
  const lighter = face && read.L - face.L > STRAY;
  const deeper = face && face.L - read.L > STRAY;
  return {
    tone: lighter || deeper ? "warn" : "ok",
    text:
      `This spot places you on ${shadesName(read.shades)}.` +
      (lighter ? " It’s much lighter than the rest of your face, so it may be catching the light." : "") +
      (deeper ? " It’s much deeper than the rest of your face, so it may be in shadow." : ""),
  };
}

/** Why the whole face couldn't be read, and what to do instead. */
export function noFaceNote(reason: "no_face" | "multiple_faces" | "load_failed"): SpotNote {
  return {
    tone: "warn",
    text:
      reason === "multiple_faces"
        ? "There’s more than one face in this photo. Tap your own cheek or jaw to read your skin."
        : reason === "load_failed"
          ? "The face reader didn’t load, so tap your cheek or jaw to read your skin."
          : "We couldn’t find a face in this photo. Tap your cheek or jaw to read your skin.",
  };
}

/**
 * A photo to read skin from, on this device: tap any spot, drag the ring, or move it with the arrow keys (Shift moves
 * it further). The ring is the patch that's read. `onSpot` gets each spot, 0–1 across and down the photo; `settle` marks
 * the end of a gesture (a tap, letting go of the ring, a pause in the key presses, or the ring losing focus), for what
 * shouldn't follow every step, like the address bar or an announcement.
 */
export function SkinSpotPhoto({
  url,
  alt,
  photo,
  spot,
  onSpot,
  imgClassName,
}: {
  url: string;
  alt: string;
  /** The photo's reading; until it's ready, the photo shows without a ring. */
  photo: SkinPhoto | null;
  spot: Spot | null;
  onSpot: (x: number, y: number, settle: boolean) => void;
  /** The photo's height limit, as a class. */
  imgClassName: string;
}) {
  const img = useRef<HTMLImageElement>(null);
  const dragging = useRef(false);
  const keyed = useRef<Spot | null>(null);
  const keyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hintId = useId();
  useEffect(() => () => clearTimeout(keyTimer.current), []);

  /** Where a pointer is on the photo, 0–1 each way. */
  function onPhoto(e: { clientX: number; clientY: number }): Spot | null {
    const box = img.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return null;
    return { x: clamp01((e.clientX - box.left) / box.width), y: clamp01((e.clientY - box.top) / box.height) };
  }

  /** Ends a run of key presses: the spot they reached settles. */
  function settleKeys() {
    clearTimeout(keyTimer.current);
    const p = keyed.current;
    keyed.current = null;
    if (p) onSpot(p.x, p.y, true);
  }

  function onRingPointer(e: PointerEvent<HTMLButtonElement>, phase: "down" | "move" | "up") {
    if (phase === "down") {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragging.current = true;
      return;
    }
    if (!dragging.current) return;
    if (phase === "up") dragging.current = false;
    const p = onPhoto(e);
    if (p) onSpot(p.x, p.y, phase === "up");
  }

  function onRingKey(e: KeyboardEvent<HTMLButtonElement>) {
    const step = e.shiftKey ? 0.06 : 0.02;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!move || !spot) return;
    e.preventDefault();
    const x = clamp01(spot.x + move[0]);
    const y = clamp01(spot.y + move[1]);
    onSpot(x, y, false);
    // Held keys repeat: the spot settles at a pause, or as soon as the ring loses focus.
    keyed.current = { x, y };
    clearTimeout(keyTimer.current);
    keyTimer.current = setTimeout(settleKeys, 350);
  }

  return (
    <>
      {/* The frame is exactly the photo, so a tap's position on it is its position in the photo. */}
      <div
        className="relative max-w-full cursor-crosshair"
        onClick={(e) => {
          const p = onPhoto(e);
          if (p && photo) onSpot(p.x, p.y, true);
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={img}
          src={url}
          alt={alt}
          className={`block h-auto w-auto max-w-full rounded-[14px] ${imgClassName}`}
          draggable={false}
        />
        {spot && photo && (
          // The ring shows the patch that's read; its grab area reaches 8px past it, so even a small ring is easy to hold.
          <button
            type="button"
            aria-label="Reading spot"
            aria-describedby={hintId}
            className="absolute aspect-square min-w-7 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgb(42_18_24/0.6),0_2px_10px_rgb(0_0_0/0.3)] before:absolute before:-inset-2 before:rounded-full active:cursor-grabbing"
            style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, width: `${photo.radius * 200}%` }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => onRingPointer(e, "down")}
            onPointerMove={(e) => onRingPointer(e, "move")}
            onPointerUp={(e) => onRingPointer(e, "up")}
            onPointerCancel={() => (dragging.current = false)}
            onKeyDown={onRingKey}
            onBlur={settleKeys}
          />
        )}
      </div>
      <p id={hintId} className="sr-only">
        Move the ring with the arrow keys to read another spot. Hold Shift to move it further.
      </p>
    </>
  );
}
