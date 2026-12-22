import type { ReactNode } from "react";
import { formatUsd } from "@/lib/money";

// The pieces of a list whose rows open to show their money: an artist's Earnings (studio/earnings) and a learner's
// Payments, which open the same way (the user, 2026-12-19: "the payments on the learner profile should drop down and
// exapnd the cost breakdown like earnings in the arrtist profile").

/** A chip's colours: amber while it waits on someone or a problem, the pink of every chip while it's on its way as planned, green once done, grey when there's nothing to do. */
export const CHIP_TONE = {
  wait: "bg-amber-soft text-amber",
  soon: "bg-blush-200 text-rose-800",
  done: "bg-sage-soft text-sage",
  off: "bg-paper-2 text-ink-2",
  bad: "bg-danger-soft text-danger",
} as const;

/** A row that opens: the whole row is the button (44px and up), its arrow turning as it opens. */
export const ROW_OPENER =
  "flex cursor-pointer list-none flex-col gap-2.5 px-4 py-4 text-small sm:px-5 [&::-webkit-details-marker]:hidden hover:bg-blush-100/50 focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-rose-700";
export const ROW_ARROW = "size-5 shrink-0 text-rose-700 transition-transform group-open:rotate-180 motion-reduce:transition-none";

/** An amount, with a minus when it came off. */
export const signedUsd = (cents: number) => (cents < 0 ? `−${formatUsd(-cents)}` : formatUsd(cents));

/** One line of a row's fees: what it is, and its amount (minus when it came off), or words in place of an amount. */
export type FeeLine = { label: string; cents?: number; text?: string; note?: string; total?: boolean };

/** A row's fees, as a list of label and amount, with its total underlined above it. */
export function FeeLines({ title, lines, children }: { title: string; lines: FeeLine[]; children?: ReactNode }) {
  return (
    <div className="min-w-0">
      <h3 className="text-label font-semibold text-ink-2">{title}</h3>
      {lines.length > 0 && (
        <dl className="mt-2 flex flex-col gap-1.5">
          {lines.map((l, i) => (
            <div key={i} className={`flex items-baseline justify-between gap-4 ${l.total ? "mt-1 border-t border-line pt-2 font-semibold text-ink" : "text-ink-2"}`}>
              <dt className="min-w-0 [overflow-wrap:anywhere]">
                {l.label}
                {l.note && <span className="block text-tag font-normal text-ink-3">{l.note}</span>}
              </dt>
              <dd className="shrink-0 tabular-nums text-ink">{l.text ?? signedUsd(l.cents ?? 0)}</dd>
            </div>
          ))}
        </dl>
      )}
      {children}
    </div>
  );
}
