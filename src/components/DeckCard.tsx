import Link from "next/link";
import type { ReactNode } from "react";
import type { Match } from "@/lib/queries";
import type { MatchReason } from "@/lib/face";
import { CheckCircle } from "@/components/icons";
import { BeforeAfter, formatAllIn, looksCount } from "@/components/ui";

/**
 * One artist on the swipe deck: their top look, before and after, how alike you are and what you share, then
 * one row that opens their page. Sized so the card and the buttons under it fit a phone screen together.
 */
export function DeckCard({ m, owned = 0, first = false }: { m: Match; owned?: number; first?: boolean }) {
  return (
    <DeckCardFrame
      name={m.name}
      score={m.score}
      reasons={m.reasons}
      photos={<BeforeAfter before={m.cover_before} after={m.cover_after} name={m.name} priority={first} />}
      extra={
        owned > 0 && (
          <p className="mt-3 inline-flex items-center gap-1.5 text-label font-semibold text-sage">
            <CheckCircle className="size-[18px]" />
            {owned} in your library
          </p>
        )
      }
      // Not draggable: pressing on it and moving would drag the link itself (as a browser does) instead of the card.
      last={
        <Link href={`/experts/${m.id}`} draggable={false} className={`group ${DECK_CARD_LAST} rounded-[12px] hover:bg-blush-100`}>
          <span>
            {looksCount(m.look_count, m.verified_looks)}
            {m.min_price !== null && (
              <>
                {m.look_count === 1 ? ", " : " from "}
                <span className="font-semibold text-ink tabular-nums">{formatAllIn(m.min_price)}</span>
              </>
            )}
            {m.live_enabled ? (m.min_price !== null ? ", live sessions too" : ", live sessions only") : ""}
          </span>
          <span className="sr-only">: see {m.name}&rsquo;s page</span>
          <DeckCardChevron className="transition-transform group-hover:translate-x-0.5" />
        </Link>
      }
    />
  );
}

/** The card's last row: what the artist teaches, with a chevron to their page. */
export const DECK_CARD_LAST = "mt-auto -mx-2 flex min-h-12 items-center justify-between gap-3 px-2 pt-1 text-small text-ink-2";

export function DeckCardChevron({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`size-5 shrink-0 text-rose-700 ${className}`}>
      <path d="M7.5 4.5 13 10l-5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * A deck card's frame and type: the photos, then the name and match, what you share (three things at most) and a last
 * row. The deck fills it with an artist (DeckCard); the home page's picture of the deck (DeckDemo) with sample cards,
 * so the picture can't drift from the real thing.
 */
export function DeckCardFrame({
  name,
  score,
  reasons,
  photos,
  badge,
  extra,
  last,
  heading: Heading = "h2",
}: {
  name: string;
  score: number;
  reasons: MatchReason[];
  photos: ReactNode;
  badge?: ReactNode;
  extra?: ReactNode;
  last: ReactNode;
  /** A picture of a card, outside the deck, isn't a heading of the page it sits on. */
  heading?: "h2" | "p";
}) {
  return (
    <article aria-label={`${name}, ${score}% Blurbule match`} className="deck-card flex h-full flex-col rounded-[24px] border border-line bg-card p-3 shadow-lift">
      {photos}
      <div className="flex flex-1 flex-col px-2 pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Heading className="display text-[26px] leading-tight text-balance text-ink">{name}</Heading>
            {badge}
          </div>
          <p className="shrink-0 text-right leading-none">
            <span className="display block text-[32px] text-rose-700 tabular-nums">{score}%</span>
            <span className="text-tag text-ink-2">Blurbule match</span>
          </p>
        </div>
        <ul role="list" className="mt-3 flex flex-wrap gap-1.5" aria-label={`What you share with ${name}`}>
          {reasons.slice(0, 3).map((r) => (
            <li key={r.label} className={r.strong ? "chip chip-strong" : "chip"}>
              {r.label}
            </li>
          ))}
        </ul>
        {extra}
        {last}
      </div>
    </article>
  );
}
