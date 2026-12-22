import type { ReactNode } from "react";
import { SOCIAL_LINKS, type SocialName } from "@/lib/site-nav";

/** Each network's mark as a line drawing, in the same 2px line as the site's other icons. */
const MARKS: Record<SocialName, ReactNode> = {
  Facebook: <path d="M7 10v4h3v7h4v-7h3l1-4h-4V8a1 1 0 0 1 1-1h3V3h-3a5 5 0 0 0-5 5v2H7z" />,
  Instagram: (
    <>
      <path d="M4 8a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" />
      <path d="M9 12a3 3 0 1 0 6 0a3 3 0 0 0-6 0" />
      <path d="M16.5 7.5v.01" />
    </>
  ),
  TikTok: <path d="M21 7.917v4.034a9.948 9.948 0 0 1-5-1.951v4.5a6.5 6.5 0 1 1-8-6.326v4.326a2.5 2.5 0 1 0 4 2V3h4.083A6.005 6.005 0 0 0 21 7.917z" />,
};

/**
 * Blurbule's social accounts, as round 44px buttons in the footer (the user, 2026-12-20: "add social links to the footer,
 * add facebook, instagram, and tiktok"). Each opens in a new tab and says so to screen readers. An address the user
 * hasn't confirmed shows only in development (the preview), never in a build, so no guessed link reaches the site.
 */
export function SocialLinks() {
  const links = SOCIAL_LINKS.filter((s) => s.confirmed || process.env.NODE_ENV === "development");
  if (!links.length) return null;
  return (
    <ul role="list" aria-label="Blurbule on social media" className="flex gap-2">
      {links.map((s) => (
        <li key={s.name}>
          <a
            href={s.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Blurbule on ${s.name} (opens in a new tab)`}
            className="grid size-11 place-items-center rounded-full border-2 border-card-edge bg-white text-ink-2 transition-colors hover:border-rose-700 hover:text-rose-700"
          >
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {MARKS[s.name]}
            </svg>
          </a>
        </li>
      ))}
    </ul>
  );
}
