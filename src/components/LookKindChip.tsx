import { lookCoverage } from "@/lib/look-kinds";

/**
 * What a look covers, as a small pink tag: the same words wherever learners choose a look and pay for it, "Full look:
 * whole face" or "Partial look: lips only" (the user, 2026-12-20: "it should be clear to learners when they are tryint
 * to purchase a full look vs partial look"). As big as the Verified badge, which it can sit beside.
 */
export function LookKindChip({ kind, className = "" }: { kind: string | null | undefined; className?: string }) {
  return (
    // Rounded at 14px, not "full": on one line that's the same pill (a corner can't be rounder than half the tag's
    // height), and where a narrow space wraps the words, a rounded box rather than a lozenge.
    <span className={`inline-flex items-center rounded-[14px] bg-blush-200 px-2.5 py-0.5 text-tag font-semibold text-rose-800 ${className}`.trim()}>
      {lookCoverage(kind)}
    </span>
  );
}
