"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { pickArtist, unpickArtist } from "@/app/actions/picks";
import { Bookmark, Cross, UndoArrow } from "@/components/icons";
import { HeartBubbles } from "@/components/HeartBubbles";

export type DeckItem = { id: string; name: string; score: number; card: ReactNode };
type Choice = "saved" | "passed";

/** Cards drawn at once: the one on top and two peeking out underneath, so it reads as a pile. */
const DRAWN = 3;
/** The narrowest the fit makes a card, in pixels: on a screen too short for even that, the page scrolls instead. */
const FIT_MIN = 200;
/** How long a card takes to leave or come back. */
const MOVE_MS = 300;
/** How long a saved card takes to fly into Saved, in the portal's side menu. */
const FLY_MS = 560;
/** The glints that burst off the Save button: ten, every 36 degrees, alternately near and far. */
const GLINTS = Array.from({ length: 10 }, (_, i) => (
  <i key={i} style={{ "--a": `${i * 36}deg`, "--d": i % 2 ? "38px" : "50px" } as CSSProperties} />
));

/** Where saved artists go: Saved in the portal's side menu, on a computer (a phone has no menu on screen to fly to). */
const savedLinks = () =>
  [...document.querySelectorAll<HTMLElement>('.portal-nav a[href="/saved"]')].filter((a) => a.getClientRects().length > 0);

/** Saved gives a little pop, with a glint, as a saved card lands in it. */
function popSaved() {
  for (const a of savedLinks()) {
    a.classList.remove("is-popping");
    void a.offsetWidth; // restart the animation if it's still running
    a.classList.add("is-popping");
    setTimeout(() => a.classList.remove("is-popping"), 900);
  }
}

const reduced = () => typeof window !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The learner's matches as a pile of cards, closest match on top. Swipe (or drag with a mouse) right to save an artist,
 * left to pass; the Save and Pass buttons and the arrow keys do the same, and Undo brings the last card back. Saved
 * artists wait on the Saved page; passed ones are listed there too, so nobody is lost to a slip of the thumb.
 * The answer is stored as the card leaves; if it can't be, the card comes back with a message.
 *
 * Next keeps a page someone leaves, hidden, and shows it again as it was when they come back (Activity). The pile starts
 * afresh from the server's matches each time they come back from a link (bfcacheId), so an artist put back in the deck
 * on the Saved page is there; Back and Forward still show it as they left it.
 */
/** `practice`: the tour's example cards (TourDeck): swipes, Save, Pass and Undo work as ever, and nothing is stored. */
export function SwipeDeck(props: { items: DeckItem[]; end: ReactNode; practice?: boolean }) {
  const { bfcacheId } = useRouter();
  return <Deck key={bfcacheId} {...props} />;
}

function Deck({ items, end, practice = false }: { items: DeckItem[]; end: ReactNode; practice?: boolean }) {
  const [queue, setQueue] = useState(items);
  const [history, setHistory] = useState<{ item: DeckItem; choice: Choice }[]>([]);
  const [leaving, setLeaving] = useState<string | null>(null);
  // A card brought back by Undo starts off to the side it left by, then glides in.
  const [entering, setEntering] = useState<{ id: string; choice: Choice } | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  // Bumped on each save, so the glint burst on the Save button plays again.
  const [burst, setBurst] = useState(0);
  // The artist just saved: hearts bubble up and off the screen (the user, 2026-12-12). Keyed by save, so each plays anew.
  const [hearts, setHearts] = useState<{ n: number; name: string } | null>(null);
  const heartsDone = useCallback(() => setHearts(null), []);
  // Leaving the page hides it (Activity): the hearts and the glints stop there, and don't play again on coming back
  // (the user, 2026-12-17).
  useLayoutEffect(
    () => () => {
      setHearts(null);
      setBurst(0);
    },
    [],
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const deckRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const acted = useRef(false);
  const drag = useRef<{ id: number; x: number; y: number; dx: number; dy: number; moved: boolean; vx: number; lastX: number; lastT: number } | null>(null);
  const dragged = useRef(false);

  const top = queue[0];

  const setProgress = (p: number) => deckRef.current?.style.setProperty("--progress", String(p));
  // How far the card leans toward Save or Pass, 0 to 1: that button grows to show what letting go will do.
  const lean = (save: number, pass: number) => {
    rootRef.current?.style.setProperty("--lean-save", String(save));
    rootRef.current?.style.setProperty("--lean-pass", String(pass));
  };

  // Once the pile has moved up a place, the cards underneath rest in their new places.
  useLayoutEffect(() => {
    setProgress(0);
  }, [queue]);

  // The whole card on the screen at once, with its buttons under it (the user, 2026-12-19: "in this case, shrink the
  // entire box to fit on the screen without scrolling"): the deck is as wide as leaves room, on the screen as it is with
  // the browser's bars showing (svh), for the photo whole in its frame, the name under it and the buttons; never wider than
  // its column (globals.css .deck), nor narrower than FIT_MIN. The name keeps to one line, so all but the photo is as
  // tall at any width, and the width the fit gives doesn't change what it measures.
  const topId = top?.id;
  useLayoutEffect(() => {
    const deck = deckRef.current;
    if (!deck || !topId) return;
    const screen = document.createElement("div");
    screen.style.cssText = "position:fixed;top:0;left:0;width:0;height:100svh;visibility:hidden;pointer-events:none";
    // A ruler, not part of the page: out of reach and unheard (made while the tour has the rest of the page inert too).
    screen.inert = true;
    screen.setAttribute("aria-hidden", "true");
    document.body.append(screen);
    const fit = () => {
      const card = deck.querySelector<HTMLElement>('[data-pos="0"] .deck-card');
      const photo = card?.querySelector<HTMLElement>("[data-deck-photo]");
      const controls = deck.nextElementSibling;
      if (!card || !photo || !(controls instanceof HTMLElement)) return;
      const below = parseFloat(getComputedStyle(deck).paddingBottom) + controls.offsetHeight + (parseFloat(getComputedStyle(controls).bottom) || 0);
      const room = screen.offsetHeight - (deck.getBoundingClientRect().top + window.scrollY) - below - (card.offsetHeight - photo.offsetHeight);
      deck.style.setProperty("--deck-w", `${Math.max(FIT_MIN, Math.floor((room * photo.offsetWidth) / photo.offsetHeight) + card.offsetWidth - photo.offsetWidth)}px`);
    };
    fit();
    // Again when the window changes size, or anything above the deck does (a notice, the fonts arriving).
    const watch = new ResizeObserver(fit);
    watch.observe(document.documentElement);
    addEventListener("resize", fit);
    return () => {
      watch.disconnect();
      removeEventListener("resize", fit);
      screen.remove();
    };
  }, [topId]);

  useEffect(() => {
    if (!entering) return;
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setEntering(null)));
    return () => cancelAnimationFrame(frame);
  }, [entering]);

  // When the last card goes, focus moves to what comes next rather than being lost with the buttons.
  useEffect(() => {
    if (!top && acted.current) endRef.current?.querySelector<HTMLElement>("h2, [data-focus]")?.focus();
  }, [top]);

  function choose(choice: Choice) {
    const item = queue[0];
    const el = topRef.current;
    if (!item || leaving) return;
    // The look on the card as it was chosen (DeckCard, DeckLooks), which the Saved and Passed lists then show.
    const lookId = el?.querySelector<HTMLElement>("[data-deck-look]")?.dataset.deckLook ?? null;
    acted.current = true;
    setError("");
    setLeaving(item.id);
    const dir = choice === "saved" ? 1 : -1;
    const still = reduced();
    // A saved card flies into Saved in the side menu; a passed one, or a saved one with nowhere to fly to (a phone),
    // leaves to its side.
    const target = choice === "saved" && !still ? savedLinks()[0] : undefined;
    const wait = still ? 0 : target ? FLY_MS : MOVE_MS;
    let flight: Animation | undefined;
    lean(choice === "saved" ? 1 : 0, choice === "passed" ? 1 : 0);
    if (el) {
      const d = drag.current;
      el.style.setProperty(choice === "saved" ? "--save" : "--pass", "1");
      if (target) {
        // From where the card is now (mid-drag, perhaps) to the middle of the link, rising a little on the way.
        const from = el.getBoundingClientRect();
        const to = target.getBoundingClientRect();
        const x = to.left + to.width / 2 - (from.left + from.width / 2 - (d?.dx ?? 0));
        const y = to.top + to.height / 2 - (from.top + from.height / 2 - (d?.dy ?? 0));
        const now = getComputedStyle(el).transform;
        el.style.transition = "none";
        flight = el.animate(
          [
            { transform: now === "none" ? "translate(0, 0)" : now, opacity: 1 },
            { transform: `translate(${x * 0.4}px, ${y * 0.4 - 48}px) scale(0.62) rotate(${dir * 8}deg)`, opacity: 1, offset: 0.45 },
            { transform: `translate(${x}px, ${y}px) scale(0.06) rotate(${dir * 14}deg)`, opacity: 0 },
          ],
          { duration: FLY_MS, easing: "cubic-bezier(.45,0,.3,1)", fill: "forwards" },
        );
      } else {
        const dy = d?.dy ?? 0;
        el.style.transition = wait ? `transform ${MOVE_MS}ms cubic-bezier(.3,.7,.4,1), opacity ${MOVE_MS}ms ease-out` : "none";
        el.style.transform = `translate(${dir * (innerWidth * 0.5 + el.offsetWidth)}px, ${dy}px) rotate(${dir * 18}deg)`;
      }
      el.style.opacity = "0";
    }
    if (choice === "saved" && !still) setBurst((n) => n + 1);
    setProgress(1);
    const next = queue[1];
    const failure = `${item.name} wasn’t ${choice === "saved" ? "saved" : "passed"}: we couldn’t reach Blurbule. Check your connection and try again.`;
    // If storing the answer fails, the card comes back on top: straight away if it has already gone, or once it has
    // finished leaving if the answer failed sooner than that.
    let gone = false;
    let failedEarly = false;
    (practice ? Promise.resolve({ ok: true as const }) : pickArtist(item.id, choice, lookId))
      .then((r) => {
        if ("error" in r) throw new Error(r.error);
      })
      .catch(() => {
        if (!gone) {
          failedEarly = true;
          return;
        }
        setQueue((q) => [item, ...q.filter((x) => x.id !== item.id)]);
        setHistory((h) => h.filter((x) => x.item.id !== item.id));
        setError(failure);
      });
    setTimeout(() => {
      gone = true;
      lean(0, 0);
      if (failedEarly) {
        flight?.cancel();
        if (el) {
          settle(el);
          el.style.opacity = "";
        }
        setLeaving(null);
        setError(failure);
        return;
      }
      if (target) popSaved();
      if (choice === "saved") setHearts((h) => ({ n: (h?.n ?? 0) + 1, name: item.name }));
      setQueue((q) => q.filter((x) => x.id !== item.id));
      setHistory((h) => [...h, { item, choice }]);
      setLeaving(null);
      setStatus(
        `${choice === "saved" ? `Saved ${item.name}.` : `Passed on ${item.name}.`} ${next ? `Next: ${next.name}${practice ? "" : `, ${next.score}% Blurbule match`}.` : "That’s everyone for now."}`,
      );
    }, wait);
  }

  function undo() {
    const last = history.at(-1);
    if (!last || leaving) return;
    acted.current = true;
    setError("");
    setHistory((h) => h.slice(0, -1));
    setQueue((q) => [last.item, ...q.filter((x) => x.id !== last.item.id)]);
    if (!reduced()) setEntering({ id: last.item.id, choice: last.choice });
    setStatus(`${last.item.name} is back on top.`);
    (practice ? Promise.resolve({ ok: true as const }) : unpickArtist(last.item.id))
      .then((r) => {
        if ("error" in r) throw new Error(r.error);
      })
      .catch(() => setError(`${last.item.name} is back in your deck here, but we couldn’t reach Blurbule to undo it. They’re still listed on your Saved page.`));
  }

  // Arrow keys: left passes, right saves, while you're on the deck (or nowhere in particular), not while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      const at = document.activeElement;
      const onDeck = !at || at === document.body || !!deckRef.current?.parentElement?.contains(at);
      if (!onDeck || (at instanceof HTMLElement && at.closest("input, select, textarea, [contenteditable]"))) return;
      e.preventDefault();
      choose(e.key === "ArrowRight" ? "saved" : "passed");
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  function threshold(el: HTMLElement) {
    return Math.min(140, el.offsetWidth * 0.32);
  }

  function follow(el: HTMLElement, dx: number, dy: number) {
    const rot = Math.max(-14, Math.min(14, dx * 0.06));
    el.style.transform = `translate(${dx}px, ${dy}px) rotate(${rot}deg)`;
    const p = Math.min(1, Math.abs(dx) / threshold(el));
    el.style.setProperty("--save", String(dx > 0 ? p : 0));
    el.style.setProperty("--pass", String(dx < 0 ? p : 0));
    lean(dx > 0 ? p : 0, dx < 0 ? p : 0);
    setProgress(p);
  }

  function settle(el: HTMLElement) {
    el.style.transition = "";
    el.style.transform = "";
    el.style.setProperty("--save", "0");
    el.style.setProperty("--pass", "0");
    deckRef.current?.classList.remove("is-dragging");
    lean(0, 0);
    setProgress(0);
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (leaving || (e.pointerType === "mouse" && e.button !== 0)) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, moved: false, vx: 0, lastX: e.clientX, lastT: e.timeStamp };
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    const el = e.currentTarget;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 8) return;
      // Mostly up and down is a scroll of the page, left to the browser (touch-action: pan-y).
      if (Math.abs(dy) > Math.abs(dx)) {
        drag.current = null;
        return;
      }
      d.moved = true;
      el.setPointerCapture(e.pointerId);
      el.style.transition = "none";
      deckRef.current?.classList.add("is-dragging");
    }
    const dt = Math.max(1, e.timeStamp - d.lastT);
    d.vx = (e.clientX - d.lastX) / dt;
    d.lastX = e.clientX;
    d.lastT = e.timeStamp;
    d.dx = dx;
    d.dy = dy * 0.2;
    follow(el, dx, d.dy);
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const el = e.currentTarget;
    if (!d.moved) {
      drag.current = null;
      return;
    }
    // A drag isn't a tap: the link on the card doesn't open.
    dragged.current = true;
    setTimeout(() => (dragged.current = false));
    deckRef.current?.classList.remove("is-dragging");
    const far = Math.abs(d.dx) > threshold(el);
    const flick = Math.abs(d.vx) > 0.6 && Math.abs(d.dx) > 40 && Math.sign(d.vx) === Math.sign(d.dx);
    if (far || flick) choose(d.dx > 0 ? "saved" : "passed");
    else settle(el);
    drag.current = null;
  }

  function onPointerCancel(e: PointerEvent<HTMLDivElement>) {
    if (drag.current?.moved) settle(e.currentTarget);
    drag.current = null;
  }

  const last = history.at(-1);

  return (
    <div ref={rootRef}>
      {error && (
        <p className="notice notice-error mb-4" role="alert">
          {error}
        </p>
      )}
      <p role="status" className="sr-only">
        {status}
      </p>

      {top ? (
        <>
          <div ref={deckRef} data-swipe-deck data-practice={practice ? "" : undefined} className="deck">
            {queue.slice(0, DRAWN).map((item, pos) => {
              const isTop = pos === 0;
              const enter = entering?.id === item.id ? entering : null;
              return (
                <div
                  key={item.id}
                  ref={isTop ? topRef : undefined}
                  data-pos={pos}
                  className="deck-slot"
                  inert={!isTop || leaving === item.id}
                  aria-hidden={!isTop || undefined}
                  style={
                    enter
                      ? { transform: `translate(${(enter.choice === "saved" ? 1 : -1) * 120}%, 0) rotate(${enter.choice === "saved" ? 18 : -18}deg)`, opacity: 0, transition: "none" }
                      : undefined
                  }
                  onPointerDown={isTop ? onPointerDown : undefined}
                  onPointerMove={isTop ? onPointerMove : undefined}
                  onPointerUp={isTop ? onPointerUp : undefined}
                  onPointerCancel={isTop ? onPointerCancel : undefined}
                  onClickCapture={
                    isTop
                      ? (e) => {
                          if (dragged.current) {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }
                      : undefined
                  }
                >
                  {isTop && (
                    <>
                      <span aria-hidden className="deck-stamp deck-stamp-save">
                        <Bookmark filled className="size-4" />
                        Save
                      </span>
                      <span aria-hidden className="deck-stamp deck-stamp-pass">
                        <Cross className="size-4" />
                        Pass
                      </span>
                    </>
                  )}
                  {item.card}
                </div>
              );
            })}
          </div>

          {/* Right after the deck, as the fit expects. The buttons stay pinned to the bottom of the screen while the card is taller than it. */}
          <div className="deck-controls grid grid-cols-[1fr_auto_1fr] items-start gap-3">
            <button type="button" data-deck-pass onClick={() => choose("passed")} className="deck-btn justify-self-end">
              <span className="deck-btn-face deck-btn-pass border border-line-strong bg-card text-ink">
                <Cross className="size-6" />
              </span>
              <span>
                Pass<span className="sr-only"> on {top.name}</span>
              </span>
            </button>
            <button type="button" onClick={undo} disabled={!last} className="deck-btn deck-btn-small">
              <span className="deck-btn-face text-rose-700">
                <UndoArrow className="size-5" />
              </span>
              <span>
                Undo
                {last && <span className="sr-only">: bring back {last.item.name}</span>}
              </span>
            </button>
            <button type="button" onClick={() => choose("saved")} className="deck-btn justify-self-start">
              <span className="deck-btn-face deck-btn-save relative bg-rose-700 text-white">
                <Bookmark className="size-6" />
                {burst > 0 && (
                  <span key={burst} aria-hidden className="glint-burst">
                    {GLINTS}
                  </span>
                )}
              </span>
              <span>
                Save<span className="sr-only"> {top.name}</span>
              </span>
            </button>
          </div>
          <p className="mt-2 text-center text-label text-ink-2 lg:mt-4">
            <span className="pointer-coarse:hidden">Or drag the card, or use the arrow keys: left to pass, right to save.</span>
            <span className="hidden pointer-coarse:inline">Or swipe the card: right to save, left to pass.</span>
          </p>
        </>
      ) : (
        <div ref={endRef}>
          {end}
          {last && (
            <p className="mt-4 text-center">
              <button type="button" onClick={undo} className="btn btn-ghost btn-sm gap-2">
                <UndoArrow className="size-[18px]" />
                Bring back {last.item.name}
              </button>
            </p>
          )}
        </div>
      )}
      {hearts && <HeartBubbles key={hearts.n} name={hearts.name} onDone={heartsDone} />}
    </div>
  );
}
