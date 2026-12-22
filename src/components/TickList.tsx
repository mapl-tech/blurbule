import { Check } from "@/components/icons";

/**
 * What a live session gives, as it's built: the products once it's over (sessions/[id]), and the replay. The same words
 * on the artist's page and the look's page (the user, 2026-12-20: "design the checkmarks and accompanying text better",
 * then "match the other pages too"). The booking page went back to its plain ticks ("revert just this part to the
 * previous design").
 */
export const LIVE_GIVES: readonly (readonly [string, string])[] = [
  ["The full product list", "Every shade, and where to buy it, after your session."],
  ["A replay to keep", "It stays in your library: watch it as many times as you like."],
];

/**
 * A list of what you get: the home page's olive tick (the user, 2026-12-20: "change the pink checkmark to the hero one";
 * it had been a white tick in a coral circle), level with a short lead, and a line about it under the lead. `className`
 * places it and spaces its lines (its gaps, columns and panel); `lineSize` sizes the line under each lead (15px unless
 * a page asks for more: the artist page's is 16px, as its other reading text is on phones).
 */
export function TickList({ items, className = "", lineSize = "text-small" }: { items: readonly (readonly [string, string])[]; className?: string; lineSize?: string }) {
  return (
    <ul role="list" className={`grid ${className}`.trim()}>
      {items.map(([lead, line]) => (
        <li key={lead} className="flex items-start gap-2">
          {/* 16px, centred on the lead's 24px line. */}
          <Check className="mt-1 size-4 text-olive-ink" />
          <p className={`${lineSize} text-ink-2`}>
            <span className="block text-body leading-6 font-semibold text-ink">{lead}</span>
            <span className="mt-0.5 block text-pretty">{line}</span>
          </p>
        </li>
      ))}
    </ul>
  );
}
