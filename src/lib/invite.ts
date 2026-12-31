import { SITE_URL } from "./site-url";

/**
 * Inviting a friend (the user, 2026-12-31: "in each newsletter, enable such that the recipient can invite a friend to
 * join blurbule"): a block in every newsletter (lib/newsletter.ts) opens /invite, which shares a link to the home page.
 * No rewards, and no record of who invited whom: the link only carries campaign tags, so Google Analytics can count the
 * visits invites bring (lib/analytics-path.ts keeps utm_*), and the person's own phone or email app sends it.
 */

/** The link a friend gets. */
export const inviteLink = (origin = SITE_URL) => `${origin}/?utm_source=newsletter&utm_medium=invite`;

/** The email a friend gets, written in the person's own email app. The words say only what the site itself says. */
export const INVITE_SUBJECT = "Have a look at Blurbule";
export const INVITE_BODY =
  "Blurbule matches you with makeup pros who share your skin tone, undertone and features, then you learn their tricks in video tutorials and live sessions.";

/** The block at the end of every newsletter. */
export const newsletterInvite = (origin = SITE_URL) => ({
  heading: "Know someone who’d love Blurbule?",
  text: "Send them a link. They’ll find makeup artists who share their features.",
  label: "Invite a friend",
  url: `${origin}/invite?utm_source=newsletter&utm_medium=email&utm_campaign=invite`,
});
