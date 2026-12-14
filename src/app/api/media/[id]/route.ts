import { createReadStream, existsSync, statSync } from "node:fs";
import { Readable } from "node:stream";
import { getCurrentUser } from "@/lib/auth";
import { getFile, canAccessFile, absolutePath } from "@/lib/files";
import { isPhotoWidth, pickFormat, photoVariant } from "@/lib/photo-variants";
import { countTraffic, counted, type TrafficKind } from "@/lib/traffic";

// Every photo and video goes through here so access rules are always applied.
// Supports HTTP Range requests so videos can be scrubbed.
export async function GET(req: Request, ctx: RouteContext<"/api/media/[id]">) {
  const { id } = await ctx.params;
  const file = await getFile(id);
  const viewer = await getCurrentUser();
  if (!file || !await canAccessFile(file, viewer)) return new Response("Not found", { status: 404 });
  let abs = absolutePath(file);
  if (!existsSync(abs)) return new Response("Not found", { status: 404 });
  const moving = file.kind === "video" || file.kind === "recording";
  // What's sent is added up for the admin page's traffic figures (lib/traffic.ts): totals by kind, not by person.
  const kind: TrafficKind = file.kind === "recording" ? "recording" : file.kind === "video" ? "video" : "photo";
  countTraffic(kind, 0, true);

  // A photo asked for at one of the set widths (?w=320) comes back resized, as AVIF or WebP where the browser takes
  // it. Any other w is ignored and the original is served.
  let mime = file.mime;
  let tag = file.id;
  let negotiated = false;
  const width = Number(new URL(req.url).searchParams.get("w"));
  if (!moving && isPhotoWidth(width)) {
    const format = pickFormat(req.headers.get("accept"));
    abs = await photoVariant(file, width, format);
    mime = `image/${format}`;
    tag = `${file.id}-${width}-${format}`;
    negotiated = true;
  }
  const stat = statSync(abs);
  const size = stat.size; // recordings grow while a session runs, so read the live size

  const headers: Record<string, string> = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    // Photos stay private to the browser (no shared cache keeps a face after it is deleted) and are checked again hourly.
    "Cache-Control": moving ? "private, no-store" : "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    // Uploaded media is never allowed to run scripts, even if a file were crafted to try.
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
  };
  // The same resized URL is AVIF for one browser and JPEG for another, so the browser's cache must key on Accept.
  if (negotiated) headers.Vary = "Accept";

  // After the hour, the browser asks whether its copy is still current; the answer, given only after the access check
  // above, is a few hundred bytes instead of the whole photo. The tag changes if the file is ever rewritten in place.
  if (!moving) {
    const etag = `"${tag}-${size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
    headers.ETag = etag;
    const asked = req.headers.get("if-none-match");
    if (asked && (asked.trim() === "*" || asked.split(",").some((t) => t.trim().replace(/^W\//, "") === etag))) {
      return new Response(null, { status: 304, headers });
    }
  }

  const range = req.headers.get("range");
  const m = range?.match(/bytes=(\d*)-(\d*)/);
  if (m) {
    let start = m[1] ? parseInt(m[1], 10) : size - parseInt(m[2], 10);
    let end = m[1] && m[2] ? parseInt(m[2], 10) : size - 1;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    const stream = counted(Readable.toWeb(createReadStream(abs, { start, end })) as ReadableStream<Uint8Array>, kind);
    return new Response(stream, {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }
  const stream = counted(Readable.toWeb(createReadStream(abs)) as ReadableStream<Uint8Array>, kind);
  return new Response(stream, { headers: { ...headers, "Content-Length": String(size) } });
}
