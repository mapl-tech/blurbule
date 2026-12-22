"use client";

import { useState, type ReactNode } from "react";

type Show = "all" | "tutorial" | "live";

const OPTIONS: { key: Show; label: string }[] = [
  { key: "all", label: "All" },
  { key: "tutorial", label: "Tutorials" },
  { key: "live", label: "Live sessions" },
];

/**
 * The artist's looks, all of them or only those taught one way (the user, 2026-12-20: "put here a filter s someone can
 * see tutorials vs live sessions"): a look taught both ways is in both, and one not set up yet only in All. The looks
 * stay on the page and the others are hidden (globals.css .look-filter, by each look's data-tutorial and data-live), so
 * the choice is instant. `counts`: how many are taught each way, to say so when none are. `action`: the page's New look,
 * at the other end of the pills' row (the user, 2026-12-20: "put the 'add new look' button on same row as this"); the
 * page shows it there from 640px, and above the pills on phones, where the four don't fit in one row.
 */
export function LookKindFilter({ counts, action, children }: { counts: Record<Exclude<Show, "all">, number>; action?: ReactNode; children: ReactNode }) {
  const [show, setShow] = useState<Show>("all");
  return (
    <>
      <div className="mt-5 flex items-center justify-between gap-3">
        <div role="group" aria-label="Show looks" className="flex flex-wrap gap-1.5 sm:gap-2">
          {OPTIONS.map((o) => (
            <button key={o.key} type="button" aria-pressed={show === o.key} onClick={() => setShow(o.key)} className="spot-bundle filter-pill">
              {o.label}
            </button>
          ))}
        </div>
        {action}
      </div>
      <div data-show={show} className="look-filter">
        {children}
      </div>
      <p role="status" className="mt-4 text-small text-ink-2 empty:mt-0">
        {show !== "all" && counts[show] === 0
          ? show === "tutorial"
            ? "None of your looks are sold as a tutorial yet."
            : "None of your looks are taught live yet."
          : ""}
      </p>
    </>
  );
}
