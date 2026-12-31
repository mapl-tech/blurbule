import Link from "next/link";
import type { Match } from "@/lib/queries";
import { CheckCircle } from "@/components/icons";
import { BeforeAfter } from "@/components/ui";

/**
 * One artist on a learner's shortlist: the look on their card (the one they starred), before and after, how alike you
 * are and what you share; what they offer is on their page (the user, 2026-12-20, of "2 looks (1 verified) from $16.97,
 * live sessions too": "remove this part"). The whole card links to the artist, saying which list it was opened from, so
 * the artist page's back link goes back there. Used on the Saved page, for the saved and the passed artists, each in a
 * white card of their own (PickedList). The words line up with the photo's edges, not inset from them as the Library's
 * are. No chips of what you share (the user, 2026-12-31, of "Warm undertone", "Almond eyes", "Hooded eyes": "remove this
 * from saved and passed"): the name and the match say it.
 */
export function MatchCard({ m, owned = 0, scored = true, from }: { m: Match; owned?: number; scored?: boolean; from?: "saved" | "passed" }) {
  const first = m.name;
  return (
    <Link href={from ? `/experts/${m.id}?from=${from}` : `/experts/${m.id}`} className="look-link flex-1">
      <BeforeAfter before={m.cover_before} after={m.cover_after} name={first} size="sm" />
      <div className="flex flex-1 flex-col pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="look-title display text-[24px] leading-tight text-ink">{m.name}</h2>
          </div>
          {/* Without a face profile (deleted) there is nothing to compare, so no score. */}
          {scored && (
            <p className="shrink-0 text-right leading-none">
              <span className="display block text-[30px] text-rose-700 tabular-nums">{m.score}%</span>
              <span className="text-tag text-ink-2">Blurbule match</span>
            </p>
          )}
        </div>
        {/* At the card's foot, so the cards in a row line up. */}
        {owned > 0 && (
          <p className="mt-auto inline-flex items-center gap-1.5 pt-4 text-label font-semibold text-sage">
            <CheckCircle className="size-[18px]" />
            {owned} in your library
          </p>
        )}
      </div>
    </Link>
  );
}
