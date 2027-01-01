// What an artist still has to do before learners can find them or anything they sell (card-sql.LISTED): their tax
// information (the user, 2026-12-15: "tutorials stop selling") and a card that works (the user, 2026-12-31: "the card is
// associated with the artist not the look so once the card is done, the artist can be shown to learners on the deck").
// Words only, so pages, the app's answers and emails say it the same way. queries.artistWait works it out.

/** `card`: none saved, or the one saved has expired. Null when nothing is missing. */
export type ArtistWait = { tax: boolean; card: "none" | "expired" | null } | null;

/** "add your tax information and save a card", what's left, as the artist is told it: "…until you ___." */
export function waitYou(w: NonNullable<ArtistWait>) {
  const card = w.card === "expired" ? "save a new card" : w.card ? "save a card" : null;
  return [w.tax ? "add your tax information" : null, card].filter(Boolean).join(" and ");
}

/** "adds their tax information and saves a card", as anyone else is told it: "…until this artist ___." */
export function waitThey(w: NonNullable<ArtistWait>) {
  const card = w.card === "expired" ? "saves a new card" : w.card ? "saves a card" : null;
  return [w.tax ? "adds their tax information" : null, card].filter(Boolean).join(" and ");
}

/** Where the first thing left is done: the card first, as the set-up list orders them. */
export const waitHref = (w: NonNullable<ArtistWait>) => (w.card ? "/studio/payouts?tab=card" : "/studio/payouts?tab=tax");

/** The button to it. */
export const waitCta = (w: NonNullable<ArtistWait>) => (w.card ? (w.card === "expired" ? "Save a new card" : "Save a card") : "Add it now");
