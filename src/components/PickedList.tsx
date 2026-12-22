"use client";

import { useRef, useState, type ReactNode } from "react";
import { changePick } from "@/app/actions/picks";

export type PickedItem = { id: string; name: string; card: ReactNode };

/**
 * The artists on the Saved page, each with what can be done about them: a saved artist can be removed (they go to
 * Passed, so they're never lost); a passed one can be saved, or put back in the deck. The card leaves at once,
 * focus moves to the next card's buttons, and a message says where it went. Once none is left, `empty` shows instead.
 *
 * A card that left stays hidden only until the list comes back from the server without it. Pages keep their state when
 * someone leaves and comes back (Next's Activity), so a card hidden for good would stay hidden after it came back to
 * this list (the user, 2026-12-17: a passed artist they saved didn't show under Saved until they reloaded). The page
 * also gives each view its own list (key), so Saved and Passed never share what's hidden.
 *
 * Each artist sits in a white card of their own, as the Library's tutorials do (the user, 2026-12-20: "put this in
 * individual boxes like this", of the Library's tutorial cards; from 2026-12-18 they had shared one white card, as the
 * studio's looks do). The card lifts a little when the artist is pointed at, as the Library's do, but not over its
 * buttons, which do something else (globals.css .lift-card). With none left, `empty` shows on its own.
 */
export function PickedList({ items, view, empty }: { items: PickedItem[]; view: "saved" | "passed"; empty: ReactNode }) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  // New items from the server: forget the cards it no longer lists (their move went through).
  const [seen, setSeen] = useState(items);
  if (seen !== items) {
    setSeen(items);
    setGone((g) => (g.size ? new Set([...g].filter((id) => items.some((i) => i.id === id))) : g));
  }
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const listRef = useRef<HTMLUListElement>(null);
  const shown = items.filter((i) => !gone.has(i.id));

  function move(item: PickedItem, to: "saved" | "passed" | "deck", index: number) {
    setError("");
    setGone((g) => new Set(g).add(item.id));
    setStatus(
      to === "passed"
        ? `Removed ${item.name} from your saved artists. They’re on your Passed list.`
        : to === "saved"
          ? `Saved ${item.name}.`
          : `${item.name} is back in your deck.`,
    );
    requestAnimationFrame(() => {
      const rows = listRef.current?.querySelectorAll<HTMLElement>("li[data-item]");
      const next = rows?.length ? rows[Math.min(index, rows.length - 1)].querySelector<HTMLElement>("button") : null;
      (next ?? document.querySelector<HTMLElement>("h1"))?.focus();
    });
    const form = new FormData();
    form.set("expert", item.id);
    form.set("to", to);
    const restore = (message: string) => {
      setGone((g) => {
        const n = new Set(g);
        n.delete(item.id);
        return n;
      });
      setStatus("");
      setError(message);
    };
    changePick(form)
      .then((r) => {
        if ("error" in r) restore(`${item.name} hasn’t moved. ${r.error}`);
      })
      .catch(() => restore(`We couldn’t reach Blurbule, so ${item.name} hasn’t moved. Check your connection and try again.`));
  }

  return (
    <>
      <p role="status" className="sr-only">
        {status}
      </p>
      {error && (
        <p className="notice notice-error mb-6" role="alert">
          {error}
        </p>
      )}
      {shown.length === 0 && empty}
      {shown.length > 0 && (
        <ul ref={listRef} role="list" className="grid gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 lg:gap-6">
          {shown.map((item, i) => (
            <li key={item.id} data-item className="lift-card card flex flex-col rounded-[28px] p-3">
              {item.card}
              {/* In line with the card's words and photo (MatchCard). */}
              <div className="mt-4 flex flex-wrap gap-2 pb-1">
                {view === "saved" ? (
                  <button type="button" onClick={() => move(item, "passed", i)} className="btn btn-secondary btn-sm">
                    Remove<span className="sr-only"> {item.name} from saved</span>
                  </button>
                ) : (
                  <>
                    <button type="button" onClick={() => move(item, "saved", i)} className="btn btn-primary btn-sm">
                      Save<span className="sr-only"> {item.name}</span>
                    </button>
                    <button type="button" onClick={() => move(item, "deck", i)} className="btn btn-ghost btn-sm">
                      Put back in my deck<span className="sr-only">: {item.name}</span>
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
