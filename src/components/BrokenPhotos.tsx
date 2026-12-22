"use client";

import { useEffect } from "react";

/**
 * A photo from the site's own storage (/api/media) that can't be loaded (deleted, or storage briefly out of reach)
 * fades to the soft tile behind it instead of showing the browser's broken-image icon and its alt text. Once for the
 * whole site: images that failed before this ran are found on arrival, later ones as they fail, and a photo that loads
 * after all (a new address in the same place) shows again.
 *
 * The photo itself is never changed: its address goes into a style sheet of our own. Parts of a page stream in after
 * this runs, and a photo there can fail before React takes that part over; a mark put on the photo then would differ
 * from the page React expects to find.
 */
export function BrokenPhotos() {
  useEffect(() => {
    const style = document.createElement("style");
    style.dataset.brokenPhotos = "";
    document.head.append(style);
    const broken = new Set<string>();
    const ours = (img: HTMLImageElement) => (img.currentSrc || img.src).includes("/api/media/");
    const failed = (img: HTMLImageElement) => img.complete && img.naturalWidth === 0;
    const write = () => {
      style.textContent = [...broken].map((src) => `img[src="${CSS.escape(src)}"]{visibility:hidden}`).join("\n");
    };
    const hide = (img: HTMLImageElement) => {
      const src = img.getAttribute("src");
      if (!src || !ours(img) || broken.has(src)) return;
      broken.add(src);
      write();
    };
    for (const img of Array.from(document.images)) if (failed(img)) hide(img);
    const onError = (e: Event) => {
      if (e.target instanceof HTMLImageElement) hide(e.target);
    };
    // Shown again once it loads, unless another copy of the same photo on the page still couldn't be loaded.
    const onLoad = (e: Event) => {
      if (!(e.target instanceof HTMLImageElement)) return;
      const src = e.target.getAttribute("src");
      if (!src || !broken.has(src)) return;
      if (Array.from(document.images).some((img) => img.getAttribute("src") === src && failed(img))) return;
      broken.delete(src);
      write();
    };
    // Image errors and loads don't bubble, so they're caught on the way down.
    document.addEventListener("error", onError, true);
    document.addEventListener("load", onLoad, true);
    return () => {
      document.removeEventListener("error", onError, true);
      document.removeEventListener("load", onLoad, true);
      style.remove();
    };
  }, []);
  return null;
}
