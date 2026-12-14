import type { BadgeState } from "@/lib/admin-checklists";
import { formatInZone } from "@/lib/zones";

/*
 * Whether a tutorial has been awarded the Verified badge (lib/admin-checklists.ts verifiedBadgeState), in the same words
 * on every admin page: "Awarded", with when and whose checklist, or "Not awarded", with why. A last line says when its
 * page doesn't match yet: the badge learners see still follows our team's checks until it's built. "Removed": our team
 * took it off (the user, 2026-12-13), with when, who and why. The words carry it;
 * the colour only backs them up.
 */

const date = (iso: string, tz: string) => formatInZone(iso, tz, { month: "short", day: "numeric" });

export function BadgeChip({ b, tz }: { b: BadgeState; tz: string }) {
  const awarded = b.state === "awarded";
  const tone = awarded ? "bg-sage-soft text-sage" : b.state === "removed" ? "bg-danger-soft text-danger" : "bg-paper-2 text-ink-2";
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <span className={`inline-block max-w-full rounded-[10px] px-2.5 py-0.5 text-tag font-semibold ${tone}`}>
        {awarded ? "Awarded" : b.state === "removed" ? "Removed" : "Not awarded"}
      </span>
      <span className="text-tag text-ink-2">
        {awarded ? `${date(b.at, tz)}, from ${b.learner}’s checklist` : b.state === "removed" ? `${date(b.at, tz)}, by ${b.by}` : b.why}
      </span>
      {b.state === "removed" && b.note && (
        <span className="line-clamp-3 text-tag text-ink-2" title={b.note}>
          Why: {b.note}
        </span>
      )}
      {awarded && !b.shown && <span className="text-tag text-ink-2">Not on its page yet</span>}
      {!awarded && b.shown && <span className="text-tag font-semibold text-amber">Its page shows a badge from a team check</span>}
    </span>
  );
}

/** The same in a few words, for a sentence. */
export function badgeWords(b: BadgeState) {
  if (b.state === "awarded") return `Verified badge awarded${b.shown ? "" : " (not on its page yet)"}`;
  const page = b.shown ? " (its page shows one from a team check)" : "";
  return b.state === "removed" ? `Verified badge removed by our team${page}` : `Verified badge not awarded${page}`;
}
