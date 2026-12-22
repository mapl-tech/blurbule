import Image, { type StaticImageData } from "next/image";
import type { CSSProperties } from "react";
import { BrandLogo } from "@/components/Logo";
import { ScaledScreen } from "@/components/ScaledScreen";
import { Drift } from "@/components/HomeMotion";
import { DeckCardFrame } from "@/components/DeckCard";
import { Bell, Bookmark, Cross, UndoArrow } from "@/components/icons";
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
};

/**
 * Sample cards, not anyone's account: the faces are the site's own photos, never an artist's, under made-up names.
 * Each sits in the deck's own card frame (DeckCardFrame): the finished look whole with the bare face in its corner and
 * the match in a chip, then the name.
 */
const CARDS: [SampleCard, SampleCard] = [
  {
    name: "Marisol",
    score: 94,
    before: oneBare,
    after: oneAfter,
  },
  {
    name: "Anjali",
    score: 91,
    before: twoBare,
    after: twoAfter,
  },
];

/**
 * The matches deck on a phone, mid-swipe: the top card on its way right to be saved, its Save stamp showing and the
 * Save button leaning in, the next match coming up underneath. Drawn with the deck's own styles at a phone's size and
 * scaled to fit, so it reads like the app. A picture: inert, and described for screen readers by its caption.
 */
export function DeckPhone({ still = false, lead = false }: { still?: boolean; lead?: boolean }) {
  const phone = (
    <div className="drop-shadow-phone">
      <ScaledScreen {...PHONE}>
        <PhoneScreen lead={lead} />
      </ScaledScreen>
    </div>
  );
  // `still`: without the drift against the scroll, beside a form on a page that hardly scrolls (AuthLayout).
  return (
    <figure className="w-full">
      {still ? phone : <Drift from={40} to={-24}>{phone}</Drift>}
      <figcaption className="sr-only">
        The matches page on a phone, with sample cards. The top card is being swiped right to save it, and the next match
        waits underneath.
      </figcaption>
    </figure>
  );
}

function PhoneScreen({ lead }: { lead: boolean }) {
  const [top, next] = CARDS;
  // How far the top card has gone (0 to 1): the cards beneath rise with it, as they do in the deck (globals.css). And
  // as wide as lets a whole card, its name and match included, show above the buttons, as the deck's fit makes it on a
  // phone this size (SwipeDeck): with no tab bar, a wider card would have its match cut by the buttons.
  const swipe = { "--progress": 0.55, "--deck-w": "288px" } as CSSProperties;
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

          {/* The pile a little left of the middle and the top card a little right of it, so the top card covers most
              of the next (the user, 2026-12-20: "use this overlap", on a picture with the pile 8px left and the top
              card 40px right). Before that the top card sat 112px right to show part of the next card's finished look
              (2026-12-19: "the card overlap should partially show both after photos", "shift a bit more"). */}
          <div className="deck mt-4" style={{ ...swipe, translate: "-8px 0" } as CSSProperties}>
            <div
              className="deck-slot"
              data-pos="0"
              // On its way off the screen to the right, as a card being saved is.
              style={{ transform: "translate(40px, -6px) rotate(6deg)", "--save": 1 } as CSSProperties}
            >
              <span className="deck-stamp deck-stamp-save">
                <Bookmark filled className="size-4" />
                Save
              </span>
              <Card c={top} lead={lead} />
            </div>
            <div className="deck-slot" data-pos="1">
              <Card c={next} />
            </div>
            <div className="deck-slot [container-type:inline-size]" data-pos="2">
              <div className="h-full rounded-[6.8cqw] border border-line bg-card shadow-lift" />
            </div>
          </div>
        </div>

        {/* Pass, Undo and Save over a fade of the page at the foot of the screen, as on a phone (the user,
            2026-12-19: "remove the bottom footer here"); Save leans in. */}
        <div
          className="relative z-10 -mt-14 grid shrink-0 grid-cols-[1fr_auto_1fr] items-start gap-3 bg-gradient-to-t from-paper from-70% to-transparent pt-4 pb-[34px]"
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
              <Bookmark className="size-6" />
            </span>
            Save
          </span>
        </div>

        {/* The phone's home bar, in the 34px a phone keeps clear at its foot. */}
        <span className="absolute bottom-2 left-1/2 z-20 h-[5px] w-[134px] -translate-x-1/2 rounded-full bg-ink" />
      </div>
    </div>
  );
}

/** One sample card in the deck's own frame (DeckCardFrame): the finished look whole with the bare face in its corner,
 * as on the real deck (ui.BeforeAfter, size "deck": corners in shares of the card's width), then the name with the
 * match in a chip under it. */
function Card({ c, lead = false }: { c: SampleCard; lead?: boolean }) {
  // `lead`: the page's main picture, the top card beside the log-in and sign-up forms (DeckAside), so its photos load
  // first rather than lazily (measured 2026-12-21: the largest paint there at 1440px, and it waited as a lazy image).
  // Shown only from 1024px up there, so narrower screens fetch the smallest size.
  const first = lead ? ({ loading: "eager", fetchPriority: "high" } as const) : {};
  return (
    <DeckCardFrame
      heading="p"
      name={c.name}
      score={c.score}
      photos={
        <span className="relative block aspect-[3/4] overflow-hidden rounded-[6.2cqw] bg-blush-100">
          <Image src={c.after} alt="" fill sizes={lead ? "(min-width: 1024px) 320px, 1px" : "(min-width: 1024px) 320px, 260px"} className="object-cover" {...first} />
          <span className="ba-before bottom-[2.8cqw] left-[2.8cqw] w-1/4 rounded-[3.4cqw]">
            <Image src={c.before} alt="" fill sizes={lead ? "(min-width: 1024px) 80px, 1px" : "80px"} className="object-cover" {...first} />
          </span>
        </span>
      }
    />
  );
}
