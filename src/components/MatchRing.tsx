/**
 * A match score as a ring that fills to the score, with the number in the middle; with no score, an empty ring and a
 * question mark (someone who hasn't matched yet). The words beside it say what it is.
 */
/** size: "md" 72px, "lg" 96px, or "auto": md on phones, lg from tablets up. */
export function MatchRing({ score, size = "lg" }: { score: number | null; size?: "md" | "lg" | "auto" }) {
  const r = 44;
  const c = 2 * Math.PI * r;
  const filled = score === null ? 0 : (Math.max(0, Math.min(100, score)) / 100) * c;
  return (
    <div
      className={`relative grid shrink-0 place-items-center ${size === "lg" ? "size-24" : size === "md" ? "size-[72px]" : "size-[72px] md:size-24"}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--blush-200)" strokeWidth="8" />
        {filled > 0 && (
          <circle cx="50" cy="50" r={r} fill="none" stroke="var(--rose-700)" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${filled} ${c}`} />
        )}
      </svg>
      <span
        className={`display leading-none text-ink tabular-nums ${size === "lg" ? "text-[26px]" : size === "md" ? "text-[20px]" : "text-[20px] md:text-[26px]"}`}
      >
        {score === null ? "?" : `${score}%`}
      </span>
    </div>
  );
}
