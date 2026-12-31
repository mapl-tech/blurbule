"use client";

import { useEffect, useRef, useState } from "react";
import { Envelope, LinkChain, ShareUp } from "./icons";

/**
 * The three ways to invite a friend on /invite (the user, 2026-12-31, from the newsletter): the phone's share sheet
 * (where there is one), copying the link, and an email written in the person's own email app. Each sends the same link
 * to the home page, tagged so the visits it brings can be counted apart (utm_*, which lib/analytics-path.ts keeps), and
 * tagged by the way it was sent. Nobody's address reaches us: the email is written and sent from their own app.
 */
export function InviteActions({ link, subject, body }: { link: string; subject: string; body: string }) {
  const [canShare, setCanShare] = useState(false);
  const [said, setSaid] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    // A share sheet only on a phone or tablet (a finger, not a mouse): read once the page is in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- what the device can do is only known in the browser
    setCanShare(typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches);
    return () => clearTimeout(timer.current);
  }, []);
  const tagged = (how: string) => {
    const url = new URL(link);
    url.searchParams.set("utm_content", how);
    return url.toString();
  };
  const say = (words: string) => {
    setSaid(words);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(""), 4000);
  };

  async function share() {
    try {
      await navigator.share({ title: "Blurbule", text: body, url: tagged("share") });
    } catch {
      // Closed without sharing, or no sheet after all: nothing to say.
    }
  }
  async function copy() {
    const url = tagged("copy");
    try {
      await navigator.clipboard.writeText(url);
      say("Link copied");
    } catch {
      say(`Copy this link: ${url}`);
    }
  }
  const mail = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${body}\n\n${tagged("email")}`)}`;

  return (
    <div className="invite-actions">
      {canShare && (
        <button type="button" onClick={share} className="btn btn-primary" data-invite="share">
          <ShareUp className="size-5" />
          Share
        </button>
      )}
      <button type="button" onClick={copy} className={`btn ${canShare ? "btn-secondary" : "btn-primary"}`} data-invite="copy">
        <LinkChain className="size-5" />
        Copy link
      </button>
      <a href={mail} className="btn btn-secondary" data-invite="email">
        <Envelope className="size-5" />
        Email a friend
      </a>
      <p role="status" aria-live="polite" className={said ? "invite-said" : "sr-only"}>
        {said}
      </p>
    </div>
  );
}
