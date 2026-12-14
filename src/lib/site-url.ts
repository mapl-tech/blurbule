// The site's public address for absolute links in metadata (the sitemap, robots.txt, share previews). Set SITE_URL in
// production; locally it's the dev server. Import-free, so metadata files can use it at build time.
export const SITE_URL = (process.env.SITE_URL || "http://localhost:3000").replace(/\/+$/, "");

/** Whether the site is at a public address (a live or preview site) rather than on this computer. */
export const ON_PUBLIC_ADDRESS = !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(SITE_URL);

/**
 * The sample accounts `npm run seed` makes are on this domain, and they share a password printed in the README. At a
 * public address they're locked: they can't sign in (a known admin login would open real people's details) and nobody
 * can sign up or move to an address on it (which would also put the demo notice in the footer). DEMO_LOGIN=on opens
 * them, for a private preview of the demo.
 */
const SAMPLE_DOMAIN = "@makemeup.test";
export const isSampleEmail = (email: string) => email.trim().toLowerCase().endsWith(SAMPLE_DOMAIN);
export const sampleAccountsLocked = () => ON_PUBLIC_ADDRESS && process.env.DEMO_LOGIN !== "on";
/** What signing up with, or moving to, such an address says (a .test address can't receive mail anyway). */
export const SAMPLE_EMAIL_ERROR = "That address can't receive email. Use one that can.";
