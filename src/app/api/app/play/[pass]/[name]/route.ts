import { readPass } from "@/lib/app-play";
import { captionLines, firstTimestamp, webVtt } from "@/lib/captions";
import { isReadyVideo, isWholeRecording } from "@/lib/files";
import { getLook } from "@/lib/queries";
import { getBytes, getObject, presignGet } from "@/lib/storage";
import { HLS_MIME, SEGMENT_NAME, chunkKey, folderOf } from "@/lib/storage-keys";
import { countTraffic, saveTrafficSoon } from "@/lib/traffic";

// The iPhone app's player (lib/app-play.ts): a video's playlist and each 6-second piece; for a tutorial with
// captions, a main playlist naming both the video's and the captions', so the phone shows them as its own captions;
// or, while a video is still being made ready, the file itself. Every request checks the pass again, as the site's
// player is checked (api/media/[id] and its [segment]).

/** How long a link to one piece works for: the player fetches it at once, and asks here for the next. */
const PIECE_SECONDS = 300;
/** A whole file is read in ranges as it plays, so its link lasts as long as a long tutorial. */
const FILE_SECONDS = 3 * 3600;

const HEADERS = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } as const;
const notFound = () => new Response("Not found", { status: 404, headers: HEADERS });
const sendTo = (link: string) => new Response(null, { status: 302, headers: { ...HEADERS, Location: link } });
const playlist = (lines: string[]) => new Response(lines.join("\n") + "\n", { headers: { ...HEADERS, "Content-Type": HLS_MIME } });

/** The video's playlist as the worker wrote it, keeping only pieces named as the worker names them. */
async function videoPlaylist(path: string): Promise<string[] | null> {
  const text = (await getBytes(path))?.toString("utf8");
  if (!text) return null;
  return text.split("\n").flatMap((line) => {
    const l = line.trim();
    if (!l || l.startsWith("#")) return [l];
    return SEGMENT_NAME.test(l) ? [l] : [];
  });
}

/** Each piece's length (its #EXTINF) and size (in its name), in order. */
function pieces(lines: string[]) {
  const out: { seconds: number; bytes: number; name: string }[] = [];
  let seconds = 0;
  for (const l of lines) {
    const inf = /^#EXTINF:([\d.]+)/.exec(l);
    if (inf) seconds = Number(inf[1]);
    const named = SEGMENT_NAME.exec(l);
    if (named) out.push({ seconds, bytes: Number(named[2]), name: l });
  }
  return out;
}

export async function GET(_req: Request, ctx: RouteContext<"/api/app/play/[pass]/[name]">) {
  const { pass, name } = await ctx.params;
  const ok = await readPass(pass);
  if (!ok) return notFound();
  const { file, user, lookId } = ok;
  const kind = file.kind === "recording" ? "recording" : "video";
  saveTrafficSoon();

  if (isReadyVideo(file)) {
    if (name === "index.m3u8") {
      const lines = await videoPlaylist(file.path);
      if (!lines) return notFound();
      countTraffic(kind, 0, true);
      // The pieces stay named as the worker named them, so the player asks for them beside this playlist, here.
      return playlist(lines);
    }

    if (name === "main.m3u8" || name === "captions.m3u8" || name === "captions.vtt") {
      const lines = lookId ? await captionLines(await getLook(lookId), user) : null;
      const video = lines?.length ? await videoPlaylist(file.path) : null;
      if (!lines?.length || !video) return notFound();
      const parts = pieces(video);
      if (!parts.length) return notFound();
      if (name === "main.m3u8") {
        // The most a piece needs a second, which the playlist format asks for; a piece's size is in its name.
        const peak = Math.ceil(Math.max(...parts.map((p) => (p.bytes * 8) / Math.max(p.seconds, 0.5))));
        return playlist([
          "#EXTM3U",
          "#EXT-X-VERSION:3",
          "#EXT-X-INDEPENDENT-SEGMENTS",
          '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="captions",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,FORCED=NO,URI="captions.m3u8"',
          `#EXT-X-STREAM-INF:BANDWIDTH=${peak},SUBTITLES="captions"`,
          "index.m3u8",
        ]);
      }
      if (name === "captions.m3u8") {
        const total = parts.reduce((n, p) => n + p.seconds, 0);
        return playlist([
          "#EXTM3U",
          "#EXT-X-VERSION:3",
          `#EXT-X-TARGETDURATION:${Math.ceil(total)}`,
          "#EXT-X-MEDIA-SEQUENCE:0",
          "#EXT-X-PLAYLIST-TYPE:VOD",
          `#EXTINF:${total.toFixed(3)},`,
          "captions.vtt",
          "#EXT-X-ENDLIST",
        ]);
      }
      // The captions' 0:00 is the first piece's first timestamp: ffmpeg's pieces start at about 1.4 seconds.
      const head = await getObject(folderOf(file.path) + parts[0].name, "bytes=0-65535");
      const start = head?.ok ? firstTimestamp(new Uint8Array(await head.arrayBuffer())) : null;
      if (start === null) return notFound();
      return new Response(webVtt(lines, start), { headers: { ...HEADERS, "Content-Type": "text/vtt; charset=utf-8" } });
    }

    const named = SEGMENT_NAME.exec(name);
    if (!named) return notFound();
    countTraffic(kind, Number(named[2]));
    return sendTo(await presignGet(folderOf(file.path) + name, PIECE_SECONDS, { type: "video/mp2t" }));
  }

  // A session's recording kept whole, as one MP4 in its folder (files.isWholeRecording): Cloudflare's, or the worker's
  // join of a session's parts. The player reads it in ranges as it plays, as it does an uploaded tutorial.
  if (name === "video" && (await isWholeRecording(file))) {
    countTraffic(kind, 0, true);
    return sendTo(await presignGet(chunkKey(file.path, 0, "mp4"), FILE_SECONDS, { type: "video/mp4" }));
  }

  // Not ready yet: an uploaded tutorial video as it came. (A live session's recording still in the pieces the artist's
  // browser sent can't be played in the app until the video worker has made it ready.)
  if (name !== "video" || file.kind !== "video") return notFound();
  countTraffic(kind, 0, true);
  return sendTo(await presignGet(file.path, FILE_SECONDS, { type: file.mime }));
}
