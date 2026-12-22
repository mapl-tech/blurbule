// Why someone reports a look or an artist (lib/moderation.ts), shared by the report form and the server.

export type ReportTargetKind = "look" | "artist";

// An artist's page is reported for what's on it, its photos and words (the user, 2026-12-17): what happened in a tutorial
// or a live session is reported from that tutorial or session. So it has no "copies someone else's work" (photos of
// someone else are "Pretending to be someone else"), and two reasons have plainer names. Our team sees the same names.
export const REPORT_REASONS = {
  misleading: { label: "It’s not a real tutorial, or it isn’t what it says", for: ["look"] },
  copyright: { label: "It copies someone else’s work", for: ["look"] },
  unsafe: { label: "It could hurt someone, like unsafe products or advice", for: ["look"] },
  offensive: { label: "Inappropriate content", hint: "Like nudity, hate or bullying", for: ["look", "artist"] },
  self_promotion: { label: "Self-promotion", hint: "Like ads, contact details or links to other sites", for: ["look", "artist"] },
  impersonation: { label: "Pretending to be someone else", for: ["artist"] },
  other: { label: "Something else", for: ["look", "artist"] },
} as const satisfies Record<string, { label: string; hint?: string; for: readonly ReportTargetKind[] }>;

export type ReportReason = keyof typeof REPORT_REASONS;

export const isReportReason = (v: unknown): v is ReportReason => typeof v === "string" && Object.hasOwn(REPORT_REASONS, v);

/** The reasons that fit what's being reported, in the order the form lists them. */
export const reasonsFor = (kind: ReportTargetKind) =>
  (Object.keys(REPORT_REASONS) as ReportReason[]).filter((r) => (REPORT_REASONS[r].for as readonly ReportTargetKind[]).includes(kind));

/** Reasons we can't look into without more words: what else, or whose work it copies. */
export const DETAILS_NEEDED: readonly ReportReason[] = ["copyright", "other"];

/** A reason's short example, under its name on the form. */
export const reasonHint = (r: ReportReason): string | undefined => (REPORT_REASONS[r] as { hint?: string }).hint;

/**
 * One report can give several reasons (the user, 2026-12-17: "the options ... should work collectively"). A report
 * keeps one reason, the first in the form's order, because the database allows one of the keys above; the others are
 * named at the start of its details, where our team reads them ("Also: Self-promotion."). Reports from before have one
 * reason and no such line, and read as they always did.
 */
export function withOtherReasons(reasons: readonly ReportReason[], details: string): { reason: ReportReason; details: string } {
  const [first, ...rest] = reasons;
  if (!rest.length) return { reason: first, details };
  const also = `Also: ${rest.map((r) => REPORT_REASONS[r].label).join("; ")}.`;
  return { reason: first, details: details ? `${also}\n\n${details}` : also };
}

export const REPORT_DETAILS_MAX = 1000;
/** What our team tells an artist when it takes a look down or hides them. */
export const MODERATION_NOTE_MAX = 600;
