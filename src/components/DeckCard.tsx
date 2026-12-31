import Link from "next/link";
import type { ReactNode } from "react";
import type { DeckLook, Match } from "@/lib/queries";
import { BeforeAfter } from "@/components/ui";
import { DeckLooks } from "@/components/DeckLooks";

/**
 * One artist on the swipe deck: their looks (the finished photo whole, the bare face in its corner), the one they
 * starred first and the others a tap away (DeckLooks; the user, 2026-12-20), then their name, which opens their page,
 * with how alike you are in a chip under it. Nothing else (the user, 2026-12-19: "remove
 * this info from the deck", of what you share and of what they teach, at what price; then, of how many of their
 * tutorials you own: "remove this "2 in your library" then, so the only content is the name and match chip"): the photo
 * makes the card, and their page has the rest. So every card is as tall as the others, and none is stretched to the
 * pile's tallest with a gap under its chip. Where the card is taller than the screen, Pass, Undo and Save stay pinned to
 * the foot of it (globals.css, .deck-controls).
 */
export function DeckCard({ m, looks = [], first = false, from }: { m: Match; looks?: DeckLook[]; first?: boolean; from?: "browse" }) {
  const photo = (before: string | null, after: string | null, eager: boolean, key?: string) => (
    <BeforeAfter key={key} size="deck" before={before} after={after} name={m.name} priority={eager} sizes="(min-width: 1024px) 400px, 92vw" />
  );
  return (
    <DeckCardFrame
      name={m.name}
      score={m.score}
      href={from ? `/experts/${m.id}?from=${from}` : `/experts/${m.id}`}
      photos={
        looks.length > 1 ? (
          <DeckLooks photos={looks.map((l, i) => photo(l.photo_before, l.photo_front, first && i === 0, l.id))} looks={looks.map(({ id, title }) => ({ id, title }))} />
        ) : (
          // The look on the card, so a save or pass keeps it (SwipeDeck), as DeckLooks names the one showing.
          <div data-deck-look={m.cover_look_id ?? undefined}>{photo(m.cover_before, m.cover_after, first)}</div>
        )
      }
    />
  );
}

export function DeckCardChevron({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`size-5 shrink-0 text-rose-700 ${className}`}>
      <path d="M7.5 4.5 13 10l-5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * A deck card's frame and type: the photos, then the name with the match in a chip under it. The deck fills it with an
 * artist (DeckCard); the home page's picture of the deck (DeckDemo) with sample cards, so the picture can't drift from
 * the real thing.
 */
export function DeckCardFrame({
  name,
  score,
  photos,
  href,
  heading: Heading = "h2",
  example = false,
}: {
  name: string;
  score: number;
  photos: ReactNode;
  /** The artist's page, opened by the name. A picture of a card has none: its name looks the same and opens nothing. */
  href?: string;
  /** A picture of a card, outside the deck, isn't a heading of the page it sits on. */
  heading?: "h2" | "p";
  /** One of the tour's made-up artists (TourDeck): the chip says so, in place of a match. */
  example?: boolean;
}) {
  const row = "-mx-2 flex min-h-12 items-center justify-between gap-3 rounded-[12px] px-2";
  // Not draggable: pressing on the link and moving would drag the link itself (as a browser does) instead of the card.
  return (
    // In a box as wide as itself, so its corners, the photo's, the chip and the name can be shares of its width (cqw): a
    // card the fit makes smaller keeps the look of the home page's picture of the deck (the user, 2026-12-19: "use this
    // border radius").
    <div className="h-full [container-type:inline-size]">
      <article aria-label={example ? `${name}, example artist` : `${name}, ${score}% Blurbule match`} className="deck-card flex h-full flex-col rounded-[6.8cqw] border border-line bg-card p-3 shadow-lift">
        {/* The finished look whole and as wide as the card, never cropped (the user, 2026-12-19: "the photo shouldnt be
            cutoff, everything should be contained in what you see"). */}
        <div data-deck-photo className="relative">
          {photos}
        </div>
        <div className="flex flex-1 flex-col px-2 pt-2 pb-1">
          <Heading className="display text-[clamp(20px,8cqw,26px)] leading-tight text-ink">
            {href ? (
              <Link href={href} draggable={false} className={`group ${row} hover:bg-blush-100`}>
                <span title={name} className="min-w-0 truncate">{name}</span>
                <DeckCardChevron className="transition-transform group-hover:translate-x-0.5" />
              </Link>
            ) : (
              <span className={row}>
                <span title={name} className="min-w-0 truncate">{name}</span>
                <DeckCardChevron />
              </span>
            )}
          </Heading>
          {/* The match in a chip under the name (the user, 2026-12-19: "put the chip under the name instead since there
              is space now"), in the colours of the site's strong chips, as the reasons for a match wear them ("change
              the chip to this color scheme"): tangerine-deep on blush-200, 6.1:1. */}
          <p className="self-start rounded-full bg-blush-200 px-3 py-1.5 text-[clamp(12px,3.9cqw,14px)] leading-none font-semibold text-rose-800">
            {example ? (
              "Example artist"
            ) : (
              <>
                <span className="tabular-nums">{score}%</span> Blurbule match
              </>
            )}
          </p>
        </div>
      </article>
    </div>
  );
}
