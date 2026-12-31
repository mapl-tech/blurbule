"use client";

import Image, { type StaticImageData } from "next/image";
import { useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { DeckCardFrame } from "@/components/DeckCard";
import { DeckLooks } from "@/components/DeckLooks";
import { SwipeDeck, type DeckItem } from "@/components/SwipeDeck";
import cleoBefore from "@/assets/tour/cleo-before.jpg";
import cleoAfter from "@/assets/tour/cleo-after.jpg";
import stephBare from "@/assets/tour/steph-bare.jpg";
import stephSoftGlam from "@/assets/tour/steph-soft-glam.jpg";
import stephGoldenGlow from "@/assets/tour/steph-golden-glow.jpg";
import stephBerryEvening from "@/assets/tour/steph-berry-evening.jpg";

/**
 * The deck while the website tour is open (SiteTour sets data-tour-open on the page): two made-up artists in place of
 * the learner's own, so every learner sees the same two cards, even one whose deck is still empty (the user,
 * 2026-12-31: "these are not real artists registered on blurbule, these are made up artists we are using solely for the
 * tutorial"). Cleo, with one look, is on top for the swipe step; Steph, with three looks of the same face (soft glam,
 * then golden glow, then berry evening), is under her for the looks step ("this should be Steph with her multiple
 * looks"). The photos are of people who don't exist (Kling), and each card's chip says it's an example. Swipes, Save,
 * Pass and Undo work, and nothing is stored (SwipeDeck, practice). The learner's own deck comes back as the tour ends.
 */
export function TourDeck({ children }: { children: ReactNode }) {
  const open = useSyncExternalStore(watchTour, tourOpen, () => false);
  // Drawn: the tour finds its places again, on these cards.
  useLayoutEffect(() => {
    if (open) window.dispatchEvent(new Event("tour-deck"));
  }, [open]);
  return open ? <SwipeDeck practice items={EXAMPLES} end={null} /> : children;
}

const tourOpen = () => document.documentElement.hasAttribute("data-tour-open");

function watchTour(changed: () => void) {
  const watch = new MutationObserver(changed);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-tour-open"] });
  return () => watch.disconnect();
}

/** A look's photo as the deck draws one (ui.BeforeAfter, size "deck"): the finished face whole, the bare one in its corner. */
function photo(name: string, title: string, before: StaticImageData, after: StaticImageData, eager: boolean) {
  const load = eager ? ({ loading: "eager" } as const) : {};
  return (
    <figure className="relative aspect-[3/4] overflow-hidden rounded-[6.2cqw] bg-blush-100">
      <span className="ba-before bottom-[2.8cqw] left-[2.8cqw] w-1/4 rounded-[3.4cqw]">
        <Image src={before} alt={`${name} without makeup`} fill sizes="112px" className="object-cover" {...load} />
      </span>
      <Image src={after} alt={`${name}, ${title}`} fill sizes="(min-width: 1024px) 400px, 92vw" className="object-cover" {...load} />
    </figure>
  );
}

const STEPH = [
  { id: "example-steph-soft-glam", title: "Soft glam for hooded lids", after: stephSoftGlam },
  { id: "example-steph-golden-glow", title: "Golden glow", after: stephGoldenGlow },
  { id: "example-steph-berry-evening", title: "Berry evening", after: stephBerryEvening },
];

const EXAMPLES: DeckItem[] = [
  {
    id: "example-cleo",
    name: "Cleo",
    score: 0,
    card: (
      <DeckCardFrame
        example
        name="Cleo"
        score={0}
        photos={<div data-deck-look="example-cleo-gradient-monolid">{photo("Cleo", "Gradient monolid", cleoBefore, cleoAfter, true)}</div>}
      />
    ),
  },
  {
    id: "example-steph",
    name: "Steph",
    score: 0,
    card: (
      <DeckCardFrame
        example
        name="Steph"
        score={0}
        photos={<DeckLooks photos={STEPH.map((l, i) => photo("Steph", l.title, stephBare, l.after, i === 0))} looks={STEPH.map(({ id, title }) => ({ id, title }))} />}
      />
    ),
  },
];
