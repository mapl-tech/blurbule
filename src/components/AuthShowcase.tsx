import type { ReactNode } from "react";
import { DeckPhone } from "@/components/DeckDemo";

/**
 * The log-in and sign-up pages' layout: the form, and beside it from 1024px up the home page's phone with the matches
 * deck, sample faces under made-up names, never anyone's account (the user, 2026-12-19: "use this picture on the sign in
 * page and it can be showed to people that are new to the site and not provided face data", "also the sign up page").
 * It used to show the newest or oldest published look: an artist's own photos, in front of people who haven't added a
 * face photo, when everywhere else a look waits for one (lib/face-gate.ts). `formWidth`: the form column's max-width class.
 */
export function AuthLayout({ formWidth, aside, children }: { formWidth: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="container-page grid gap-12 py-12 md:py-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:items-center lg:gap-20">
      {/* The header keeps its "Find my matches" here, as on every page but /start (the user, 2026-12-20: "The button in the hero disappears", about the sign-up page; it
          used to step aside for the form's button, design review 2026-12-19). */}
      <div className={`mx-auto w-full ${formWidth} lg:mx-0 lg:justify-self-end`}>{children}</div>
      {/* `aside`: another picture beside the form, given as the grid's second item (the artist sign-up's showcase);
          without one, the matches deck. */}
      {aside ?? <DeckAside />}
    </div>
  );
}

/** The matches deck beside the form, from 1024px up: the layout's own picture, and the sign-up page's for learners. */
export function DeckAside() {
  return (
    <div className="hidden lg:block">
      <div className="mx-auto w-full max-w-[320px]">
        <DeckPhone still lead />
      </div>
    </div>
  );
}
