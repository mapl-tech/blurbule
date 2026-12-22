/**
 * The site's public places, in three groups. The header's menus and the footer's columns are both drawn from this
 * list, under the same names, so everything in one can be found in the other.
 */
export type SiteLink = { href: string; label: string; /** One line under the label in the header's menus. */ note: string };
export type SiteGroup = {
  id: string;
  /** The footer column's heading, and the header menu's name. */
  title: string;
  links: SiteLink[];
};

export const SITE_GROUPS: SiteGroup[] = [
  {
    id: "learners",
    title: "For learners",
    links: [
      { href: "/start", label: "Find my matches", note: "Snap a selfie and meet your closest pros" },
      { href: "/skin-tone", label: "Find my shade", note: "From one photo, or pick it yourself" },
      { href: "/#how-it-works", label: "How matching works", note: "From your selfie to your first tutorial" },
    ],
  },
  {
    id: "artists",
    title: "For makeup artists",
    links: [
      // "Start teaching" opens the artists' own page, which has the sign-up on it (the user, 2026-12-20: “Clicking start your teaching takes you to sign up page for artist, it needs to link to a landing page for artists”).
      { href: "/for-artists", label: "Start teaching", note: "What you earn and how it works" },
      { href: "/faq#artists", label: "Artist questions", note: "Fees, payouts and look spots" },
    ],
  },
  {
    id: "company",
    title: "Resources",
    links: [
      { href: "/about", label: "About us", note: "Why Blurbule exists" },
      { href: "/blog", label: "Blog", note: "Guides to shades, undertones and eye shapes" },
      { href: "/faq", label: "Questions and answers", note: "Matching, privacy, prices and payouts" },
      { href: "/contact", label: "Contact us", note: "Send a message and we’ll reply by email" },
    ],
  },
];

export type SocialName = "Facebook" | "Instagram" | "TikTok";
/**
 * Blurbule's social accounts, in the order the user named them (2026-12-20: "add facebook, instagram, and tiktok"), shown
 * in the footer (components/SocialLinks.tsx). The addresses below are PLACEHOLDERS until the user gives the real ones:
 * `confirmed: false` keeps each out of every build, so only the preview (next dev) shows it. Set the address the user
 * gives and `confirmed: true`.
 */
export const SOCIAL_LINKS: { name: SocialName; url: string; confirmed: boolean }[] = [
  { name: "Facebook", url: "https://www.facebook.com/", confirmed: false },
  { name: "Instagram", url: "https://www.instagram.com/", confirmed: false },
  { name: "TikTok", url: "https://www.tiktok.com/", confirmed: false },
];
