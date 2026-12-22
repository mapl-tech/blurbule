"use client";

import Image, { type StaticImageData } from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Swap } from "@/components/icons";

/** One photo of the pair: the picture, its tag ("Before" or "After") and what it shows. */
export type ShuffleCard = { label: string; src: StaticImageData; alt: string };

// Where each card rests: the front one a little right, tilted one way; the back one peeking out on the left, tilted the
// other. Percentages are of the card's own size.
const FRONT = "translate(9%, 3%) rotate(3deg)";
const BACK = "translate(-11%, -2%) rotate(-5deg)";
// Mid-shuffle: the front card swings out to the right, clear of the other, before it tucks in behind; the back card
// leans away to the left to make room, then comes forward. Split between the two so a phone's edge cuts off less.
const SWING_OUT = "translate(60%, -3%) rotate(12deg)";
const LEAN_AWAY = "translate(-26%, 1%) rotate(-8deg)";
const SHUFFLE_MS = 760;

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Two photo cards of the same face, bare and made up, stacked so they overlap heavily: the one in front shows whole,
 * with its tag, and the other peeks out behind it. A tap on the cards, or the button beneath them, shuffles them: the
 * front card swings out, tucks in behind, and the other comes forward.
 *
 * With `intro`, the bare card starts in front and the pair shuffles once by itself to bring the made-up card forward,
 * when both photos have loaded and at least half the stack is on screen, so the shuffle is seen rather than played
 * below the fold. Visitors who've asked for reduced motion get the made-up card in front from the start, and their
 * shuffles swap the cards without moving them.
 */
export function ShuffleCards({
  before,
  after,
  sizes,
  intro,
  caption,
  className = "",
}: {
  before: ShuffleCard;
  after: ShuffleCard;
  /** How wide one card is drawn. */
  sizes: string;
  intro?: boolean;
  /** What the photos show, under them. */
  caption?: ReactNode;
  className?: string;
}) {
  const cards = [before, after];
  // Which card is in front: 0 the bare one, 1 the made-up one.
  const [front, setFront] = useState(intro ? 0 : 1);
  const frontNow = useRef(front);
  const cardEls = useRef<(HTMLDivElement | null)[]>([]);
  const stack = useRef<HTMLDivElement>(null);
  // The shuffle playing, if one is: a tap while it plays is ignored.
  const playing = useRef<Animation[]>([]);
  // Set once the visitor shuffles, so the intro never shuffles back what they chose.
  const handled = useRef(false);

  function shuffle() {
    if (playing.current.some((a) => a.playState === "running")) return;
    playing.current.forEach((a) => a.cancel());
    playing.current = [];
    const leaving = cardEls.current[frontNow.current];
    const next = 1 - frontNow.current;
    const coming = cardEls.current[next];
    frontNow.current = next;
    setFront(next);
    if (reducedMotion() || !leaving?.animate || !coming?.animate) return;
    // The resting poses switch at once underneath; these play over them and end exactly where they now rest.
    const timing = { duration: SHUFFLE_MS };
    const out = leaving.animate(
      [
        { transform: FRONT, zIndex: 2, easing: "cubic-bezier(.25,.75,.3,1)" },
        { transform: SWING_OUT, zIndex: 2, offset: 0.44 },
        { transform: SWING_OUT, zIndex: 1, offset: 0.52, easing: "cubic-bezier(.45,0,.2,1)" },
        { transform: BACK, zIndex: 1 },
      ],
      timing,
    );
    const into = coming.animate(
      [
        { transform: BACK, zIndex: 1, easing: "cubic-bezier(.25,.75,.3,1)" },
        { transform: LEAN_AWAY, zIndex: 1, offset: 0.44 },
        { transform: LEAN_AWAY, zIndex: 2, offset: 0.52, easing: "cubic-bezier(.45,0,.2,1)" },
        { transform: FRONT, zIndex: 2 },
      ],
      timing,
    );
    playing.current = [out, into];
  }

  function onShuffle() {
    handled.current = true;
    shuffle();
  }

  // The intro: once both photos are decoded and half the stack is on screen, a beat, then one shuffle. With reduced
  // motion, the made-up card simply starts in front.
  useEffect(() => {
    const el = stack.current;
    if (!intro || !el) return;
    let live = true;
    let loaded = false;
    let seen = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      if (!live || !loaded || !seen) return;
      timer = setTimeout(() => {
        if (live && !handled.current && frontNow.current === 0) shuffle();
      }, 450);
    };
    if (reducedMotion()) {
      queueMicrotask(() => live && !handled.current && frontNow.current === 0 && shuffle());
      return () => {
        live = false;
      };
    }
    Promise.all(Array.from(el.querySelectorAll("img")).map((img) => img.decode().catch(() => undefined))).then(() => {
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
      if (timer) clearTimeout(timer);
    };
  }, [intro]);

  return (
    <figure className={className}>
      {/* A tap anywhere on the cards shuffles them; the button below does the same from the keyboard. */}
      <div ref={stack} onClick={onShuffle} className="grid cursor-pointer touch-manipulation select-none place-items-center py-5">
        {cards.map((c, i) => (
          <div
            key={c.label}
            ref={(el) => {
              cardEls.current[i] = el;
            }}
            className="w-[76%] will-change-transform [grid-area:1/1]"
            style={{ transform: i === front ? FRONT : BACK, zIndex: i === front ? 2 : 1 }}
          >
            <div className={`rounded-[24px] bg-card p-1.5 ${i === front ? "shadow-float" : "shadow-lift"}`}>
              <div className="relative aspect-[4/5] overflow-hidden rounded-[18px] bg-blush-100">
                <Image src={c.src} alt={c.alt} fill sizes={sizes} className="object-cover" draggable={false} />
                {/* Only the front card's tag shows: behind, it would be cut off. */}
                <span
                  aria-hidden
                  className={`photo-tag !top-2.5 !bottom-auto transition-opacity duration-300 ${i === front ? "" : "opacity-0"}`}
                >
                  {c.label}
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>
      {caption && <figcaption className="mt-2 text-center [overflow-wrap:anywhere]">{caption}</figcaption>}
      <div className="mt-4 flex justify-center">
        <button type="button" onClick={onShuffle} className="btn btn-secondary btn-sm">
          <Swap className="size-4" />
          {front === 1 ? `See the ${before.label.toLowerCase()}` : `See the ${after.label.toLowerCase()}`}
        </button>
      </div>
    </figure>
  );
}
