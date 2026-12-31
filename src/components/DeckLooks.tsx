"use client";

import { useState, type MouseEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "@/components/icons";

/**
 * The round Previous and Next buttons: they show when the photo is pointed at, or when the keyboard reaches them, their
 * focus ring on a white edge so it shows on a dark photo as on a light one.
 */
const ARROW =
  "absolute top-1/2 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-cocoa shadow-[0_1px_6px_color-mix(in_srgb,var(--cocoa)_30%,transparent)] opacity-0 transition-opacity duration-150 group-hover/looks:opacity-100 focus-visible:opacity-100 focus-visible:shadow-[0_0_0_2px_white] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 aria-disabled:cursor-default group-hover/looks:aria-disabled:opacity-40 focus-visible:aria-disabled:opacity-40 motion-reduce:transition-none";

/**
 * An artist's full looks on their deck card, one at a time, the one they starred first (the user, 2026-12-20: "i like
 * this", of "they could tap through the artist's other full looks on the same card. The starred look would come first,
 * with small dots showing how many there are. Save and Pass would still apply to the artist"). A tap on the photo's
 * right half shows the next look and on its left half the one before, as photos flick on a phone; a drag is still a
 * swipe of the card (SwipeDeck stops the click that ends one). The arrow keys stay Pass and Save, so keyboards and
 * screen readers have the two buttons, and hear which look it is. The looks either side are drawn out of sight, so a
 * tap shows the next at once. The look showing is named in data-deck-look, so a save or pass keeps it (SwipeDeck).
 */
export function DeckLooks({ photos, looks }: { photos: ReactNode[]; looks: { id: string; title: string }[] }) {
  const [at, setAt] = useState(0);
  const count = photos.length;
  const go = (i: number) => {
    if (i >= 0 && i < count) setAt(i);
  };
  const tap = (e: MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    go(e.clientX - r.left < r.width / 2 ? at - 1 : at + 1);
  };
  return (
    <div className="group/looks relative" data-deck-look={looks[at]?.id}>
      <div className="grid">
        {[at - 1, at, at + 1]
          .filter((i) => i >= 0 && i < count)
          .map((i) => (
            <div key={i} className={`[grid-area:1/1] ${i === at ? "" : "pointer-events-none opacity-0"}`} aria-hidden={i !== at || undefined}>
              {photos[i]}
            </div>
          ))}
      </div>
      {/* The taps, over the whole photo: the buttons below say the same to a keyboard. */}
      <div aria-hidden className="absolute inset-0" onClick={tap} />
      {/* How many looks there are, and which this is: small dots on a soft dark pill, so they show on any photo. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-[2.8cqw] flex justify-center">
        <span data-look-dots className="flex gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--cocoa)_50%,transparent)] px-2 py-1.5">
          {looks.map((l, i) => (
            <span key={l.id} className={`size-1.5 rounded-full ${i === at ? "bg-white" : "bg-white/50"}`} />
          ))}
        </span>
      </div>
      <button type="button" data-look-arrow="prev" aria-label="Previous look" aria-disabled={at === 0 || undefined} onClick={() => go(at - 1)} className={`${ARROW} left-[2.8cqw]`}>
        <ChevronLeft className="size-5" />
      </button>
      <button type="button" data-look-arrow="next" aria-label="Next look" aria-disabled={at === count - 1 || undefined} onClick={() => go(at + 1)} className={`${ARROW} right-[2.8cqw]`}>
        <ChevronRight className="size-5" />
      </button>
      <p className="sr-only" aria-live="polite">
        {`Look ${at + 1} of ${count}: ${looks[at]?.title}`}
      </p>
    </div>
  );
}
