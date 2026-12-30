// The words for the other ways in (Continue with Apple, Continue with Google), so each page names the ones it offers,
// or the ones an account uses, the same way.

export type Ways = { apple: boolean; google: boolean };

/** "Apple or Google", "Apple" or "Google": the ways a page offers, as a choice. */
export const continueWith = (w: Ways) => (w.apple && w.google ? "Apple or Google" : w.apple ? "Apple" : "Google");

/** "Continuing with Apple or Google", or with the one way the page offers. */
export const continueLead = (w: Ways) => `Continuing with ${continueWith(w)}`;

/** "Apple and Google", "Apple" or "Google": the ways an account logs in, all together. */
export const signInWith = (w: Ways) => (w.apple && w.google ? "Apple and Google" : w.apple ? "Apple" : "Google");
