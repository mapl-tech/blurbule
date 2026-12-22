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

/**
 * How a sentence names a look, and where its video starts: the same for every kind, "the complete look … from bare to
 * finished" (the user, 2026-12-19: "make generic like 'It shows the complete look on the artist’s face, from bare to
 * finished.'"). From 2026-12-17 each kind had its own ("the complete lip combo, from bare lips to finished"), so the
 * checklists still ask for a look's kind (checklist-items.ts).
 */
const SPAN = { noun: "look", bare: "bare" } as const;

/** A look in a sentence, and where its video starts: the same whatever its kind. */
export const lookSpan = (_kind?: string | null) => SPAN;

/** Whether a look covers the whole face: only these are used for matching and the decks. */
export const isFullLook = (v: string | null | undefined) => !v || v === "full";

/** The part a partial look covers, in learners' words. */
const PART_ONLY: Record<string, string> = { eyes: "eyes only", lips: "lips only", brows: "brows only", base: "base only", cheeks: "cheeks only" };

/**
 * What a look covers, where learners choose it and pay: "Full look: whole face", or "Partial look: lips only" (the user,
 * 2026-12-20: "it should be clear to learners when they are tryint to purchase a full look vs partial look").
 */
export const lookCoverage = (v: string | null | undefined) =>
  isFullLook(v) ? "Full look: whole face" : `Partial look: ${PART_ONLY[v as string] ?? "part of the face"}`;

/**
 * How long a live session of a look can be, in minutes (the user, 2026-12-15: "30mins, 1hr, 1.5h, 2h, 2.5h, 3h, 3.5h,
 * 4h"; was 15 minutes to 2 hours). Looks set to a length no longer here keep it until their artist chooses another.
 */
export const LIVE_LENGTHS = [30, 60, 90, 120, 150, 180, 210, 240] as const;
/** What a new look's session length starts at. */
export const DEFAULT_LIVE_LENGTH = 60;

/** The longest note our team can send back with a video that needs more. */
export const REVIEW_NOTE_MAX = 600;
