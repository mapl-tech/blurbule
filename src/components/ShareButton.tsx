"use client";

import { useEffect, useRef, useState } from "react";
import { ShareUp } from "./icons";

/**
 * Share a look or an artist's page (the user, 2026-12-31). On a phone, the phone's own share sheet, with a title, a short
 * line and the link; anywhere else (or if the sheet isn't there), the link is copied and the button says so. The link
 * carries ?shared=1, so whoever opens it is told a friend sent it (components/FaceGate.tsx); the visitor counts drop
 * the query (lib/analytics-path.ts). Only on what anyone may open: a published look on sale, an artist on show.
 */
export function ShareButton({ path, title, text, label = "Share" }: { path: string; title: string; text: string; label?: string }) {
  const [said, setSaid] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const say = (words: string) => {
    setSaid(words);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(""), 4000);
  };

  async function share() {
    const url = new URL(path, window.location.origin);
    url.searchParams.set("shared", "1");
    const link = url.toString();
    // Phones (a finger, not a mouse) get their share sheet; computers copy, as a share sheet there is rarely wanted.
    const phone = typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches;
    if (phone) {
      try {
        await navigator.share({ title, text, url: link });
        return;
      } catch (e) {
        // Closed without sharing: nothing to say. Anything else falls through to copying.
        if (e instanceof DOMException && e.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      say("Link copied");
    } catch {
      say(`Copy this link: ${link}`);
    }
  }

  return (
    <span className="share-wrap">
      <button type="button" onClick={share} className="btn btn-secondary btn-sm share-btn" data-share={path}>
        <ShareUp className="size-[18px]" />
        {label}
      </button>
      {/* Read out as it changes, and shown under the button for a few seconds. */}
      <span role="status" aria-live="polite" className={said ? "share-said" : "sr-only"}>
        {said}
      </span>
    </span>
  );
}
