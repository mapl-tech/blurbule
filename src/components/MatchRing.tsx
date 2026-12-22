/**
 * A match score as a ring that fills to the score, with the number in the middle; with no score, an empty ring and a
 * question mark (someone who hasn't matched yet). The words beside it say what it is.
 */
/**
 * size: "md" 72px, "lg" 96px, "auto" (md on phones, lg from tablets up), or "hero": the artist page's head card, 80px on
 * phones, 96px from tablets and 112px on computers. The filled part is drawn in the buttons' coral-to-rose (--grad-cta);
 * `id` names its gradient, so two rings on one page each keep their own.
 */
export function MatchRing({ score, size = "lg", id }: { score: number | null; size?: "md" | "lg" | "auto" | "hero"; id?: string }) {
  const r = 44;
  const c = 2 * Math.PI * r;
  const filled = score === null ? 0 : (Math.max(0, Math.min(100, score)) / 100) * c;
  const grad = `match-ring-${id ?? size}`;
  const box = {
    lg: "size-24",
    md: "size-[72px]",
    auto: "size-[72px] md:size-24",
    hero: "size-20 md:size-24 lg:size-28",
  }[size];
  const number = {
    lg: "text-[26px]",
    md: "text-[20px]",
    auto: "text-[20px] md:text-[26px]",
    hero: "text-[22px] md:text-[26px] lg:text-[30px]",
  }[size];
  return (
    <div className={`relative grid shrink-0 place-items-center ${box}`} aria-hidden="true">
      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full -rotate-90">
        <defs>
          <linearGradient id={grad} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#cf3a22" />
            <stop offset="100%" stopColor="#c4155f" />
          </linearGradient>
        </defs>
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--blush-200)" strokeWidth="8" />
        {filled > 0 && (
          <circle cx="50" cy="50" r={r} fill="none" stroke={`url(#${grad})`} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${filled} ${c}`} />
        )}
      </svg>
      <span className={`display leading-none tracking-[-0.03em] text-ink tabular-nums ${number}`}>{score === null ? "?" : `${score}%`}</span>
    </div>
  );
}
