/**
 * Where people can write to Blurbule about anything general (the user, 2026-12-11: hello@ is "for general inquiries"):
 * CONTACT_EMAIL, or the real inbox when it isn't set.
 */
export const CONTACT_EMAIL = process.env.CONTACT_EMAIL || "hello@blurbule.com";

/**
 * Where orders, payments, bookings and refunds go (the user, 2026-12-11: orders@ is "for anything orders, payments,
 * bookings, refunds"): those emails are sent from it and answered to it, and Contact us messages about them are copied
 * to it. ORDERS_EMAIL, or the real inbox when it isn't set.
 */
export const ORDERS_EMAIL = process.env.ORDERS_EMAIL || "orders@blurbule.com";

/** Every kind of question or problem someone might bring. The keys are stored with each message. */
export const CONTACT_TOPICS = {
  bug: "Something isn’t working (a bug)",
  account: "Logging in or my account",
  payment: "A payment, receipt or refund",
  tutorial: "A tutorial: video, captions or product links",
  live: "A live session or booking",
  matching: "My matches or face profile",
  learner: "A question about learning",
  artist: "A question about teaching",
  payout: "Artist earnings or payouts",
  report: "Report a look, a profile or a copyright problem",
  privacy: "Privacy or my data",
  feedback: "An idea or feedback",
  press: "Press, brands or partnerships",
  other: "Something else",
} as const;

export type ContactTopic = keyof typeof CONTACT_TOPICS;

export const isContactTopic = (v: unknown): v is ContactTopic => typeof v === "string" && Object.hasOwn(CONTACT_TOPICS, v);

/** The Contact us topics about a payment or a refund, a booking, or being paid: their messages go to ORDERS_EMAIL. */
export const ORDER_TOPICS: readonly ContactTopic[] = ["payment", "live", "payout"];

/** The inbox a Contact us message on this topic is copied to. */
export const inboxFor = (topic: ContactTopic) => (ORDER_TOPICS.includes(topic) ? ORDERS_EMAIL : CONTACT_EMAIL);

/** The topics as the menu groups them, so the list reads in a few short runs instead of one long one. */
export const CONTACT_GROUPS: { label: string; topics: ContactTopic[] }[] = [
  { label: "Something’s wrong", topics: ["bug", "account", "payment", "tutorial", "live"] },
  { label: "Questions", topics: ["matching", "learner", "artist", "payout"] },
  { label: "Safety and privacy", topics: ["report", "privacy"] },
  { label: "Everything else", topics: ["feedback", "press", "other"] },
];

/** What helps us answer each kind of message, shown under the message box once that topic is chosen. */
/** The hint for a message about anything without a hint of its own (the user, 2026-12-17). */
const ANY_DETAIL = "Any detail that helps us get back to you or resolve your issue.";

export const CONTACT_HINTS: Record<ContactTopic, { text: string; link?: { href: string; label: string } }> = {
  bug: { text: "Tell us what you were doing, what you expected and what happened instead. We add your browser and device for you." },
  account: { text: "Tell us what’s happening, and write from the email address on your account if you can. Never send us your password." },
  payment: { text: "Your order number helps us find it fast. It’s on your Payments page, on each receipt and in our emails about it." },
  tutorial: { text: "Which tutorial, and what’s wrong? For example, the video won’t play, a step is missing or a product link is broken." },
  live: { text: "Which session is it, and when is it, or when was it?" },
  matching: { text: "Tell us what doesn’t look right: a feature, your skin tone or type, or the artists you’re seeing." },
  learner: { text: ANY_DETAIL },
  artist: { text: ANY_DETAIL },
  payout: { text: "Tell us the country your payouts go to and what your Earnings page shows." },
  report: {
    text: "The quickest way is the Report it link on the look or the artist’s page. Or tell us here where it is (a link is best) and why it should come down. For a copyright complaint, include the details our Terms list.",
    link: { href: "/terms#reporting-content", label: "What a copyright complaint needs" },
  },
  privacy: {
    text: "Tell us what you’d like: a copy of your data, a correction, or for us to delete it.",
    link: { href: "/privacy", label: "Read our Privacy Policy" },
  },
  feedback: { text: "Something you’d love us to add, or something that bugs you? We read every message." },
  press: { text: "Tell us who you are and what you have in mind." },
  other: { text: ANY_DETAIL },
};

/**
 * A browser and device in a few words, from its user agent, for the team reading a bug report: "Chrome 131 on macOS",
 * "Safari on iPhone". Unknown parts are left out; with nothing known, null.
 */
export function describeBrowser(ua: string | null | undefined): string | null {
  if (!ua) return null;
  const version = (re: RegExp) => ua.match(re)?.[1]?.split(".")[0];
  const browser = /SamsungBrowser\//.test(ua)
    ? `Samsung Internet ${version(/SamsungBrowser\/([\d.]+)/) ?? ""}`
    : /Edg(A|iOS)?\//.test(ua)
      ? `Edge ${version(/Edg(?:A|iOS)?\/([\d.]+)/) ?? ""}`
      : /OPR\//.test(ua)
        ? `Opera ${version(/OPR\/([\d.]+)/) ?? ""}`
        : /Firefox\/|FxiOS\//.test(ua)
          ? `Firefox ${version(/(?:Firefox|FxiOS)\/([\d.]+)/) ?? ""}`
          : /CriOS\/|Chrome\//.test(ua)
            ? `Chrome ${version(/(?:CriOS|Chrome)\/([\d.]+)/) ?? ""}`
            : /Safari\//.test(ua)
              ? `Safari ${version(/Version\/([\d.]+)/) ?? ""}`
              : null;
  const device = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /CrOS/.test(ua)
          ? "ChromeOS"
          : /Mac OS X|Macintosh/.test(ua)
            ? "macOS"
            : /Windows/.test(ua)
              ? "Windows"
              : /Linux/.test(ua)
                ? "Linux"
                : null;
  const parts = [browser?.trim(), device].filter(Boolean);
  return parts.length ? parts.join(" on ") : null;
}
