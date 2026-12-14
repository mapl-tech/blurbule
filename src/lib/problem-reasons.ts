// What a learner can report about something they bought (lib/problem-reports.ts). No imports, so forms can use it.

export const PROBLEM_REASONS = {
  video: [
    ["wont_play", "The video won’t play"],
    ["incomplete", "It’s incomplete, or not what the page described"],
    ["other", "Something else"],
  ],
  live: [
    ["no_session", "The session didn’t take place"],
    ["incomplete", "It was cut short, or wasn’t what was booked"],
    ["other", "Something else"],
  ],
} as const satisfies Record<"video" | "live", readonly (readonly [string, string])[]>;

export type ProblemReason = (typeof PROBLEM_REASONS)[keyof typeof PROBLEM_REASONS][number][0];

export const problemReasonLabel = (kind: "video" | "live", reason: string) =>
  (PROBLEM_REASONS[kind] as readonly (readonly [string, string])[]).find(([r]) => r === reason)?.[1] ?? "Something else";
