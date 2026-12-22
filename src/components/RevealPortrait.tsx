"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";

/** Half the knob's width: the line stops this far from each edge, so the knob never leaves the photo. */
const EDGE = 22;

/** One side of the pair: where to fetch it (with the widths it comes in, if any) and what it shows. */
export type RevealPhoto = { src: string; srcSet?: string; alt: string };

/**
 * One portrait split by a line: bare on the left, finished on the right. Drag the line, click anywhere on the photo,
 * or focus the slider and use the arrow keys. Only for a pair that lines up exactly (the same photo, bare and made
 * up); photos taken separately belong side by side in BeforeAfter.
 *
 * With `intro`, the made-up side sweeps in once, when both photos have loaded and at least half the portrait is on
 * screen, so the sweep is seen rather than played below the fold. It is skipped when the visitor has asked for
 * reduced motion.
 *
 * Not used at the moment: the home page's proof became overlapping photo cards (ShuffleCards) on 2026-12-18 (the user:
 * "heavily overlapping cards but can be shuffled animation"). Kept in case the slider comes back.
 */
export function RevealPortrait({
  before,
  after,
  label,
  intro,
  className = "",
  sizes = "(min-width: 768px) 460px, calc(100vw - 40px)",
}: {
  before: RevealPhoto;
  /** The bottom layer, so screen readers reach it first: its alt introduces the face, and the bare one refers back. */
  after: RevealPhoto;
  /** The slider's name, saying what it compares. */
  label: string;
  intro?: boolean;
  className?: string;
  /** How wide the portrait is drawn. */
  sizes?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  // Share of the photo showing the bare face, 0-100. Null until the visitor moves the line: the intro owns it until then.
  const [split, setSplit] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  // Hold the sweep until both photos are decoded, so the made-up side never sweeps in blank, and until the portrait
  // is half on screen, so it plays where it can be seen.
  useEffect(() => {
    const el = box.current;
    if (!intro || !el) return;
    let live = true;
    let loaded = false;
    let seen = false;
    const start = () => live && loaded && seen && setReady(true);
    const imgs = Array.from(el.querySelectorAll("img"));
    Promise.all(imgs.map((img) => img.decode().catch(() => undefined))).then(() => {
      loaded = true;
      start();
    });
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        seen = true;
        io.disconnect();
        start();
      },
      { threshold: 0.5 },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [intro]);

  function moveTo(clientX: number) {
    const r = box.current!.getBoundingClientRect();
    const v = (clientX - r.left - EDGE) / (r.width - 2 * EDGE);
    setSplit(Math.round(Math.min(1, Math.max(0, v)) * 1000) / 10);
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    // On touch, only a press on the line starts a drag, so a swipe across the photo still scrolls the page.
    if (e.pointerType !== "mouse" && !(e.target as Element).closest("[data-reveal-handle]")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    moveTo(e.clientX);
  }

  const value = split ?? 50;

  // Arrow keys move the line 5% at a time and Page Up/Down 20%, so a keyboard crosses the face in a few presses.
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const step = ({ ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 20, PageDown: -20 } as Record<string, number>)[e.key];
    if (step === undefined) return;
    e.preventDefault();
    setSplit(Math.min(100, Math.max(0, Math.round(value) + step)));
  }
  const shown = Math.round(value);
  const state = split !== null ? "" : intro ? (ready ? "reveal-intro is-ready" : "reveal-intro") : "";

  return (
    <div
      ref={box}
      className={`reveal ${state} ${className}`}
      style={(split === null ? { "--intro-delay": "250ms" } : { "--split": value / 100 }) as unknown as CSSProperties}
      onPointerDown={onPointerDown}
      // A tap anywhere on the photo moves the line there, so it works without dragging (a swipe that scrolls the page
      // sends no click). After a mouse press or a drag this lands where the line already is.
      onClick={(e) => moveTo(e.clientX)}
      onPointerMove={(e) => dragging.current && moveTo(e.clientX)}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={after.src}
        srcSet={after.srcSet}
        sizes={sizes}
        alt={after.alt}
        className="reveal-img"
        loading="lazy"
        draggable={false}
      />
      <div className="reveal-window">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={before.src}
          srcSet={before.srcSet}
          sizes={sizes}
          alt={before.alt}
          className="reveal-img"
          loading="lazy"
          draggable={false}
        />
      </div>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={shown}
        onChange={(e) => setSplit(Number(e.target.value))}
        onKeyDown={onKeyDown}
        className="reveal-range"
        aria-label={label}
        aria-valuetext={shown >= 100 ? "Before only" : shown <= 0 ? "After only" : `${shown}% before, ${100 - shown}% after`}
      />
      <span className="reveal-line" data-reveal-handle>
        <span className="reveal-knob" aria-hidden>
          <svg width="22" height="12" viewBox="0 0 22 12" fill="none">
            <path d="M6 1.5L1.5 6 6 10.5M16 1.5L20.5 6 16 10.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </span>
      <span className="photo-tag reveal-tag-before" aria-hidden>
        Before
      </span>
      <span className="photo-tag reveal-tag-after" aria-hidden>
        After
      </span>
    </div>
  );
}
