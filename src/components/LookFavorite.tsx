"use client";

import { useEffect, useState, useTransition, type MouseEvent } from "react";
import { favoriteLook } from "@/app/actions/favorites";
import { Heart } from "@/components/icons";

/** Hearts for the same look on one page (in both of an artist's boxes, say) stay alike: a change is told to the others. */
const CHANGED = "look-favorite";

/**
 * The heart on a look's photo, on the artist's page only: a learner favourites the looks they like there, and their
 * favourites stand out (the user, 2026-12-20: "i want the learners to be able to look through artist looks and favorite
 * ones they like so when they go on the artist page they can see which ones they like (it stands out)"; and, the same
 * day, "remove top right heart from card deck - should only be on artist page looks"). It fills at once, and goes back,
 * saying why, if Blurbule can't be reached. It's for the look alone: saving the artist is the bookmark.
 */
export function LookFavorite({
  lookId,
  title,
  on: initial,
  onChange,
  className = "",
}: {
  lookId: string;
  title: string;
  on: boolean;
  onChange?: (on: boolean) => void;
  className?: string;
}) {
  const [on, setOn] = useState(initial);
  const [said, setSaid] = useState("");
  const [pending, start] = useTransition();

  useEffect(() => {
    const heard = (e: Event) => {
      const d = (e as CustomEvent<{ lookId: string; on: boolean }>).detail;
      if (d.lookId === lookId) setOn(d.on);
    };
    addEventListener(CHANGED, heard);
    return () => removeEventListener(CHANGED, heard);
  }, [lookId]);

  const set = (v: boolean) => {
    setOn(v);
    onChange?.(v);
    dispatchEvent(new CustomEvent(CHANGED, { detail: { lookId, on: v } }));
  };

  // Busy, not disabled: a disabled button drops keyboard focus.
  const toggle = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (pending) return;
    const next = !on;
    set(next);
    setSaid(next ? `${title} is one of your favourites.` : `${title} is no longer one of your favourites.`);
    start(async () => {
      const r = await favoriteLook(lookId, next).catch(() => ({ error: "We couldn’t reach Blurbule. Check your connection and try again." }));
      if ("error" in r) {
        set(!next);
        setSaid(r.error);
      }
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={toggle}
        aria-pressed={on}
        aria-disabled={pending || undefined}
        aria-label={`Favourite ${title}`}
        title={on ? "One of your favourites" : "Favourite this look"}
        data-look-favorite
        // The focus ring has a white edge under it, so it shows on a dark photo as on a light one.
        className={`grid size-11 place-items-center rounded-full shadow-[0_1px_6px_color-mix(in_srgb,var(--cocoa)_30%,transparent)] transition-colors focus-visible:shadow-[0_0_0_2px_white] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 motion-reduce:transition-none ${
          on ? "bg-rose-700 text-white hover:bg-rose-800" : "bg-white/90 text-rose-700 hover:bg-white"
        } ${className}`}
      >
        <Heart filled={on} className="size-5" />
      </button>
      <span className="sr-only" role="status">
        {said}
      </span>
    </>
  );
}
