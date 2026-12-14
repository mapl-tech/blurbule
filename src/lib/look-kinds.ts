// What a look covers: the whole face, or one part of it, like a lip combo. Partial looks are sold like full looks, as a
// tutorial, live or both, but only full looks are used for matching and the swipe decks (the user, 2026-12-12).
// No imports, so the browser and the server can share it.

export const LOOK_KINDS = [
  { value: "full", label: "Full look", hint: "The whole face: skin, eyes, cheeks and lips." },
  { value: "eyes", label: "Eye look", hint: "Shadow, liner and lashes." },
  { value: "lips", label: "Lip combo", hint: "Liner, colour and gloss." },
  { value: "brows", label: "Brows", hint: "Shaping, filling and setting." },
  { value: "base", label: "Base", hint: "Skin prep, foundation, concealer and powder." },
  { value: "cheeks", label: "Cheeks", hint: "Blush, bronzer, contour and highlight." },
] as const;

export type LookKind = (typeof LOOK_KINDS)[number]["value"];

export const isLookKind = (v: unknown): v is LookKind => LOOK_KINDS.some((k) => k.value === v);

/** "Lip combo"; a full look for anything unknown. */
export const lookKindLabel = (v: string | null | undefined) => LOOK_KINDS.find((k) => k.value === v)?.label ?? "Full look";

/** What a complete video of this kind shows, for the team's check and the artist's guidance. */
export const completeLookFor = (v: string | null | undefined) =>
  v === "full" || !isLookKind(v) ? "the whole look, from bare skin to finished" : `the whole ${lookKindLabel(v).toLowerCase()}, from bare to finished`;

/** Whether a look covers the whole face: only these are used for matching and the decks. */
export const isFullLook = (v: string | null | undefined) => !v || v === "full";

/** How long a live session of a look can be, in minutes. */
export const LIVE_LENGTHS = [15, 30, 45, 60, 75, 90, 120] as const;

/** The longest note our team can send back with a video that needs more. */
export const REVIEW_NOTE_MAX = 600;
