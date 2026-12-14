// Why someone reports a look or an artist (lib/moderation.ts), shared by the report form and the server.

export type ReportTargetKind = "look" | "artist";

export const REPORT_REASONS = {
  misleading: { label: "It’s not a real tutorial, or it isn’t what it says", for: ["look"] },
  copyright: { label: "It copies someone else’s work", for: ["look", "artist"] },
  unsafe: { label: "It could hurt someone, like unsafe products or advice", for: ["look"] },
  offensive: { label: "Nudity, hate, bullying or harassment", for: ["look", "artist"] },
  self_promotion: { label: "Advertising, contact details or a way to go elsewhere", for: ["look", "artist"] },
  impersonation: { label: "Pretending to be someone else", for: ["artist"] },
  other: { label: "Something else", for: ["look", "artist"] },
} as const satisfies Record<string, { label: string; for: readonly ReportTargetKind[] }>;

export type ReportReason = keyof typeof REPORT_REASONS;

export const isReportReason = (v: unknown): v is ReportReason => typeof v === "string" && Object.hasOwn(REPORT_REASONS, v);

/** The reasons that fit what's being reported, in the order the form lists them. */
export const reasonsFor = (kind: ReportTargetKind) =>
  (Object.keys(REPORT_REASONS) as ReportReason[]).filter((r) => (REPORT_REASONS[r].for as readonly ReportTargetKind[]).includes(kind));

/** Reasons we can't look into without more words: what else, or whose work it copies. */
export const DETAILS_NEEDED: readonly ReportReason[] = ["copyright", "other"];

export const REPORT_DETAILS_MAX = 1000;
/** What our team tells an artist when it takes a look down or hides them. */
export const MODERATION_NOTE_MAX = 600;
