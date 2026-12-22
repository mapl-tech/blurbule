"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

type Item = { id: string; title: string };

/** The section being read: the last one whose heading has passed just under the sticky header. */
function useCurrentSection(items: Item[]) {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      // A section is the one being read once its heading is within 48px of where a jump puts it (scroll-padding-top in
      // globals.css, just under the sticky header), so a section chosen from the contents counts as soon as it lands.
      const land = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
      const line = (Number.isFinite(land) ? land : 0) + 48;
      let id: string | null = null;
      for (const item of items) {
        const el = document.getElementById(item.id);
        if (el && el.getBoundingClientRect().top <= line) id = item.id;
      }
      // At the very bottom the last sections may never reach the line: the last one is then the one being read.
      if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) id = items.at(-1)?.id ?? id;
      setCurrent(id);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => {
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [items]);
  return current;
}

/**
 * The document's sections, each a link that slides to it. From 1024px a rail held beside the text, its marker gliding
 * to the section being read; on smaller screens a list that opens under the summary and closes once a section is
 * chosen, with a "Contents" button pinned to the bottom of the screen to come back to it from anywhere in the text.
 */
export function LegalContents({ items, variant }: { items: Item[]; variant: "rail" | "fold" }) {
  const current = useCurrentSection(items);
  const fold = useRef<HTMLDetailsElement>(null);
  const rail = useRef<HTMLElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  // Below 1024px: whether the contents list has scrolled away above, so a way back to it is offered.
  const [away, setAway] = useState(false);
  // While the button has focus it stays, even where it would otherwise go, so focus is never dropped with it.
  const [held, setHeld] = useState(false);

  useEffect(() => {
    const el = fold.current;
    if (!el) return;
    const foot = document.querySelector("footer");
    let frame = 0;
    // Measured on every scroll rather than watched with an IntersectionObserver: a jump to a section (a link, End,
    // Page Down) can carry the list from below the screen to above it without ever crossing it.
    const measure = () => {
      frame = 0;
      // Offered once the list has gone off the top, and not over the footer's own links at the very end. Hidden
      // (from 1024px) the list measures 0, so it's never offered beside the rail.
      setAway(el.getBoundingClientRect().bottom < 0 && !(foot && foot.getBoundingClientRect().top < innerHeight));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => {
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  // On a short screen the rail scrolls: keep the section being read in view inside it.
  useEffect(() => {
    const nav = rail.current;
    const link = current && nav?.querySelector<HTMLElement>(`a[href="#${CSS.escape(current)}"]`);
    if (!nav || !link || nav.scrollHeight <= nav.clientHeight) return;
    const pad = 24;
    // Where the link sits in the rail's scrolling content.
    const top = link.getBoundingClientRect().top - nav.getBoundingClientRect().top + nav.scrollTop;
    // Near the top, show the list's label too.
    if (top - pad < nav.scrollTop) nav.scrollTop = top < pad * 3 ? 0 : top - pad;
    else if (top + link.offsetHeight + pad > nav.scrollTop + nav.clientHeight) {
      nav.scrollTop = top + link.offsetHeight + pad - nav.clientHeight;
    }
  }, [current]);

  // The rail's marker: one bar that glides along the line to the section being read. It moves by transform only, and
  // under reduced motion it jumps.
  useLayoutEffect(() => {
    const list = rail.current?.querySelector("ol");
    const bar = marker.current;
    if (!list || !bar) return;
    const place = () => {
      const link = current ? list.querySelector<HTMLElement>(`a[href="#${CSS.escape(current)}"]`) : null;
      if (!link) {
        bar.style.opacity = "0";
        return;
      }
      // Appearing, it's set in place rather than sliding in from the top of the list.
      const appearing = bar.style.opacity !== "1";
      if (appearing) bar.style.transition = "none";
      // Measured from the boxes, not offsetTop, which rounds to whole pixels while an item can sit half a pixel off.
      const box = link.getBoundingClientRect();
      const top = box.top - (bar.offsetParent ?? list).getBoundingClientRect().top;
      bar.style.transform = `translateY(${top}px) scaleY(${box.height})`;
      bar.style.opacity = "1";
      if (appearing) {
        void bar.offsetWidth;
        bar.style.transition = "";
      }
    };
    place();
    // A web font arriving or a new window width can move an item or change its height.
    const watch = new ResizeObserver(place);
    watch.observe(list);
    return () => watch.disconnect();
  }, [current]);

  const list = (
    <ol role="list" className={variant === "rail" ? "flex flex-col" : "mt-2 flex flex-col border-t border-line"}>
      {items.map((item) => {
        const on = item.id === current;
        return (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              aria-current={on ? "location" : undefined}
              onClick={() => fold.current?.removeAttribute("open")}
              className={
                variant === "rail"
                  ? `-ml-px flex min-h-10 items-center border-l-2 py-1.5 pl-4 text-small leading-snug transition-colors focus-visible:[outline-offset:-3px] ${
                      on ? "border-transparent font-semibold text-ink" : "border-transparent text-ink-2 hover:border-line-strong hover:text-ink"
                    }`
                  : "flex min-h-11 items-center border-b border-line py-2 text-small text-ink-2 hover:text-ink"
              }
            >
              {item.title}
            </a>
          </li>
        );
      })}
    </ol>
  );

  if (variant === "rail") {
    return (
      <nav ref={rail} aria-labelledby="contents-rail-h" className="sticky top-24 max-h-[calc(100dvh-7.5rem)] overflow-y-auto pb-6">
        <p id="contents-rail-h" className="mb-3 text-label font-semibold text-ink">
          On this page
        </p>
        <div className="relative border-l border-line">
          {/* 1px tall, stretched to the current item's height (scaleY). A border rather than a fill, so it still shows
              in forced-colours mode. */}
          <span
            ref={marker}
            aria-hidden
            className="pointer-events-none absolute top-0 -left-px h-px origin-top border-l-2 border-rose-700 opacity-0 motion-safe:transition-[transform,opacity] motion-safe:duration-300 motion-safe:ease-out"
          />
          {list}
        </div>
      </nav>
    );
  }

  return (
    <nav id="contents" aria-label="On this page">
      {/* Pinned to the bottom of the screen mid-document: back to the list, opened, with focus on it. It eases in and
          out (.pinned-contents in globals.css); hidden, it's out of the tab order and the accessibility tree, and
          without scripts it never shows. A button, not a #link: a link would also have InPageFocus move focus to the
          <nav>. */}
      <button
        type="button"
        data-shown={away || held ? "" : undefined}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
        onClick={() => {
          const d = fold.current;
          if (!d) return;
          d.open = true;
          d.scrollIntoView({ block: "start" });
          d.querySelector("summary")?.focus({ preventScroll: true });
        }}
        className="pinned-contents btn btn-sm fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 border border-line-strong bg-card text-ink shadow-lift"
      >
        <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" className="text-rose-700">
          <path d="M3.5 10l4.5-4.5L12.5 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Contents
      </button>
      <details ref={fold} className="group rounded-[16px] border border-line bg-white/60 px-4">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 text-small font-semibold text-ink [&::-webkit-details-marker]:hidden">
          On this page
          <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" className="shrink-0 text-rose-700 transition-transform group-open:rotate-180">
            <path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div className="pb-2">{list}</div>
      </details>
    </nav>
  );
}
