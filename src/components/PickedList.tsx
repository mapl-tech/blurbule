"use client";

import { useRef, useState, type ReactNode } from "react";
import { changePick } from "@/app/actions/picks";

export type PickedItem = { id: string; name: string; card: ReactNode };

/**
 * The artists on the Saved page, each with what can be done about them: a saved artist can be removed (they go to
 * Passed, so they're never lost); a passed one can be saved, or put back in the matches deck. The card leaves at once,
 * focus moves to the next card's buttons, and a message says where it went. Once none is left, `empty` shows instead.
 */
export function PickedList({ items, view, empty }: { items: PickedItem[]; view: "saved" | "passed"; empty: ReactNode }) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const listRef = useRef<HTMLUListElement>(null);
  const shown = items.filter((i) => !gone.has(i.id));

  function move(item: PickedItem, to: "saved" | "passed" | "deck", index: number) {
    setError("");
    setGone((g) => new Set(g).add(item.id));
    setStatus(
      to === "passed"
        ? `Removed ${item.name} from your saved artists. They're on your Passed list.`
        : to === "saved"
          ? `Saved ${item.name}.`
          : `${item.name} is back in your matches deck.`,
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
        if ("error" in r) restore(`${item.name} hasn't moved. ${r.error}`);
      })
      .catch(() => restore(`We couldn't reach Blurbule, so ${item.name} hasn't moved. Check your connection and try again.`));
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
        <ul ref={listRef} role="list" className="grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((item, i) => (
            <li key={item.id} data-item className="flex flex-col">
              {item.card}
              <div className="mt-4 flex flex-wrap gap-2">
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
                      Put back in my matches<span className="sr-only">: {item.name}</span>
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
