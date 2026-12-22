"use client";

import { useFormStatus } from "react-dom";
import { chooseCardLook } from "@/app/actions/studio";
import { Star } from "@/components/icons";

// The star in the corner of each published full look on the artist's Looks page (the user, 2026-12-20: "the artist will
// get to pick which look (full look) they want displayed for the card deck for learners to see and the look gets a
// corresponding favorite/star bage"): gold and filled on the one learners see on their card, a button on the others.

/** Where the star sits: the photo's top right corner, over the card's link (so the star is its own tap): 12px into the
 * photo, which sits 12px inside its white box (the Looks page's boxes, 2026-12-20). */
const SPOT = "absolute top-6 right-6 z-10";
/** The star's round, 44px to tap, with a soft shadow so it reads on any photo. */
const ROUND = "grid size-11 place-items-center rounded-full shadow-[0_1px_6px_color-mix(in_srgb,var(--cocoa)_30%,transparent)]";

/** The look learners see on the artist's card: a gold badge, not a button (there's always one, so nothing to undo). */
export function CardLookBadge({ title }: { title: string }) {
  return (
    <span role="img" aria-label={`Starred: learners see ${title} first on your card`} title="Learners see this look first on your card" className={`${SPOT} ${ROUND} bg-[var(--gold)] text-cocoa`}>
      <Star filled className="size-5" />
    </span>
  );
}

/** Another published full look: pressing its star puts it on the card instead (chooseCardLook). */
export function CardLookStar({ lookId, title }: { lookId: string; title: string }) {
  return (
    <form action={chooseCardLook} className={SPOT}>
      <input type="hidden" name="look" value={lookId} />
      <StarButton title={title} />
    </form>
  );
}

function StarButton({ title }: { title: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-label={`Star ${title} to show it first on your card`}
      title="Show this look first on your card"
      className={`${ROUND} bg-white/90 text-cocoa transition-colors duration-150 hover:bg-[var(--gold-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 disabled:bg-[var(--gold-soft)] motion-reduce:transition-none`}
    >
      <Star filled={pending} className="size-5" />
    </button>
  );
}
