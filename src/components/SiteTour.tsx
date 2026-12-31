"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import { Bookmark, Camera, CardStack, PlaySquare, Sparkle, UserCircle } from "@/components/icons";

/**
 * A learner's first look around the site (the user, 2026-12-26: "yes, add the tour to the website too. Also, make sure
 * that the tutorial is fun and uses animations"): the iPhone app's tour (TourGuide.swift) in the browser. How to swipe,
 * where saved and passed artists go, and what each place in the portal menu is for. Offered once in this browser, the
 * first time the learner's matches show (DeckPage, never in a page the app opened), over at once with Skip or Escape,
 * and taken again from "Take the tour" in the portal menu (lib/portal.ts), which opens the matches with ?tour=1 and
 * starts at the swipe step.
 *
 * Each step lights up its place: the deck, or the place in the portal menu (the side menu from 1024px, else the header's
 * portal menu, opened for the tour and held open, MobileMenu). The rest of the page is dimmed and out of reach (inert),
 * and the step's card is a modal dialog: focus stays in it, Escape skips, and focus goes back where it was after.
 *
 * The step after the swipe (the user, 2026-12-31: "it should be explained in the tutorial that the multiple dots means
 * you can use the arrow to see different looks same artist and that swipe changes artists") lights up the top card's
 * photo: its dots pulse, its arrows show on a computer, and the hand taps through the artist's looks (DeckLooks), which
 * go back to the first when the step ends.
 *
 * Fun to go through: the light glides from place to place and pulses gold, each card pops up with a sticker that
 * bounces, the dots fill in as it goes, a hand shows the swipe on the top card with the deck's own Save and Pass stamps,
 * a card flies to Saved, and Let's go! ends with confetti. Nothing moves on its own for more than five seconds (WCAG
 * 2.2.2). With less motion asked for, the cards fade in and out, and nothing else moves.
 */

type Step = "welcome" | "swipe" | "looks" | "saved" | "library" | "sessions" | "you";
const STEPS: Step[] = ["welcome", "swipe", "looks", "saved", "library", "sessions", "you"];
/** The steps the dots count (the welcome only asks). */
const COUNTED: Step[] = ["swipe", "looks", "saved", "library", "sessions", "you"];

const TITLE: Record<Step, string> = {
  welcome: "Welcome to Blurbule!",
  swipe: "Swipe to choose",
  looks: "More looks, same artist",
  saved: "Your saves live here",
  library: "Your library",
  sessions: "Live sessions",
  you: "And this is you!",
};

/** The app's words, with the deck's own on a computer: a mouse drags the card, and the arrow keys work (SwipeDeck). */
function lineFor(step: Step, touch: boolean): string {
  switch (step) {
    case "welcome":
      return "Want a quick look around? It only takes a moment.";
    case "swipe":
      return touch ? "Swipe right to save an artist, left to pass. The buttons work too." : "Drag right to save an artist, left to pass. Buttons and arrow keys work too.";
    case "looks":
      return touch
        ? "Dots on a photo mean the artist has more looks. Tap the photo’s sides to flip through. A swipe moves on to the next artist."
        : "Dots on a photo mean the artist has more looks. Use the arrows on the photo to flip through. A swipe moves on to the next artist.";
    case "saved":
      return "Everyone you save lands in Saved. Passed on someone? They wait under Passed, just in case.";
    case "library":
      return "Unlocked tutorials and session replays land here, to rewatch anytime.";
    case "sessions":
      return "Book a live session with an artist and it shows up here.";
    case "you":
      return "Your face, your details, your settings. Want this tour again? It’s here too.";
  }
}

/** Each place in the portal menu the tour lights up (PortalNav marks them). */
const SPOT: Partial<Record<Step, string>> = {
  saved: '[data-tour="saved"]',
  library: '[data-tour="library"]',
  sessions: '[data-tour="sessions"]',
  you: '[data-tour="you"]',
};

/** Room left round each place inside the light, and the light's corners: a pill round a menu row. */
const PAD: Record<Step, number> = { welcome: 0, swipe: 10, looks: 6, saved: 5, library: 5, sessions: 5, you: 8 };
const ROUND: Record<Step, number> = { welcome: 999, swipe: 34, looks: 30, saved: 999, library: 999, sessions: 999, you: 22 };

/** A hand with its finger up, as the sticker and the big hand over the card. */
const HAND = "M10 13V4.75a1.6 1.6 0 0 1 3.2 0V11m0-.6a1.6 1.6 0 0 1 3.2 0v1.4m0-.6a1.6 1.6 0 0 1 3.2 0v3.4a6.2 6.2 0 0 1-6.2 6.2h-1a5.2 5.2 0 0 1-4.1-2l-2.7-3.5a1.6 1.6 0 0 1 2.5-2L10 16.2";
/** Both ways, still: in the hand's place when less motion is asked for. */
const BOTH_WAYS = "M3.5 12h17M7.5 8 3.5 12l4 4M16.5 8l4 4-4 4";

function Hand({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={`shrink-0 ${className}`}>
      <path d={HAND} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const STICKER: Record<Step, (p: { className?: string }) => ReactElement> = {
  welcome: Sparkle,
  swipe: Hand,
  looks: CardStack,
  saved: Bookmark,
  library: PlaySquare,
  sessions: Camera,
  you: UserCircle,
};

type Box = { left: number; top: number; width: number; height: number };
type Point = { x: number; y: number };
/** `top`: where the card's top is (a docked card's too, though it's placed from the bottom). `room`: the most the card
 * may be tall there (a very small screen), its words scrolling inside it. */
type Spot = { step: Step; left: number; top: number; dock: boolean; room?: number };
/** Where the hand goes on the top card, and the highest it may go (just inside the card's top). */
/** `back`: the looks step's way across, in pixels, from the Next arrow (or the photo's right side) to Previous (its left). */
type HandAt = Point & { min: number; back?: number };
type Bit = { dx: number; dy: number; r: number; w: number; d: number; c: string; round: boolean };
type Burst = { x: number; y: number; n: number; bits: Bit[] };

/** The brand's colours: the main buttons' two, gold, the peaches and the links' ink. */
const COLOURS = ["#cf3a22", "#c4155f", "#f8cb73", "#ffb59c", "#ffd5c6", "#b4321b"];

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function burst(x: number, y: number): Burst {
  return {
    x,
    y,
    n: Date.now(),
    bits: Array.from({ length: 72 }, (_, i) => ({
      dx: rand(-280, 280),
      dy: rand(-360, -150),
      r: rand(-560, 560),
      w: rand(7, 12),
      d: rand(0, 140),
      c: COLOURS[i % COLOURS.length],
      round: Math.random() < 0.35,
    })),
  };
}

/** Really on screen: laid out, not hidden, and not inside a closed menu (Chrome lays out a closed <details>'s contents
 * when asked, under content-visibility: hidden, so their boxes alone don't say whether they show). */
function onScreen(el: Element) {
  if (el.getClientRects().length === 0) return false;
  return typeof el.checkVisibility === "function" ? el.checkVisibility({ visibilityProperty: true }) : true;
}

const shown = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector)).find(onScreen) ?? null;

/** The deck and its buttons (SwipeDeck), or the deck's place when it has no cards left. */
function deckParts(): HTMLElement[] {
  const deck = shown("[data-swipe-deck]");
  if (deck) return [deck, shown(".deck-controls")].filter((el): el is HTMLElement => !!el);
  const area = shown('[data-tour="deck"]');
  return area ? [area] : [];
}

const topCard = () => document.querySelector<HTMLElement>('[data-swipe-deck] > [data-pos="0"]');

/** The looks step's taps, in milliseconds from its start: forward twice, then back twice (globals.css tour-tap, whose
 * presses land at these times: its 0.9s delay, then 7.5%, 30%, 60% and 82.5% of 8s). */
const TAPS: [number, "next" | "prev"][] = [
  [1500, "next"],
  [3300, "next"],
  [5700, "prev"],
  [7500, "prev"],
];

/** The swipe step's lean, right then left (globals.css tour-hand moves the hand in time with it). */
const SWIPE_MS = 5200;

/** How long the passed example card takes to leave (SwipeDeck's MOVE_MS), with a moment after. */
const PASS_MS = 420;

/** The tour's example deck (TourDeck), its top artist with one look and the next with several: the top one passed, by
 * the deck's own Pass button. False, and nothing done, on any other deck. */
function passExample(): boolean {
  const deck = shown("[data-swipe-deck][data-practice]");
  const top = deck?.querySelector('[data-pos="0"]');
  const under = deck?.querySelector('[data-pos="1"]');
  if (!deck || !top || !under || top.querySelector("[data-look-dots]") || !under.querySelector("[data-look-dots]")) return false;
  const pass = deck.parentElement?.querySelector<HTMLButtonElement>("[data-deck-pass]");
  if (!pass) return false;
  pass.click();
  return true;
}
/** The top card's photo, with its look dots and arrows (DeckLooks). */
const topPhoto = () => topCard()?.querySelector<HTMLElement>("[data-deck-look]") ?? null;

/** The header's menu (MobileMenu) with this place in it, when its button is on screen (below 1024px). */
function menuWith(selector: string): HTMLDetailsElement | null {
  for (const d of document.querySelectorAll<HTMLDetailsElement>("details[data-header-menu]")) {
    const button = d.querySelector("summary");
    if (d.querySelector(selector) && button && onScreen(button)) return d;
  }
  return null;
}

/** An element itself where it shows, else the button of the closed menu it's in (the way back to it). */
function wayTo(el: HTMLElement): HTMLElement | null {
  if (onScreen(el)) return el;
  const button = el.closest("details")?.querySelector("summary");
  return button && onScreen(button) ? button : null;
}

/** Take the tour, or the menu button that leads to it: focus clicked there is gone by the time the tour opens (the menu
 * closes on the click, and Chrome drops focus from what it hides). */
function wayToTourLink(): HTMLElement | null {
  for (const link of document.querySelectorAll<HTMLElement>('a[href="/matches?tour=1"]')) {
    const to = wayTo(link);
    if (to) return to;
  }
  return null;
}

function letGo(menu: HTMLDetailsElement) {
  menu.removeAttribute("data-tour-hold");
  menu.open = false;
}

function boxOf(els: HTMLElement[]): Box | null {
  const rects = els.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  if (!rects.length) return null;
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  return { left, top, width: Math.max(...rects.map((r) => r.right)) - left, height: Math.max(...rects.map((r) => r.bottom)) - top };
}

/**
 * Where the card goes: beside the light where there's room (a computer's side menu, the deck on a wide screen), else
 * under it or over it, else along the bottom of the screen over it (a phone's deck fills the screen). The welcome sits
 * in the middle, or along the bottom of a phone, where a thumb reaches.
 */
/** A short screen (a small phone, one held sideways, a low window): the card's compact, closer in (globals.css's
 * max-height: 640px). */
const SHORT = 640;

/** `squeeze`: whether the card may be made shorter, its words scrolling, to sit beside the light rather than over it. Not
 * for the looks step: the photo's lower part can be covered, and its words should show whole. */
function place(light: Box | null, w: number, h: number, vw: number, vh: number, squeeze = true): Omit<Spot, "step"> {
  const m = vh <= SHORT ? 12 : 16;
  const gap = vh <= SHORT ? 12 : 18;
  const x = (v: number) => Math.max(m, Math.min(v, vw - w - m));
  const y = (v: number) => Math.max(m, Math.min(v, vh - h - m));
  if (!light) return vw < 640 ? { left: x((vw - w) / 2), top: vh - m - h, dock: true } : { left: x((vw - w) / 2), top: y((vh - h) / 2), dock: false };
  const beside = y(light.top + light.height / 2 - h / 2);
  if (light.left + light.width + gap + w <= vw - m) return { left: light.left + light.width + gap, top: beside, dock: false };
  if (light.left - gap - w >= m) return { left: light.left - gap - w, top: beside, dock: false };
  const left = x(light.left + light.width / 2 - w / 2);
  if (light.top + light.height + gap + h <= vh - m) return { left, top: light.top + light.height + gap, dock: false };
  if (light.top - gap - h >= m) return { left, top: light.top - gap - h, dock: false };
  // Too tall for the room on either side (a very small screen): on the side with more room, as tall as it leaves, the
  // words scrolling inside the card and its buttons in view, so the place itself is never covered.
  const below = vh - m - (light.top + light.height + gap);
  const above = light.top - gap - m;
  if (squeeze && Math.max(below, above) >= 176) {
    return below >= above ? { left, top: light.top + light.height + gap, dock: false, room: below } : { left, top: m, dock: false, room: above };
  }
  return { left, top: vh - m - h, dock: true };
}

/** The window's size, for placing the card: kept as one object until it changes, as useSyncExternalStore needs. */
let viewSeen = { w: 0, h: 0 };
function viewNow() {
  const w = document.documentElement.clientWidth;
  const h = window.innerHeight;
  if (w !== viewSeen.w || h !== viewSeen.h) viewSeen = { w, h };
  return viewSeen;
}

function useView() {
  return useSyncExternalStore(
    (changed) => {
      window.addEventListener("resize", changed);
      return () => window.removeEventListener("resize", changed);
    },
    viewNow,
    () => viewSeen,
  );
}

/** Whether the page is live in the browser yet (false while the server draws it, and while it's hydrated). */
const inBrowser = () => true;
const onServer = () => false;
const noChange = () => () => {};

/** A touch screen, or a window as narrow as a phone's. */
const PHONE = "(pointer: coarse), (max-width: 767px)";

function useMedia(query: string) {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

function seenHere(key: string) {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    // No storage in this browser: never offered by itself, as it couldn't remember it was.
    return true;
  }
}

function rememberSeen(key: string) {
  try {
    window.localStorage.setItem(key, "1");
  } catch {}
}

/** `seenKey`: who's touring, as a fingerprint of their account (never the account itself), for "seen it" here. */
export function SiteTour({ seenKey }: { seenKey: string }) {
  const asked = useSearchParams().get("tour") === "1";
  const id = useId();
  const [step, setStep] = useState<Step | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [hand, setHand] = useState<HandAt | null>(null);
  const view = useView();
  const [spot, setSpot] = useState<Spot | null>(null);
  const [fly, setFly] = useState<{ from: Point; to: Point; n: number } | null>(null);
  const [confetti, setConfetti] = useState<Burst | null>(null);
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  // Phone words and moves on a touch screen, and on any phone-sized window too (a narrow window with a mouse; the user,
  // 2026-12-31: "the mobile features should also work when screen is mobile size").
  const touch = useMedia(PHONE);
  const rootRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const goRef = useRef<HTMLButtonElement>(null);
  const wordsRef = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  /** Started from Take the tour: where focus goes back to after, if nothing else had it. */
  const fromLink = useRef(false);
  const flyX = useRef<HTMLDivElement>(null);
  const flyY = useRef<HTMLSpanElement>(null);
  const targets = useRef<HTMLElement[]>([]);
  /** The deck's top card while the swipe step is on (where the hand goes, and where a card flies to Saved from). */
  const top = useRef<HTMLElement | null>(null);
  /** The top card's photo while the looks step is on (where the hand taps). */
  const photo = useRef<HTMLElement | null>(null);
  const held = useRef<HTMLDetailsElement | null>(null);
  const was = useRef<Step | null>(null);
  const ending = useRef(false);
  /** Bumped each time the tour's example cards are drawn in the deck's place (TourDeck), so the swipe step's lean plays
   * on them, not on the learner's own top card they replaced. */
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    const swapped = () => setDrawn((n) => n + 1);
    window.addEventListener("tour-deck", swapped);
    return () => window.removeEventListener("tour-deck", swapped);
  }, []);
  /** The example artist on top being passed, between the swipe and looks steps. */
  const passing = useRef(false);
  const storageKey = `blurbule.tour.${seenKey}`;

  useEffect(() => {
    if (asked) fromLink.current = true;
  }, [asked]);

  // "Take the tour" (?tour=1): the swipe step, as soon as the page is live in the browser...
  const live = useSyncExternalStore(noChange, inBrowser, onServer);
  const [answered, setAnswered] = useState(false);
  if (live && asked !== answered) {
    setAnswered(asked);
    if (asked) setStep("swipe");
  }
  // ...and the address put back without it.
  useEffect(() => {
    if (!asked) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("tour");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [asked]);

  // Offered once, a moment after the matches show. Not offered by itself to a browser a program runs
  // (navigator.webdriver: the site's automated checks), with no one there to show it to; Take the tour still opens it.
  useEffect(() => {
    if (asked || seenHere(storageKey) || navigator.webdriver) return;
    const wait = window.setTimeout(() => setStep((s) => s ?? "welcome"), 700);
    return () => window.clearTimeout(wait);
  }, [asked, storageKey]);

  /** The step's place: found, the header's menu opened for it if that's where it is, and brought into view. */
  const find = useCallback((s: Step) => {
    let els: HTMLElement[] = [];
    let menu: HTMLDetailsElement | null = null;
    const selector = SPOT[s];
    if (s === "swipe") els = deckParts();
    else if (s === "looks") {
      const p = topPhoto();
      els = p ? [p] : deckParts();
    } else if (selector) {
      let el = shown(selector);
      // Already showing in the menu the tour opened for the step before: kept open for this one too.
      const inside = el?.closest<HTMLDetailsElement>("details[data-header-menu]");
      if (inside && inside === held.current) menu = inside;
      if (!el) {
        menu = menuWith(selector);
        if (menu) {
          menu.setAttribute("data-tour-hold", "");
          if (!menu.open) menu.open = true;
          el = shown(selector);
        }
      }
      if (el) els = [el];
    }
    if (held.current && held.current !== menu) letGo(held.current);
    held.current = menu;
    targets.current = els;
    top.current = s === "swipe" ? topCard() : null;
    photo.current = s === "looks" ? topPhoto() : null;
    els[0]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);

  const measure = useCallback(() => {
    setBox(boxOf(targets.current));
    const p = photo.current?.getBoundingClientRect();
    if (p && p.width > 0) {
      // The looks step: the fingertip (up and to the left of the hand's middle) on the Next arrow with a mouse, on the
      // photo's right side on a touch screen.
      const next = photo.current?.querySelector('[data-look-arrow="next"]')?.getBoundingClientRect();
      const mouse = !window.matchMedia(PHONE).matches && next && next.width > 0;
      const at = mouse ? { x: next.left + next.width / 2, y: next.top + next.height / 2 } : { x: p.left + p.width * 0.8, y: p.top + p.height * 0.35 };
      const prev = photo.current?.querySelector('[data-look-arrow="prev"]')?.getBoundingClientRect();
      const back = mouse && prev && prev.width > 0 ? prev.left + prev.width / 2 - at.x : -p.width * 0.6;
      setHand({ x: at.x + 6, y: at.y + 24, min: Math.max(p.top, 0) + 24, back });
      return;
    }
    const r = top.current?.getBoundingClientRect();
    setHand(r && r.width > 0 ? { x: r.left + r.width / 2, y: r.top + r.height * 0.45, min: Math.max(r.top, 0) + 40 } : null);
  }, []);

  // While the tour is open the deck shows its two made-up artists (TourDeck), and the learner's own once it's over.
  useLayoutEffect(() => {
    const html = document.documentElement;
    if (step) html.setAttribute("data-tour-open", "");
    else html.removeAttribute("data-tour-open");
  }, [step]);
  useEffect(() => () => document.documentElement.removeAttribute("data-tour-open"), []);

  // Each step: its place found and measured before the screen is drawn, so the light glides straight there.
  useLayoutEffect(() => {
    if (!step) return;
    const before = was.current;
    was.current = step;
    // (From the looks step since 2026-12-31; the swipe step before that.)
    const from = (before === "swipe" || before === "looks") && step === "saved" ? topCard()?.getBoundingClientRect() : null;
    find(step);
    measure();
    // Saved, straight after the deck's steps: a card flies from the deck to Saved.
    const to = targets.current[0]?.getBoundingClientRect();
    if (from && to && !reduced) {
      setFly({ from: { x: from.left + from.width / 2, y: from.top + from.height * 0.4 }, to: { x: to.left + to.width / 2, y: to.top + to.height / 2 }, n: Date.now() });
    }
  }, [step, find, measure, reduced]);

  // Kept in step with the page: as it scrolls, as the window changes size (a menu held open or let go as the side menu
  // comes and goes at 1024px), and as the places themselves change size (the deck's photos coming in).
  useEffect(() => {
    if (!step) return;
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const resized = () => {
      if (!targets.current.some(onScreen)) find(step);
      later();
    };
    // The example cards drawn in the deck's place (TourDeck): the step's place found again, on them.
    const swapped = () => {
      find(step);
      later();
    };
    const watch = new ResizeObserver(later);
    for (const el of targets.current) watch.observe(el);
    window.addEventListener("tour-deck", swapped);
    window.addEventListener("resize", resized);
    window.addEventListener("scroll", later, true);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      window.removeEventListener("tour-deck", swapped);
      window.removeEventListener("resize", resized);
      window.removeEventListener("scroll", later, true);
    };
  }, [step, find, measure]);

  // The card placed once it's drawn and its size is known.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!step || !card) return;
    const pad = PAD[step];
    const light = box && { left: box.left - pad, top: box.top - pad, width: box.width + 2 * pad, height: box.height + 2 * pad };
    // As tall as it would be with no limit (its words may be scrolling inside a limit set for the step before).
    const words = wordsRef.current;
    const tall = card.offsetHeight + (words ? words.scrollHeight - words.clientHeight : 0);
    setSpot({ step, ...place(light, card.offsetWidth, tall, view.w, view.h, step !== "looks") });
  }, [step, box, view]);

  // Words that scroll inside the card fade out at its foot, as a sign there's more.
  useLayoutEffect(() => {
    const words = wordsRef.current;
    setScrolls(!!words && words.scrollHeight > words.clientHeight + 1);
  }, [spot]);

  const ready = !!step && spot?.step === step;
  // The hand stays in sight: where the card's docked over the deck's lower part (a short screen), it shows the swipe
  // on the part of the top card above it.
  const handAt = hand && ready && spot.dock && spot.top < hand.y + 48 ? { ...hand, y: Math.max(hand.min, spot.top - 48) } : hand;

  // Focus on the step's main button as each card shows: a screen reader reads the card's heading and words with it.
  useEffect(() => {
    if (ready) goRef.current?.focus({ preventScroll: true });
  }, [ready, step]);

  const end = useCallback(
    (finished: boolean) => {
      if (ending.current) return;
      ending.current = true;
      rememberSeen(storageKey);
      const go = goRef.current?.getBoundingClientRect();
      if (finished && go && !reduced) setConfetti(burst(go.left + go.width / 2, go.top + go.height / 2));
      // The menu the tour opened closes as the tour fades (not after it, when it would flash open and undimmed), and the
      // light closes like an iris as the page comes back.
      if (held.current) letGo(held.current);
      held.current = null;
      targets.current = [];
      top.current = null;
      photo.current = null;
      setBox(null);
      setLeaving(true);
      window.setTimeout(() => {
        if (held.current) letGo(held.current);
        held.current = null;
        targets.current = [];
        top.current = null;
        was.current = null;
        ending.current = false;
        setLeaving(false);
        setStep(null);
        setSpot(null);
        setBox(null);
        setHand(null);
        setFly(null);
      }, 260);
    },
    [storageKey, reduced],
  );

  const endRef = useRef(end);
  useEffect(() => {
    endRef.current = end;
  }, [end]);

  // While the tour is open: the page out of reach, Escape skips, Tab stays in the card, the deck's arrow keys wait, and
  // a click on the dimmed page doesn't take focus out of the card. After: focus back where it was.
  const open = step !== null;
  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    const made: Element[] = [];
    for (const el of Array.from(document.body.children)) {
      if (el === root || el.hasAttribute("inert")) continue;
      el.setAttribute("inert", "");
      made.push(el);
    }
    const html = document.documentElement;
    html.setAttribute("data-touring", "");
    const active = document.activeElement;
    const back = active instanceof HTMLElement && active !== document.body ? active : null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        endRef.current(false);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.stopPropagation();
      } else if (e.key === "Tab") {
        const card = cardRef.current;
        const stops = card ? Array.from(card.querySelectorAll<HTMLElement>("button:not([disabled])")) : [];
        if (!card || !stops.length) return;
        const first = stops[0];
        const last = stops[stops.length - 1];
        const at = document.activeElement;
        if (!card.contains(at)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && at === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && at === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const onDown = (e: MouseEvent) => {
      if (!cardRef.current?.contains(e.target as Node)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onDown, true);
      for (const el of made) el.removeAttribute("inert");
      html.removeAttribute("data-touring");
      // Back where it was; or, when that was inside a menu that has closed since (Take the tour), on the menu's own
      // button, the way back to it.
      const to = (back?.isConnected && wayTo(back)) || (fromLink.current ? wayToTourLink() : null);
      fromLink.current = false;
      to?.focus({ preventScroll: true });
    };
  }, [open]);

  // Gone from the page part way (the browser's Back): the header's menu let go.
  useEffect(
    () => () => {
      if (held.current) letGo(held.current);
    },
    [],
  );

  // The swipe step: the top card leans right with the deck's own Save stamp and holds there, then left with its Pass
  // stamp and holds, then comes back, as the hand shows the swipe (5.2 seconds, once; the user, 2026-12-31: "there should
  // be the hand holding either direction with the pass save tags on the picture as its about to be swiped"). It starts a second in, once the light and the tour's card
  // have landed, so the hand isn't one more thing moving at the start (globals.css: the hand's own delay).
  useEffect(() => {
    if (step !== "swipe" || reduced) return;
    const card = topCard();
    if (!card) return;
    const ease = "cubic-bezier(.45,0,.25,1)";
    const timing: KeyframeAnimationOptions = { duration: SWIPE_MS, delay: 1000 };
    const lean = (t: string, offset: number): Keyframe => ({ transform: t, offset, easing: ease });
    const show = (opacity: number, offset: number): Keyframe => ({ opacity, offset, easing: ease });
    const runs = [
      card.animate(
        [lean("none", 0), lean("none", 0.06), lean("translateX(26px) rotate(4deg)", 0.22), lean("translateX(26px) rotate(4deg)", 0.44), lean("translateX(-26px) rotate(-4deg)", 0.6), lean("translateX(-26px) rotate(-4deg)", 0.82), lean("none", 0.94), lean("none", 1)],
        timing,
      ),
      card.querySelector<HTMLElement>(".deck-stamp-save")?.animate([show(0, 0), show(0, 0.12), show(1, 0.22), show(1, 0.44), show(0, 0.5), show(0, 1)], timing),
      card.querySelector<HTMLElement>(".deck-stamp-pass")?.animate([show(0, 0), show(0, 0.52), show(1, 0.6), show(1, 0.82), show(0, 0.9), show(0, 1)], timing),
    ];
    return () => runs.forEach((run) => run?.cancel());
  }, [step, reduced, drawn]);

  // The looks step: the hand taps forward twice, each tap showing the artist's next look (when there is one), then
  // crosses to Previous and taps back twice, slowly, in time with the hand's own taps (globals.css tour-tap; the user,
  // 2026-12-31: "make the navigation through other looks same artist slower and after going forward, go backward").
  // Back to the first look when the step ends, as the deck was, wherever it had got to.
  useEffect(() => {
    if (step !== "looks") return;
    const html = document.documentElement;
    html.setAttribute("data-tour-step", "looks");
    const box = topPhoto();
    const arrow = (dir: "next" | "prev") => box?.querySelector<HTMLButtonElement>(`[data-look-arrow="${dir}"]`) ?? null;
    let moved = 0;
    const tap = (dir: "next" | "prev") => () => {
      const button = arrow(dir);
      if (button && button.getAttribute("aria-disabled") !== "true") {
        button.click();
        moved += dir === "next" ? 1 : -1;
      }
    };
    const timers = reduced ? [] : TAPS.map(([ms, dir]) => window.setTimeout(tap(dir), ms));
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      html.removeAttribute("data-tour-step");
      // One look back at a time, each after the deck has drawn the last (two clicks at once would both count from the
      // same look).
      const back = (n: number) => {
        if (n <= 0) return;
        arrow("prev")?.click();
        window.setTimeout(() => back(n - 1), 60);
      };
      back(moved);
    };
  }, [step, reduced]);

  // The card flying to Saved: across, and up then down, so it travels in an arc.
  useEffect(() => {
    const across = flyX.current;
    const upDown = flyY.current;
    if (!fly || !across || !upDown) return;
    const { from, to } = fly;
    const top = Math.min(from.y, to.y) - 90;
    const runs = [
      across.animate([{ transform: `translateX(${from.x}px)` }, { transform: `translateX(${to.x}px)` }], { duration: 850, easing: "cubic-bezier(.3,0,.4,1)", fill: "forwards" }),
      upDown.animate(
        [
          { transform: `translateY(${from.y}px) scale(.6)`, opacity: 0, easing: "ease-out" },
          { transform: `translateY(${from.y - 20}px) scale(1.1)`, opacity: 1, offset: 0.15, easing: "ease-out" },
          { transform: `translateY(${top}px) scale(1)`, opacity: 1, offset: 0.5, easing: "ease-in" },
          { transform: `translateY(${to.y}px) scale(.45)`, opacity: 0.15 },
        ],
        { duration: 850, fill: "forwards" },
      ),
    ];
    runs[1].onfinish = () => setFly(null);
    return () => runs.forEach((run) => run.cancel());
  }, [fly]);

  useEffect(() => {
    if (!confetti) return;
    const done = window.setTimeout(() => setConfetti(null), 2100);
    return () => window.clearTimeout(done);
  }, [confetti]);

  if (!step && !confetti) return null;

  const at = step ? COUNTED.indexOf(step) : -1;
  const pad = step ? PAD[step] : 0;
  const light: CSSProperties = box
    ? { left: box.left - pad, top: box.top - pad, width: box.width + 2 * pad, height: box.height + 2 * pad, borderRadius: step ? ROUND[step] : 999 }
    : { left: view.w / 2, top: view.h / 2, width: 0, height: 0, borderRadius: 999 };
  const Icon = step ? STICKER[step] : Sparkle;
  const next = () => {
    if (!step || passing.current) return;
    const i = STEPS.indexOf(step);
    if (i === STEPS.length - 1) return end(true);
    // From the swipe step to the looks step, the example deck's top artist (one look) is passed, as a swipe would, so
    // the next one, with several looks, is on top for it: what "A swipe moves on to the next artist" says.
    if (step === "swipe" && passExample()) {
      passing.current = true;
      window.setTimeout(() => {
        passing.current = false;
        setStep("looks");
      }, PASS_MS);
      return;
    }
    setStep(STEPS[i + 1]);
  };

  return createPortal(
    <div ref={rootRef} className="tour-root" data-leaving={leaving ? "" : undefined}>
      {step && (
        <>
          <div aria-hidden className="tour-light" data-empty={box ? undefined : ""} style={light} />
          {/* Keys unique among these siblings: the pulse and the card are both new each step. */}
          {box && <div key={`pulse-${step}`} aria-hidden className="tour-pulse" style={light} />}
          {(step === "swipe" || step === "looks") && handAt && (
            <div key={`hand-${step}-${drawn}`} aria-hidden className="tour-hand" data-tap={step === "looks" ? "" : undefined} style={{ left: handAt.x, top: handAt.y, "--back-x": `${handAt.back ?? 0}px` } as CSSProperties}>
              <svg viewBox="0 0 24 24">
                <path d={reduced && step === "swipe" ? BOTH_WAYS : HAND} fill="none" stroke="var(--cocoa)" strokeWidth="4.4" strokeLinecap="round" strokeLinejoin="round" />
                <path d={reduced && step === "swipe" ? BOTH_WAYS : HAND} fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
          )}
          {fly && (
            <div key={fly.n} ref={flyX} aria-hidden className="tour-fly">
              <span ref={flyY}>
                <Bookmark filled className="size-5" />
              </span>
            </div>
          )}
          <div
            ref={cardRef}
            key={`card-${step}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${id}-title`}
            aria-describedby={`${id}-line`}
            className="tour-card"
            data-ready={ready ? "" : undefined}
            data-dock={ready && spot.dock ? "" : undefined}
            style={ready ? (spot.dock ? { left: spot.left } : { left: spot.left, top: spot.top, maxHeight: spot.room }) : { left: 0, top: 0, visibility: "hidden" }}
          >
            <div className="tour-head">
              <span aria-hidden className="tour-sticker">
                <Icon className="tour-icon" />
              </span>
              {at >= 0 && (
                <span aria-hidden className="tour-dots">
                  {COUNTED.map((s, i) => (
                    <i key={s} data-done={i < at ? "" : undefined} data-at={i === at ? "" : undefined} />
                  ))}
                </span>
              )}
            </div>
            <div ref={wordsRef} className="tour-words" data-scrolls={scrolls ? "" : undefined}>
              <h2 id={`${id}-title`} className="display tour-title">
                {TITLE[step]}
                {at >= 0 && (
                  <span className="sr-only">
                    , step {at + 1} of {COUNTED.length}
                  </span>
                )}
              </h2>
              <p id={`${id}-line`} className="tour-line">
                {lineFor(step, touch)}
              </p>
            </div>
            <div className="tour-actions">
              <button ref={goRef} type="button" className="btn btn-primary" onClick={next}>
                {step === "welcome" ? "Show me" : step === "you" ? "Let’s go!" : "Next"}
              </button>
              {step !== "you" && (
                <button type="button" className="tour-skip" onClick={() => end(false)}>
                  {/* Said in full ("Skip" alone could mean the step), the seen word first. */}
                  {step === "welcome" ? "Skip for now" : <>Skip<span className="sr-only"> the tour</span></>}
                </button>
              )}
            </div>
          </div>
        </>
      )}
      {confetti && (
        <div key={confetti.n} aria-hidden className="tour-confetti" style={{ left: confetti.x, top: confetti.y }}>
          {confetti.bits.map((b, i) => (
            <i
              key={i}
              data-round={b.round ? "" : undefined}
              style={{ "--dx": `${b.dx}px`, "--dy": `${b.dy}px`, "--r": `${b.r}deg`, "--w": `${b.w}px`, "--d": `${b.d}ms`, "--c": b.c } as CSSProperties}
            />
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}
