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
 * in the footer (components/SocialLinks.tsx), in the iPhone app's You tab (api/app/profile) and in what the home page and
 * blog tell search engines (organizationLd). The addresses are the user's own (2026-12-30), less what only picks a tab or
 * a language ("?sk=directory_intro", "?lang=en"): the Facebook Page has no username yet, so it's at its number. A new
 * account starts as `confirmed: false`, which keeps it out of every build (only the preview, next dev, shows it) until
 * the user gives its address.
 */
export const SOCIAL_LINKS: { name: SocialName; url: string; confirmed: boolean }[] = [
  { name: "Facebook", url: "https://www.facebook.com/people/Blurbule/61595311064733/", confirmed: true },
  { name: "Instagram", url: "https://www.instagram.com/blurbule/", confirmed: true },
  { name: "TikTok", url: "https://www.tiktok.com/@blurbule", confirmed: true },
];

/** The accounts that are really Blurbule's: the only ones the site, the app and search engines are given. */
export const CONFIRMED_SOCIAL = SOCIAL_LINKS.filter((s) => s.confirmed);

/**
 * Who Blurbule is, for search engines (schema.org Organization): the name, the address, the logo, and its own social
 * accounts, so a search for Blurbule can show them beside the site. On the home page, and as each blog post's author.
 */
export function organizationLd(siteUrl: string) {
  return {
    "@type": "Organization",
    "@id": `${siteUrl}/#organization`,
    name: "Blurbule",
    url: siteUrl,
    logo: `${siteUrl}/icons/icon-512.png`,
    sameAs: CONFIRMED_SOCIAL.map((s) => s.url),
  };
}
