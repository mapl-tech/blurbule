import "server-only";
import type { User } from "./auth";
import { hasPurchased, lookTranscript, type Look, type TranscriptLine } from "./queries";
import { tutorialFor } from "./snapshots";

// A tutorial's captions, made from its transcript: for the site's player (api/looks/[id]/captions) and the iPhone
// app's, where they're part of the video's playlist (api/app/play) so the phone shows them as its own captions, styled
// as the person set captions up in their phone's settings.

/** Captions longer than this are split, so they fit two lines under the video. */
const CUE_MAX = 84;

/**
 * The transcript lines someone sees as captions: the artist and our team see the look's, a learner who unlocked it
 * those of the video they bought (it may have been replaced since: lib/snapshots.ts tutorialFor); anyone else none.
 */
export async function captionLines(look: Look | null | undefined, viewer: User | null): Promise<TranscriptLine[] | null> {
  if (!look || !viewer) return null;
  if (look.expert_id === viewer.id || viewer.role === "admin") return lookTranscript(look);
  if (!(await hasPurchased(viewer.id, look.id))) return null;
  return (await tutorialFor(viewer.id, look)).transcript;
}

const stamp = (s: number) => {
  const ms = Math.round(s * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const sec = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(sec)}.${pad(ms % 1000, 3)}`;
};

/** Text is safe in a cue once its markup characters are escaped and nothing can read as a cue timing arrow. */
const escape = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/-->/g, "→");

/** One transcript line as one or more cues, the time shared out by length, split at word boundaries. */
function cues(start: number, end: number, text: string) {
  const parts: string[] = [];
  let current = "";
  for (const word of text.split(" ")) {
    if (current && current.length + 1 + word.length > CUE_MAX) {
      parts.push(current);
      current = word;
    } else current = current ? `${current} ${word}` : word;
  }
  if (current) parts.push(current);
  const total = parts.reduce((n, p) => n + p.length, 0);
  let t = start;
  return parts.map((p) => {
    const from = t;
    t += ((end - start) * p.length) / total;
    return { from, to: t, text: p };
  });
}

/**
 * The lines as a WebVTT file. `mpegTs`: for captions inside a playlist of video pieces, the pieces' first timestamp
 * (firstTimestamp), which is where the captions' 0:00 is; ffmpeg's pieces don't start at 0.
 */
export function webVtt(lines: TranscriptLine[], mpegTs?: number): string {
  let n = 0;
  const body = mpegTs === undefined ? ["WEBVTT", ""] : ["WEBVTT", `X-TIMESTAMP-MAP=MPEGTS:${mpegTs},LOCAL:00:00:00.000`, ""];
  for (const l of lines) {
    for (const c of cues(l.start, l.end, l.text)) body.push(String(++n), `${stamp(c.from)} --> ${stamp(c.to)}`, escape(c.text), "");
  }
  return body.join("\n");
}

/**
 * The earliest presentation timestamp (90 kHz) in the start of an MPEG-TS piece: the first packets of each stream
 * that carry one. Null when none is found.
 */
export function firstTimestamp(ts: Uint8Array): number | null {
  let best: number | null = null;
  for (let at = 0; at + 188 <= ts.length; at += 188) {
    if (ts[at] !== 0x47) return best;
    const startsPes = (ts[at + 1] & 0x40) !== 0;
    const adaptation = (ts[at + 3] >> 4) & 0x3;
    if (!startsPes || !(adaptation & 0x1)) continue;
    let p = at + 4;
    if (adaptation & 0x2) p += 1 + ts[p];
    // A PES header: 00 00 01, its stream, its length, two flag bytes (PTS when the top bit of the second is set),
    // the header's length, then the PTS in 5 bytes.
    if (p + 14 > at + 188 || ts[p] !== 0 || ts[p + 1] !== 0 || ts[p + 2] !== 1) continue;
    if (!(ts[p + 7] & 0x80)) continue;
    const b = ts.subarray(p + 9, p + 14);
    const pts = (b[0] & 0x0e) * 0x20000000 + b[1] * 0x400000 + (b[2] >> 1) * 0x8000 + b[3] * 0x80 + (b[4] >> 1);
    if (best === null || pts < best) best = pts;
  }
  return best;
}
