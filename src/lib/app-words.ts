import { libraryLede } from "./library";
import type { noNoticesText } from "./notices";

// The iPhone app's own shorter words (the user, 2026-12-26: "i want the mobile app to be as clean as possible and not
// too wordy. keep it simple, engaging and inviting", in a playful voice). The website keeps its own words: these are
// sent to the app only, through /api/app/*. Money, refund, legal and consent wording is never shortened here.

/** What a live session gives (the site's LIVE_GIVES, components/TickList.tsx), shorter. */
export const APP_LIVE_GIVES: readonly (readonly [string, string])[] = [
  ["The full product list", "Every shade and where to buy it, after your session."],
  ["A replay to keep", "Rewatch it anytime in your library."],
  // Ad-free (the user, 2026-12-30), as the website's booking page says it.
  ["Uninterrupted and ad-free", "Live and on the replay."],
];

/** A learner's Sessions tab, under its title (the site's LEARNER_SESSIONS_LEDE, lib/sessions-list.ts). */
export const APP_SESSIONS_LEDE = "One to one with a pro, on a video call. The replay is yours to keep.";
/** The learner's empty Sessions tab: none of their matches teach live (the site's NO_LIVE_MATCHES), or no face profile. */
export const APP_NO_LIVE_MATCHES_BODY = "None of your matches teach live yet. Their tutorials are ready when you are!";
export const APP_NO_PROFILE_SESSIONS_BODY = "Live sessions are with your matches, so start with a selfie.";

/** The Library tab's line under its title: what's in it (the site's own count), or what it's for while it's empty. */
export function appLibraryLede(looks: number, recordings: number) {
  // Ad-free (the user, 2026-12-30), as the website's library says it.
  return looks + recordings > 0 ? `${libraryLede(looks, recordings)} Every one plays uninterrupted and ad-free.` : "Your tutorials and session replays live here.";
}
/** The empty Library's card (the site's EMPTY_LIBRARY body, lib/library.ts). */
export const APP_EMPTY_LIBRARY_BODY = "Unlock a tutorial and it lands here, ready to rewatch.";

/** The notifications list with nothing in it (the site's noNoticesText, lib/notices.ts). */
export function appNoNoticesText(...[user, side]: Parameters<typeof noNoticesText>) {
  return user.learns && user.teaches
    ? "All quiet for now. News for both your profiles shows up here."
    : side === "artist"
      ? "All quiet for now. Session requests, payouts and news about your looks show up here."
      : "No pings yet! New matches and session news show up here.";
}
