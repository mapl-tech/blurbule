// Signed in on the site (cookie) or in the iPhone app (key): lib/app-auth.ts.
import { requestUser } from "@/lib/app-auth";
import { getFile, canAccessFile, isReadyVideo, type StoredFile } from "@/lib/files";
import { isPhotoWidth, pickFormat, photoVariant } from "@/lib/photo-variants";
import { getBytes, getObject, listAll, presignGet } from "@/lib/storage";
import { HLS_MIME, SEGMENT_NAME } from "@/lib/storage-keys";
import { countTraffic, counted, saveTrafficSoon, type TrafficKind } from "@/lib/traffic";

// Every photo and video goes through here so access rules are always applied. The files themselves are in storage
// (lib/storage.ts), which nobody can read without the site.
// - Photos are sent through here, resized on request.
// - A video ready to watch is a playlist of 6-second pieces: the playlist comes from here, and each piece through
//   ./[segment], which checks again and hands out a link to that piece that stops working after 5 minutes.
// - A recording that isn't in 6-second pieces is sent through here joined up, a part at a time, so it can be watched
//   and skipped through: one Cloudflare recorded (lib/call-recordings.ts), as it saved it, or one from before
//   2026-12-18 in the pieces the artist's browser sent, until the video worker made it ready.

/** The most one answer sends of a video or recording that isn't ready yet: the player asks for the rest as it goes. */
const MAX_PART = 8 * 1024 ** 2;

const BASE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  // Uploaded media is never allowed to run scripts, even if a file were crafted to try.
  "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
};

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(req: Request, ctx: RouteContext<"/api/media/[id]">) {
  const { id } = await ctx.params;
  const file = await getFile(id);
  if (!file) return notFound();
  // A published look's photos are for everyone, so nobody's session needs looking up for them.
  const open = file.kind === "look_photo" && (await canAccessFile(file, null));
  if (!open && !(await canAccessFile(file, await requestUser()))) return notFound();
  // What's sent is added up for the admin page's traffic figures (lib/traffic.ts): totals by kind, not by person.
  const kind: TrafficKind = file.kind === "recording" ? "recording" : file.kind === "video" ? "video" : "photo";
  saveTrafficSoon();
  if (kind === "photo") return photo(req, file);
  if (isReadyVideo(file)) return playlist(file, kind);
  return joinedUp(req, file, kind);
}

/**
 * A photo, at one of the set widths (?w=320) when asked, as AVIF or WebP where the browser takes it. Any other w is
 * ignored and the photo is sent as kept.
 */
async function photo(req: Request, file: StoredFile) {
  countTraffic("photo", 0, true);
  const width = Number(new URL(req.url).searchParams.get("w"));
  const format = isPhotoWidth(width) ? pickFormat(req.headers.get("accept")) : null;
  const headers: Record<string, string> = {
    ...BASE_HEADERS,
    "Content-Type": format ? `image/${format}` : file.mime,
    // Photos stay private to the browser (no shared cache keeps a face after it is deleted) and are checked again hourly.
    "Cache-Control": "private, max-age=3600",
    // A photo is never changed once kept (a new one gets a new id), so its id, width and format say which copy it is.
    ETag: `"${file.id}${format ? `-${width}-${format}` : ""}"`,
  };
  // The same resized URL is AVIF for one browser and JPEG for another, so the browser's cache must key on Accept.
  if (format) headers.Vary = "Accept";
  // After the hour, the browser asks whether its copy is still current; the answer, given only after the access check,
  // is a few hundred bytes instead of the whole photo.
  const asked = req.headers.get("if-none-match");
  if (asked && (asked.trim() === "*" || asked.split(",").some((t) => t.trim().replace(/^W\//, "") === headers.ETag))) {
    return new Response(null, { status: 304, headers });
  }
  if (format) {
    const bytes = await photoVariant(file, width, format);
    if (!bytes) return notFound();
    countTraffic("photo", bytes.length);
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Length": String(bytes.length) } });
  }
  const kept = await getObject(file.path);
  if (!kept?.body) return notFound();
  const length = kept.headers.get("content-length");
  return new Response(counted(kept.body, "photo"), { headers: { ...headers, ...(length ? { "Content-Length": length } : {}) } });
}

/**
 * A ready video's playlist, with each piece pointing back here (./[segment]), so every piece is checked as it's asked
 * for: access belongs to the account, not the link.
 */
async function playlist(file: StoredFile, kind: TrafficKind) {
  const text = (await getBytes(file.path))?.toString("utf8");
  if (!text) return notFound();
  countTraffic(kind, 0, true);
  const lines = text.split("\n").flatMap((line) => {
    const l = line.trim();
    if (!l || l.startsWith("#")) return [l];
    // Only pieces named as the worker names them; anything else is left out.
    return SEGMENT_NAME.test(l) ? [`/api/media/${file.id}/${l}`] : [];
  });
  return new Response(lines.join("\n") + "\n", {
    headers: { ...BASE_HEADERS, "Content-Type": HLS_MIME, "Cache-Control": "private, no-store" },
  });
}

type Span = { key: string; start: number; size: number };

/** A stream of what a generator yields, read as it's wanted; stopping it stops the generator (and runs `onCancel`). */
function streamOf(source: AsyncGenerator<Uint8Array>, onCancel?: () => void): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await source.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      onCancel?.();
      await source.return(undefined);
    },
  });
}

/**
 * A video that isn't ready to watch yet, sent as one file a part at a time: a recording, from the pieces the artist's
 * browser sent (joined in order; one that never arrived is skipped), or an upload kept as it came. A player asks for a
 * range (Range: bytes=…); each answer is at most 8 MB, and the player asks for the rest as it plays. Without a range
 * (a download), a link straight to an upload, as recordings in pieces can't be downloaded whole until they're ready.
 */
async function joinedUp(req: Request, file: StoredFile, kind: TrafficKind) {
  let spans: Span[];
  if (file.kind === "recording") {
    let at = 0;
    spans = (await listAll(`${file.path}/`))
      .filter((o) => /\/\d{12}\.(webm|mp4)$/.test(o.key))
      .map((o) => {
        const span = { key: o.key, start: at, size: o.size };
        at += o.size;
        return span;
      });
  } else {
    spans = [{ key: file.path, start: 0, size: file.size }];
  }
  const total = spans.reduce((s, p) => s + p.size, 0);
  if (!total) return notFound();
  const range = req.headers.get("range");
  if (!range) {
    if (file.kind === "recording") return new Response("Range required", { status: 416, headers: { "Content-Range": `bytes */${total}` } });
    countTraffic(kind, 0, true);
    return Response.redirect(await presignGet(file.path, 300, { type: file.mime }), 302);
  }
  const m = range.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
  let start = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2]));
  let end = m[1] && m[2] ? Number(m[2]) : total - 1;
  end = Math.min(end, total - 1, start + MAX_PART - 1);
  start = Math.max(0, start);
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
  if (start === 0) countTraffic(kind, 0, true);

  const wanted = spans.filter((s) => s.start <= end && s.start + s.size > start);
  const piece = (s: Span) =>
    getObject(s.key, `bytes=${Math.max(start, s.start) - s.start}-${Math.min(end, s.start + s.size - 1) - s.start}`);
  // The first piece is asked for before answering: a file gone from storage then gets a plain "not found", which the
  // player stops at, rather than an answer that breaks off part way and that the player asks for again and again.
  const first = await piece(wanted[0]);
  if (!first?.body) return notFound();
  let firstTaken = false;
  async function* bytes() {
    for (const [i, s] of wanted.entries()) {
      const part = i === 0 ? first : await piece(s);
      firstTaken = true;
      if (!part?.body) throw new Error(`A piece of file ${file.id} is missing from storage.`);
      for await (const chunk of part.body as unknown as AsyncIterable<Uint8Array>) yield chunk;
    }
  }
  // Stopped before the first piece was read (the player moved on): its connection is let go.
  const letGo = () => {
    if (!firstTaken) void first?.body?.cancel().catch(() => {});
  };
  return new Response(counted(streamOf(bytes(), letGo), kind), {
    status: 206,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": file.mime,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "Content-Range": `bytes ${start}-${end}/${total}`,
      "Content-Length": String(end - start + 1),
    },
  });
}
