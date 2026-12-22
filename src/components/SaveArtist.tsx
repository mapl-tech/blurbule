"use client";

import { useCallback, useLayoutEffect, useState, useTransition } from "react";
import { pickArtist, unpickArtist } from "@/app/actions/picks";
import { HeartBubbles } from "@/components/HeartBubbles";
import { Bookmark } from "@/components/icons";

/**
 * The bookmark on an artist's page, for a learner: saves them (the same as swiping right) and sends heart bubbles up the
 * screen every time (the user, 2026-12-12: "Every time they favourite"). Pressed again, it takes them off the Saved page and
 * puts them back in the deck. A bookmark, as all of Save is, so the heart only ever means a favourite look (the user,
 * 2026-12-20: "use a save icon for the save functionality").
 */
export function SaveArtist({ id, name, saved: initial }: { id: string; name: string; saved: boolean }) {
  const [saved, setSaved] = useState(initial);
  const [hearts, setHearts] = useState(0);
  const heartsDone = useCallback(() => setHearts(0), []);
  // Leaving the page hides it (Activity): the hearts stop there, and don't play again on coming back (the user, 2026-12-17).
  useLayoutEffect(() => () => setHearts(0), []);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  // Busy, not disabled: a disabled button drops keyboard focus, so whoever pressed it would be left nowhere.
  const toggle = () => {
    if (pending) return;
    const next = !saved;
    setError("");
    setSaved(next);
    if (next) setHearts((n) => n + 1);
    start(async () => {
      const r = next ? await pickArtist(id, "saved") : await unpickArtist(id);
      if ("error" in r) {
        setSaved(!next);
        setHearts(0);
        setError(r.error);
      }
    });
  };

  return (
    <div className="ml-auto flex flex-col items-end self-start">
      <button
        type="button"
        onClick={toggle}
        aria-disabled={pending || undefined}
        aria-pressed={saved}
        aria-label={`Save ${name}`}
        title={saved ? "Saved" : `Save ${name}`}
        className={`flex size-11 shrink-0 items-center justify-center rounded-full border transition-colors ${
          saved ? "border-rose-700 bg-rose-700 text-white hover:bg-rose-800" : "border-line bg-white text-rose-700 hover:bg-blush-50"
        }`}
      >
        <Bookmark filled={saved} className="size-5" />
      </button>
      {error && (
        <p role="alert" className="mt-2 max-w-48 text-right text-small text-rose-800">
          {error}
        </p>
      )}
      {hearts > 0 && <HeartBubbles key={hearts} name={name} onDone={heartsDone} />}
    </div>
  );
}
