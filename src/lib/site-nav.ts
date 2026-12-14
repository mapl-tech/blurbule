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
      { href: "/signup?role=expert", label: "Start teaching", note: "Create your artist account" },
      { href: "/#teach", label: "Why teach here", note: "Reach learners who share your features" },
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
