"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { photoSrcSet } from "@/lib/media";

type Pair = { angle: string; before: string | null; after: string | null };

/** Before and after side by side, cut like one photo in two. With more than one angle, tabs switch between them. */
export function AngleViewer({ pairs, name }: { pairs: Pair[]; name: string }) {
  const available = pairs.filter((p) => p.before || p.after);
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = available[active];
  if (!current) return null;
  const several = available.length > 1;

  // Arrow keys, Home and End move between tabs, as in any tab list.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const last = available.length - 1;
    const next = { ArrowRight: active === last ? 0 : active + 1, ArrowLeft: active === 0 ? last : active - 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  }

  return (
    <div>
      {several && (
        <div role="tablist" aria-label="Angle" className="mb-3 flex gap-2" onKeyDown={onKeyDown}>
          {available.map((p, i) => (
            <button
              key={p.angle}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              id={`angle-tab-${i}`}
              role="tab"
              type="button"
              aria-selected={i === active}
              aria-controls="angle-panel"
              tabIndex={i === active ? 0 : -1}
              onClick={() => setActive(i)}
              className={`option-pill ${i === active ? "!border-berry !bg-berry-soft !text-berry font-semibold" : ""}`}
            >
              {p.angle}
            </button>
          ))}
        </div>
      )}
      <div
        id="angle-panel"
        {...(several ? { role: "tabpanel", "aria-labelledby": `angle-tab-${active}` } : {})}
        className="grid grid-cols-2 gap-2"
      >
        {(
          [
            ["Before", current.before],
            ["After", current.after],
          ] as const
        ).map(([tag, src], i) => (
          <figure
            key={tag}
            className="relative aspect-[4/5] overflow-hidden bg-blush-100"
            style={{ borderRadius: i === 0 ? "26px 6px 6px 26px" : "6px 26px 26px 6px" }}
          >
            {src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={src}
                srcSet={photoSrcSet(src)}
                sizes="(min-width: 1024px) 300px, 50vw"
                alt={`${name} ${tag === "Before" ? "without makeup" : "wearing this look"}${several ? `, ${current.angle.toLowerCase()} view` : ""}`}
                className="size-full object-cover"
                fetchPriority={tag === "After" ? "high" : undefined}
              />
            ) : (
              <span className="flex size-full items-center justify-center px-4 text-center text-ink-3">
                No {tag.toLowerCase()} photo{several ? " for this angle" : ""}
              </span>
            )}
            <figcaption className="photo-tag">{tag}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
