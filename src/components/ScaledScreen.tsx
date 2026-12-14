"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * Lays its children out at a real device size (`width` × `height` CSS pixels), then scales them to fit the space it's
 * given, so a laptop screen and a phone screen of the actual app can sit on the page as pictures of it. The picture is
 * inert and hidden from assistive technology: whatever shows it describes it in words.
 */
export function ScaledScreen({
  width,
  height,
  className,
  children,
}: {
  width: number;
  height: number;
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // The box's exact width, fractions of a pixel included (clientWidth rounds, and the box clips whatever passes its
    // edge), so the scaled picture fills it to the edge and never loses a sliver of its frame.
    const fit = (boxWidth: number) => setScale(boxWidth / width);
    fit(parseFloat(getComputedStyle(el).width));
    const watch = new ResizeObserver(([entry]) => fit(entry.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, [width]);

  // Clipped to its box: until it's measured the picture is laid out at full device size, and a 1200px screen sticking
  // out of the page, even unseen, made phone and tablet browsers zoom the whole page out to fit it, and stay zoomed out.
  // Scaled, it fits the box exactly; the shadows are drawn outside it, by the wrapper.
  return (
    <div ref={box} className={className} style={{ position: "relative", overflow: "hidden", aspectRatio: `${width} / ${height}` }}>
      <div
        inert
        aria-hidden
        className="absolute top-0 left-0 origin-top-left"
        // Until it's measured, the picture keeps its space but isn't drawn, so it never shows at the wrong size.
        style={{ width, height, transform: `scale(${scale ?? 1})`, visibility: scale ? undefined : "hidden" }}
      >
        {children}
      </div>
    </div>
  );
}
