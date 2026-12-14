// Times within a tutorial video, shared by the server pages and the players and editors in the browser.

/** Chapters must be at least this far apart, so each one is a real step rather than a moment. */
export const MIN_CHAPTER_GAP = 10;
/** A step's name: a short label to skip to, not a sentence (the user's limit, 2026-12-11). */
export const CHAPTER_TITLE_MAX = 50;
export const TRANSCRIPT_LINE_MAX = 600;
export const TRANSCRIPT_LINES_MAX = 5000;

/** 0 → "0:00", 245 → "4:05", 3723 → "1:02:03": how video players write a position. */
export function videoTime(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** The words a screen reader says for a position: "4 minutes 5 seconds". */
export function spokenTime(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const parts = [
    h ? `${h} hour${h === 1 ? "" : "s"}` : "",
    m ? `${m} minute${m === 1 ? "" : "s"}` : "",
    s % 60 || (!h && !m) ? `${s % 60} second${s % 60 === 1 ? "" : "s"}` : "",
  ];
  return parts.filter(Boolean).join(" ");
}

/** "4:05", "04:05" or "1:02:03" (a bare number is seconds) → seconds; null if it isn't a time. */
export function parseVideoTime(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(:\d{1,2}){0,2}$/.test(t)) return null;
  const parts = t.split(":").map(Number);
  if (parts.slice(1).some((p) => p > 59)) return null;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

/** A video's length for a list of facts: "32 min", or "45 sec" under a minute. */
export function videoLength(seconds: number) {
  return seconds < 60 ? `${Math.round(seconds)} sec` : `${Math.round(seconds / 60)} min`;
}

/** The same length in words, for a sentence: "a 32-minute video". */
export function videoLengthWords(seconds: number) {
  return seconds < 60 ? `${Math.round(seconds)}-second` : `${Math.round(seconds / 60)}-minute`;
}
