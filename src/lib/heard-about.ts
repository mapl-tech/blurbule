/**
 * "How did you hear about us?" on the sign-up forms (the user, 2026-12-30: "add something like 'how you heard about us'
 * when someone is registring an account", optional). The answer is kept on the account (db/40) for our team: admin People
 * shows it, with a count by answer. Skipping it is fine; nothing else depends on it. Facebook, Pinterest, Reddit and
 * "ChatGPT or another AI" added 2026-12-31 (the user: "add facebook, AI/chatgpt,etc"; db/42).
 */
export const HEARD_ABOUT = [
  { key: "instagram", label: "Instagram" },
  { key: "tiktok", label: "TikTok" },
  { key: "facebook", label: "Facebook" },
  { key: "youtube", label: "YouTube" },
  { key: "pinterest", label: "Pinterest" },
  { key: "reddit", label: "Reddit" },
  { key: "search", label: "Google or another search" },
  { key: "ai", label: "ChatGPT or another AI" },
  { key: "friend", label: "A friend" },
  { key: "artist", label: "A makeup artist" },
  { key: "other", label: "Other" },
] as const;

export type HeardAbout = (typeof HEARD_ABOUT)[number]["key"];

/** The longest answer typed under Other. */
export const HEARD_OTHER_MAX = 60;

export const heardAboutLabel = (key: string | null | undefined) => HEARD_ABOUT.find((h) => h.key === key)?.label ?? null;

/**
 * What the form sent, made safe: a listed answer or nothing, and the text typed under Other (spaces tidied, cut to
 * HEARD_OTHER_MAX), kept only with Other. Anything unexpected counts as skipped, so the question can never stop a sign-up.
 */
export function parseHeardAbout(choice: unknown, other: unknown): { heard: HeardAbout | null; other: string | null } {
  const heard = HEARD_ABOUT.find((h) => h.key === choice)?.key ?? null;
  if (heard !== "other") return { heard, other: null };
  const typed = typeof other === "string" ? other.replace(/\s+/g, " ").trim().slice(0, HEARD_OTHER_MAX).trim() : "";
  return { heard, other: typed || null };
}
