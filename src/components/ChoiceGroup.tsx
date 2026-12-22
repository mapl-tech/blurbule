"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * One question on the face profile (a feature, the undertone, the skin type) as a card of picture tiles (the user,
 * 2026-12-20: "When something isnt selected it needs to be clear for the user what isnt seected and when they hover
 * over an option there needs to be a popup that explains what the option is with a picture").
 *
 * - A question with no answer says so in words and with a dashed outline, never by colour alone: "Choose one", or
 *   "Choose one to continue" once Continue was pressed without it. An answered one shows a tick.
 * - Pointing at an option, or reaching it with the keyboard, opens a popup with its picture and what it means. The
 *   popup stays while the pointer is on it and Esc closes it (WCAG 1.4.13). Its words are also the option's
 *   description for screen readers.
 * - Phones and tablets have no hover: the chosen option's picture and meaning show under the tiles instead.
 */

export type Choice = {
  value: string;
  label: string;
  /** What it means: read out with the option, in its popup, and under the tiles once it's chosen. */
  help: string;
  /** The drawing, on the tile and larger in the popup. */
  art: ReactNode;
  /** A line shown on the tile itself, for cards whose meaning is the point (undertone, skin type). */
  hint?: string;
  /** A small tag in the popup, e.g. "From your photo". */
  tag?: string;
};

/** The id of a question's group, to move focus to it. */
export const choiceGroupId = (name: string) => `choose-${name}`;

/**
 * Brings a question into view and focuses it, so screen readers announce it. A question drawn by another component
 * (the shade list) is found by its inputs' name.
 */
export function focusChoiceGroup(name: string) {
  let el = document.getElementById(choiceGroupId(name));
  if (!el) {
    el = document.querySelector<HTMLInputElement>(`input[name="${CSS.escape(name)}"]`)?.closest("fieldset") ?? null;
    if (el && !el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  }
  if (!el) return;
  const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
}

/** "a", "a and b", "a, b and c" */
export function andList(words: string[]) {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

// One popup on the page at a time, whichever question it belongs to: opening one tells the others to close.
const POPUP_EVENT = "choice-popup";

type Tip = { value: string; anchor: HTMLElement; via: "pointer" | "focus" };

function Tick({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden focusable="false">
      <path d="M3.5 8.4l2.9 2.9L12.6 5" />
    </svg>
  );
}

export function ChoiceGroup({
  name,
  legend,
  intro,
  chip,
  choices,
  value,
  onChange,
  nudged = false,
  kind = "tiles",
  explain = false,
  wide = false,
}: {
  /** The radios' name, also the group's id. */
  name: string;
  legend: string;
  /** A line under the question. */
  intro?: ReactNode;
  /** A short tag beside the question, e.g. what the photo read. */
  chip?: ReactNode;
  choices: Choice[];
  value: string | null | undefined;
  onChange: (value: string) => void;
  /** Continue was pressed while this was unanswered. */
  nudged?: boolean;
  /** Square picture tiles, or wider cards with a line of their own. */
  kind?: "tiles" | "cards";
  /** Show what the chosen option means under the tiles. */
  explain?: boolean;
  /** Takes the whole row of a two-column grid. */
  wide?: boolean;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const answered = !!value && choices.some((c) => c.value === value);
  const state = answered ? "done" : nudged ? "nudged" : "open";
  const chosen = choices.find((c) => c.value === value);

  const [tip, setTip] = useState<Tip | null>(null);
  // Set when this question gets its first answer here, so its tick is drawn in then and not for answers the page
  // opened with.
  const [fresh, setFresh] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);
  // One timer: a popup about to open (`aiming` names its option) or about to close.
  const timer = useRef<number | null>(null);
  const aiming = useRef<string | null>(null);

  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    aiming.current = null;
  };
  const close = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    aiming.current = null;
    setTip(null);
  }, []);
  function open(next: Tip) {
    clearTimer();
    window.dispatchEvent(new CustomEvent(POPUP_EVENT, { detail: uid }));
    setTip(next);
  }
  function closeSoon() {
    clearTimer();
    timer.current = window.setTimeout(close, 160);
  }
  // The pointer moving on an option opens its popup after a short pause: sweeping across the tiles, or crossing one on
  // the way into an open popup, doesn't swap it, and the page scrolling under a still pointer opens nothing.
  function aim(value: string, anchor: HTMLElement) {
    if (tip?.value === value && tip.via === "pointer") return clearTimer();
    if (aiming.current === value) return;
    clearTimer();
    aiming.current = value;
    timer.current = window.setTimeout(() => open({ value, anchor, via: "pointer" }), tip ? 150 : 90);
  }

  useEffect(() => {
    const onOther = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== uid) close();
    };
    window.addEventListener(POPUP_EVENT, onOther);
    return () => {
      window.removeEventListener(POPUP_EVENT, onOther);
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [uid, close]);

  // Esc closes the popup without moving the pointer or the focus.
  useEffect(() => {
    if (!tip) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [tip, close]);

  // Above the option, or below it when the header leaves no room, kept inside the window, and following it on scroll.
  useLayoutEffect(() => {
    if (!tip) return;
    const pop = popRef.current;
    if (!pop) return;
    const place = () => {
      if (!tip.anchor.isConnected) return close();
      const r = tip.anchor.getBoundingClientRect();
      const w = pop.offsetWidth;
      const h = pop.offsetHeight;
      const header = document.querySelector("[data-site-header]")?.getBoundingClientRect().bottom ?? 0;
      const gap = 14;
      let top = r.top - h - gap;
      let side = "above";
      if (top < Math.max(0, header) + 8) {
        top = r.bottom + gap;
        side = "below";
      }
      const left = Math.max(12, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 12));
      pop.style.top = `${Math.round(top)}px`;
      pop.style.left = `${Math.round(left)}px`;
      pop.style.setProperty("--cg-arrow", `${Math.round(Math.max(24, Math.min(w - 24, r.left + r.width / 2 - left)))}px`);
      pop.dataset.side = side;
    };
    place();
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, [tip, close]);

  const shown = tip ? choices.find((c) => c.value === tip.value) : null;
  const helpId = (i: number) => `${uid}-help-${i}`;

  return (
    <div className="cg" data-state={state} data-kind={kind} data-wide={wide || undefined} data-fresh={fresh || undefined}>
      <fieldset id={choiceGroupId(name)} tabIndex={-1} className="cg-set">
        <legend className="cg-legend">
          {/* One row, as tall with "Choose one" as without it, so nothing moves when the answer is picked. */}
          <span className="cg-head">
            <span className="cg-status" aria-hidden>
              {answered ? (
                <svg viewBox="0 0 26 26" className="cg-status-done" focusable="false">
                  <circle cx="13" cy="13" r="12" />
                  <path d="M8 13.4l3.5 3.5L18.4 9.6" pathLength={1} />
                </svg>
              ) : (
                <svg viewBox="0 0 26 26" className="cg-status-open" focusable="false">
                  <circle cx="13" cy="13" r="11" />
                </svg>
              )}
            </span>
            <span className="cg-head-text">
              <span className="cg-title">{legend}</span>
              {!answered && (
                <span className="cg-need">
                  <svg viewBox="0 0 16 16" aria-hidden focusable="false">
                    <circle cx="8" cy="8" r="7" />
                    <path d="M8 4.6v4.1M8 11.2v.3" />
                  </svg>
                  {nudged ? "Choose one to continue" : "Choose one"}
                </span>
              )}
            </span>
          </span>
          {chip}
        </legend>
        {intro && <p className="cg-intro">{intro}</p>}
        <div className="cg-tiles" data-n={choices.length}>
          {choices.map((c, i) => (
            <label
              key={c.value}
              className="cg-opt"
              onPointerMove={(e) => {
                if (e.pointerType !== "touch") aim(c.value, e.currentTarget);
              }}
              onPointerLeave={(e) => {
                if (e.pointerType !== "touch" && tip?.via !== "focus") closeSoon();
              }}
            >
              <input
                type="radio"
                name={name}
                value={c.value}
                checked={value === c.value}
                onChange={() => {
                  if (!answered) setFresh(true);
                  onChange(c.value);
                }}
                onFocus={(e) => {
                  if (e.currentTarget.matches(":focus-visible")) open({ value: c.value, anchor: e.currentTarget.parentElement!, via: "focus" });
                }}
                onBlur={() => {
                  if (tip?.via === "focus") close();
                }}
                aria-describedby={helpId(i)}
                className="cg-radio"
              />
              <span className="cg-art" aria-hidden>
                {c.art}
                <span className="cg-check">
                  <Tick />
                </span>
              </span>
              <span className="cg-text">
                <span className="cg-label">{c.label}</span>
                {c.hint && (
                  <span className="cg-hint" aria-hidden>
                    {c.hint}
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>
        {/* What each option means, for screen readers: the radios point here. */}
        <div hidden>
          {choices.map((c, i) => (
            <span key={c.value} id={helpId(i)}>
              {c.help}
            </span>
          ))}
        </div>
        {explain &&
          (chosen ? (
            <p className="cg-explain">
              <span className="cg-explain-art" aria-hidden>
                {chosen.art}
              </span>
              <span>
                <strong>{chosen.label}.</strong> {chosen.help}
              </span>
            </p>
          ) : (
            <p className="cg-explain cg-explain-empty">
              <span className="cg-on-hover">Point at an option to see what it means.</span>
              <span className="cg-on-touch">Tap an option to see what it means.</span>
            </p>
          ))}
      </fieldset>
      {tip && shown && (
        <div
          ref={popRef}
          className="cg-pop"
          aria-hidden
          onPointerEnter={clearTimer}
          onPointerLeave={(e) => {
            if (e.pointerType !== "touch") closeSoon();
          }}
        >
          <span className="cg-pop-art">{shown.art}</span>
          <span className="cg-pop-title">
            {shown.label}
            {value === shown.value && <span className="cg-pop-tag cg-pop-tag-mine">Your choice</span>}
            {shown.tag && <span className="cg-pop-tag">{shown.tag}</span>}
          </span>
          <span className="cg-pop-text">{shown.help}</span>
        </div>
      )}
    </div>
  );
}
