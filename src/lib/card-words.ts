import { APP_CARD_CHARGED } from "./app-artist-words";

// What an artist's card on file is charged for, as the site says it and as the app does. On the site the card pays for
// look spots and team checks too; in the app those are bought through Apple (lib/app-spots.ts, lib/app-checks.ts), so
// the app's line (where it may mention our fees: the US App Store) says only what's owed (the user, 2026-12-28: "A").

/** The site's words. */
export const CARD_CHARGED = "It’s charged for any look spots or team checks you pay for, and anything you owe Blurbule.";
/** One of the site's lines as the app says it: what the card is charged for, without look spots and team checks. */
export const appCardWords = (text: string) => text.replace(CARD_CHARGED, APP_CARD_CHARGED);
