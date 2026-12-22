import { getCurrentUser } from "@/lib/auth";
import { getLook, hasPurchased, lookTranscript } from "@/lib/queries";
import { tutorialFor } from "@/lib/snapshots";

/** Captions longer than this are split, so they fit two lines under the video. */
const CUE_MAX = 84;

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

// The look's transcript as WebVTT captions, for the video player's captions menu. Only for people who can watch the
// video: the artist, an admin, or a learner who unlocked the look, who gets the captions of the video they bought (it
// may have been replaced since: lib/snapshots.ts tutorialFor).
export async function GET(_req: Request, ctx: RouteContext<"/api/looks/[id]/captions">) {
  const { id } = await ctx.params;
  const viewer = await getCurrentUser();
  const look = await getLook(id);
  const staff = !!look && !!viewer && (look.expert_id === viewer.id || viewer.role === "admin");
  const bought = !!look && !!viewer && !staff && (await hasPurchased(viewer.id, look.id));
  const lines = !look ? null : staff ? lookTranscript(look) : bought ? (await tutorialFor(viewer!.id, look)).transcript : null;
  if (!lines) return new Response("Not found", { status: 404 });

  let n = 0;
  const body = ["WEBVTT", ""];
  for (const l of lines) {
    for (const c of cues(l.start, l.end, l.text)) {
      body.push(String(++n), `${stamp(c.from)} --> ${stamp(c.to)}`, escape(c.text), "");
    }
  }
  return new Response(body.join("\n"), {
    headers: { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
