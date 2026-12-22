import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight, Check } from "@/components/icons";
import { DeckPhone } from "@/components/DeckDemo";

/**
 * A page's closing panel, one family on the blog, at the end of a post, on About and on the FAQ (the user, 2026-12-20:
 * "The CTA need to look award winning and not plain"): the gradient with depth (globals.css, "cta panels"), the words
 * and the one action, and a picture of where the action leads: beside the words from 1024px, rising from the panel's
 * foot on phones and tablets. The picture is decoration, as the words say it all: hidden from screen readers, and
 * nothing in it can be focused or pressed.
 */
export function CtaPanel({ picture, newsletter = false, children }: { picture: ReactNode; newsletter?: boolean; children: ReactNode }) {
  return (
    // data-newsletter-panel: the page's own newsletter sign-up, so the footer doesn't ask a second time (globals.css).
    <div className="s-panel cta-panel" data-newsletter-panel={newsletter || undefined}>
      <div className="cta-copy">{children}</div>
      <div className="cta-visual" aria-hidden inert>
        {picture}
      </div>
    </div>
  );
}

/**
 * The learners' action: the one button, then what it costs them, which is nothing, under it. The button is the white
 * pill with the gradient arrow in it, as the newsletter's white pill holds its gradient button.
 */
export function FindMatchesAction() {
  return (
    <>
      <Link href="/start" className="btn btn-light btn-lg cta-btn mt-12 w-full sm:w-auto">
        Find my matches
        <span className="cta-btn-icon">
          <ArrowRight />
        </span>
      </Link>
      <ul role="list" className="s-checks mt-4">
        {["Browse matches for free", "No sign-up needed"].map((t) => (
          <li key={t}>
            <Check />
            {t}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Where "Find my matches" leads: the matches deck on a phone, with the home page's sample cards (DeckDemo). */
export function MatchesPicture() {
  return (
    <div className="cta-phone">
      <DeckPhone still />
    </div>
  );
}
