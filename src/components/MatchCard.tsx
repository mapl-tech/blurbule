import Link from "next/link";
import type { Match } from "@/lib/queries";
import { CheckCircle } from "@/components/icons";
import { BeforeAfter, formatAllIn, looksCount } from "@/components/ui";

/**
 * One artist on a learner's shortlist: their top look, before and after, how alike you are, what you share,
 * and what they offer. The whole card links to the artist. Used on the matches page and in the home page's demo of it.
 */
export function MatchCard({ m, owned = 0, scored = true }: { m: Match; owned?: number; scored?: boolean }) {
  const first = m.name;
  return (
    <Link href={`/experts/${m.id}`} className="look-link h-full">
      <BeforeAfter before={m.cover_before} after={m.cover_after} name={first} size="sm" />
      <div className="mt-5 flex flex-1 flex-col">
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
        {m.reasons.length > 0 && (
        <ul role="list" className="mt-3 flex flex-wrap gap-1.5" aria-label={`What you share with ${first}`}>
          {m.reasons.slice(0, 3).map((r) => (
            <li key={r.label} className={r.strong ? "chip chip-strong" : "chip"}>
              {r.label}
            </li>
          ))}
        </ul>
        )}
        <p className="mt-auto pt-4 text-small text-ink-2">
          {looksCount(m.look_count, m.verified_looks)}
          {m.min_price !== null && (
            <>
              {m.look_count === 1 ? ", " : " from "}
              <span className="font-semibold text-ink tabular-nums">{formatAllIn(m.min_price)}</span>
            </>
          )}
          {m.live_enabled ? (m.min_price !== null ? ", live sessions too" : ", live sessions only") : ""}
        </p>
        {owned > 0 && (
          <p className="mt-2 inline-flex items-center gap-1.5 text-label font-semibold text-sage">
            <CheckCircle className="size-[18px]" />
            {owned} in your library
          </p>
        )}
      </div>
    </Link>
  );
}
