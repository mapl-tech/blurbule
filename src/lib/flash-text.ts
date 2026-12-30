// Words the site shows on the page someone lands on (components/Flash.tsx) that the iPhone app shows too, kept apart
// from that component, which runs in the browser, so the app's routes can send the same words (api/app/google/session).

/** Logged in with Google for the first time on an account nobody had confirmed (lib/google.ts, signIn). */
export const FRESH_GOOGLE =
  "You’re logged in with Google. This email address hadn’t been confirmed before, so in case someone else signed up with it by mistake, the account now has your name from Google and no face photo. Take a new one to carry on.";

/** Logged in with Apple, in the app or on the site, for the first time on an account nobody had confirmed (lib/apple.ts, signInWithApple). */
export const FRESH_APPLE =
  "You’re logged in with Apple. This email address hadn’t been confirmed before, so in case someone else signed up with it by mistake, the account now has your name from Apple and no face photo. Take a new one to carry on.";
