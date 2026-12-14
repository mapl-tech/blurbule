import Image, { type StaticImageData } from "next/image";
import type { CSSProperties } from "react";
import type { MatchReason } from "@/lib/face";
import { BrandLogo } from "@/components/Logo";
import { ScaledScreen } from "@/components/ScaledScreen";
import { Drift } from "@/components/HomeMotion";
import { DECK_CARD_LAST, DeckCardChevron, DeckCardFrame } from "@/components/DeckCard";
import { Bell, Bookmark, CardStack, Cross, Heart, Home, MoreDots, PlaySquare, UndoArrow } from "@/components/icons";
import oneBare from "@/assets/sample/deck-1-bare.jpg";
import oneAfter from "@/assets/sample/deck-1-after.jpg";
import twoBare from "@/assets/sample/deck-2-bare.jpg";
import twoAfter from "@/assets/sample/deck-2-after.jpg";

/** A real phone's size in CSS pixels, bezel included: the screen is laid out at it, then scaled to fit (ScaledScreen). */
const PHONE = { width: 410, height: 860 };

type SampleCard = {
  name: string;
  score: number;
  before: StaticImageData;
  after: StaticImageData;
  /** What you share, as the match lists it: skin tone first, then the strong matches. */
  shared: MatchReason[];
  offer: string;
};

/**
 * Sample cards, not anyone's account: the faces are the site's own photos, never an artist's, under made-up names.
 * Each sits in the deck's own card frame (DeckCardFrame): before beside after, the match, what you share, what
 * they teach.
 */
const CARDS: [SampleCard, SampleCard] = [
  {
    name: "Marisol",
    score: 94,
    before: oneBare,
    after: oneAfter,
    shared: [
      { label: "Same skin tone (Tan)", strong: true },
      { label: "Warm undertone", strong: true },
      { label: "Almond eyes", strong: false },
    ],
    offer: "3 looks, live sessions too",
  },
  {
    name: "Anjali",
    score: 91,
    before: twoBare,
    after: twoAfter,
    shared: [
      { label: "Same skin tone (Medium–tan)", strong: true },
      { label: "Warm undertone", strong: true },
      { label: "Hooded eyes", strong: false },
    ],
    offer: "2 looks",
  },
];

/**
 * The matches deck on a phone, mid-swipe: the top card on its way right to be saved, its Save stamp showing and the
 * Save button leaning in, the next match coming up underneath. Drawn with the deck's own styles at a phone's size and
 * scaled to fit, so it reads like the app. A picture: inert, and described for screen readers by its caption.
 */
export function DeckPhone() {
  return (
    <figure className="w-full">
      <Drift from={40} to={-24}>
        <div className="drop-shadow-phone">
          <ScaledScreen {...PHONE}>
            <PhoneScreen />
          </ScaledScreen>
        </div>
      </Drift>
      <figcaption className="sr-only">
        The matches page on a phone, with sample cards. The top card is being swiped right to save it, and the next match
        waits underneath.
      </figcaption>
    </figure>
  );
}

function PhoneScreen() {
  const [top, next] = CARDS;
  // How far the top card has gone (0 to 1): the cards beneath rise with it, as they do in the deck (globals.css).
  const swipe = { "--progress": 0.55 } as CSSProperties;
  return (
    <div className="h-full rounded-[64px] bg-[#2b1512] p-3">
      <div className="relative flex h-full flex-col overflow-hidden rounded-[52px] bg-paper">
        <span className="absolute top-3 left-1/2 z-20 h-[30px] w-[108px] -translate-x-1/2 rounded-full bg-[#2b1512]" />
        <div className="flex h-[54px] shrink-0 items-end px-9 pb-1 text-small font-semibold text-ink tabular-nums">9:41</div>
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line/80 pr-2 pl-5">
          <BrandLogo className="h-[46px] w-auto" />
          <span className="flex items-center text-ink">
            <span className="grid size-11 place-items-center">
              <Bell className="size-[22px]" />
            </span>
            <span className="flex size-11 flex-col items-center justify-center gap-[5px]">
              {[0, 1, 2].map((i) => (
                <span key={i} className="h-[2px] w-5 rounded-full bg-ink" />
              ))}
            </span>
          </span>
        </div>

        <div className="min-h-0 flex-1 px-4 pt-4">
          <div className="flex items-center justify-between gap-4">
            <p className="display text-[32px] leading-none tracking-[-0.016em] text-ink">Your matches</p>
            <span className="btn btn-secondary btn-sm gap-2">
              <svg viewBox="0 0 20 20" className="size-[18px] text-rose-700">
                <path d="M3.5 5.5h13M6 10h8M8.5 14.5h3" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
              </svg>
              Filter
            </span>
          </div>
          <p className="mt-2 text-small text-ink-2">Closest match first. Save your crushes, pass on the rest.</p>

          <div className="deck mt-4" style={swipe}>
            <div
              className="deck-slot"
              data-pos="0"
              style={{ transform: "translate(118px, -6px) rotate(9deg)", "--save": 1 } as CSSProperties}
            >
              <span className="deck-stamp deck-stamp-save">
                <Heart filled className="size-4" />
                Save
              </span>
              <Card c={top} />
            </div>
            <div className="deck-slot" data-pos="1">
              <Card c={next} />
            </div>
            <div className="deck-slot" data-pos="2">
              <div className="h-full rounded-[24px] border border-line bg-card shadow-lift" />
            </div>
          </div>
        </div>

        {/* Pass, Undo and Save over a fade of the page, as they sit above the tab bar on a phone; Save leans in. */}
        <div
          className="relative z-10 -mt-14 grid shrink-0 grid-cols-[1fr_auto_1fr] items-start gap-3 bg-gradient-to-t from-paper from-70% to-transparent pt-4 pb-2"
          style={{ "--lean-save": 0.7 } as CSSProperties}
        >
          <span className="deck-btn justify-self-end">
            <span className="deck-btn-face deck-btn-pass border border-line-strong bg-card text-ink">
              <Cross className="size-6" />
            </span>
            Pass
          </span>
          <span className="deck-btn deck-btn-small">
            <span className="deck-btn-face text-rose-700">
              <UndoArrow className="size-5" />
            </span>
            Undo
          </span>
          <span className="deck-btn justify-self-start">
            <span className="deck-btn-face deck-btn-save bg-rose-700 text-white">
              <Heart className="size-6" />
            </span>
            Save
          </span>
        </div>

        <div className="grid shrink-0 grid-cols-5 border-t border-line bg-paper px-2 pb-5">
          {(
            [
              ["Overview", <Home key="i" />],
              ["Matches", <CardStack key="i" />],
              ["Saved", <Bookmark key="i" />],
              ["Library", <PlaySquare key="i" />],
              ["More", <MoreDots key="i" />],
            ] as const
          ).map(([label, icon]) => (
            <span key={label} className="app-tab" data-current={label === "Matches" ? "" : undefined}>
              <span>{icon}</span>
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** One sample card in the deck's own frame (DeckCardFrame): the photos side by side, the match, and what they teach. */
function Card({ c }: { c: SampleCard }) {
  return (
    <DeckCardFrame
      heading="p"
      name={c.name}
      score={c.score}
      reasons={c.shared}
      photos={
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              ["Before", c.before, "22px 6px 6px 22px"],
              ["After", c.after, "6px 22px 22px 6px"],
            ] as const
          ).map(([label, src, radius]) => (
            <span key={label} className="relative block aspect-[4/5] overflow-hidden bg-blush-100" style={{ borderRadius: radius }}>
              <Image src={src} alt="" fill sizes="(min-width: 1024px) 150px, 120px" className="object-cover" />
              <span className="photo-tag">{label}</span>
            </span>
          ))}
        </div>
      }
      last={
        <span className={DECK_CARD_LAST}>
          {c.offer}
          <DeckCardChevron />
        </span>
      }
    />
  );
}
