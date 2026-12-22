"use client";

import { useEffect } from "react";

/**
 * Slides the page down to the element `id` once it's shown, as a link to a section does (globals.css: smooth, unless less
 * motion is asked for, then it jumps). For a page someone is sent to for one part of it, such as the Looks page's look
 * spots when there's no room to publish (the user, 2026-12-19: "it could slide down to where they have to purchase a
 * look spot instead of nothing happening"). It waits a moment, so Next's own scroll to the top of a new page comes first.
 */
export function SlideIntoView({ id }: { id: string }) {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const el = document.getElementById(id);
      if (!el) return;
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [id]);
  return null;
}
