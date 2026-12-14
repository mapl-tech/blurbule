import "server-only";
import { createHash } from "node:crypto";
import { AwsClient } from "aws4fetch";

// ---------------------------------------------------------------------------------------------
// Where people's photos and videos are kept: a private bucket in Cloudflare R2 (any storage that speaks Amazon S3's
// protocol works the same, MinIO on a laptop for instance). Nothing in it is public. The site checks who's asking
// before it hands over a photo, or a link to one piece of a video that stops working after a few minutes (lib/files.ts,
// /api/media). Videos are sent straight from the artist's browser to the bucket, in pieces (lib/uploads.ts).
//
// Settings: STORAGE_ENDPOINT (for R2, https://<account id>.r2.cloudflarestorage.com), STORAGE_BUCKET,
// STORAGE_ACCESS_KEY_ID and STORAGE_SECRET_ACCESS_KEY, and STORAGE_REGION ("auto", R2's, unless set).
// ---------------------------------------------------------------------------------------------

// Written without TypeScript-only syntax: the video worker runs this file in plain Node (worker/video-worker.ts).
export class StorageError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Settings = { endpoint: string; bucket: string; client: AwsClient };
let settings: Settings | null | undefined;

function config(): Settings {
  if (settings) return settings;
  const endpoint = process.env.STORAGE_ENDPOINT?.trim().replace(/\/+$/, "");
  const bucket = process.env.STORAGE_BUCKET?.trim();
  const accessKeyId = process.env.STORAGE_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.STORAGE_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new StorageError("Storage isn't set up: STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID and STORAGE_SECRET_ACCESS_KEY.", 500, "not-set-up");
  }
  // Only signs: requests are sent by call(), which tries again when storage is busy or out of reach for a moment.
  const client = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: process.env.STORAGE_REGION?.trim() || "auto" });
  settings = { endpoint, bucket, client };
  return settings;
}

/** Whether storage is set up. */
export function storageReady() {
  try {
    config();
    return true;
  } catch {
    return false;
  }
}

/** The address storage answers browsers on, for the site's own pages to allow (null when it isn't set up). */
export function storageOrigin(): string | null {
  try {
    return new URL(config().endpoint).origin;
  } catch {
    return null;
  }
}

/** A key's address. Keys are made of ids, letters, digits, dots, dashes and slashes, each part encoded all the same. */
function urlOf(key: string, query: Record<string, string> = {}) {
  const { endpoint, bucket } = config();
  const url = new URL(`${endpoint}/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return url;
}

/** Tries after the first when storage is busy (5xx, 429) or out of reach for a moment. */
const RETRIES = 2;
/** A download that receives nothing for this long has stalled, and is stopped. */
const IDLE_MS = 60_000;

const pause = (attempt: number) => new Promise((resolve) => setTimeout(resolve, 200 * 2 ** attempt * (0.5 + Math.random())));

/**
 * One request to storage, signed. `timeoutMs` is how long storage has to start answering; what it sends after that can
 * take as long as it needs (a large download, or a reader taking its time), unless it stalls for a minute. Answers
 * that aren't 2xx are thrown as a StorageError (404 too, unless `missingOk`).
 *
 * The signed request is sent as its parts with the body as it was given, so it goes with its length: given a Request
 * object, Next's own fetch (inside a page or route) sends the body again as a stream of unknown length, which storage
 * refuses for some requests (completing an upload) and R2 for others. `next.internal` keeps Next out of it altogether.
 */
async function call(url: URL, init: RequestInit & { timeoutMs?: number; missingOk?: boolean } = {}): Promise<Response | null> {
  const { timeoutMs = 30_000, missingOk, ...rest } = init;
  for (let attempt = 0; ; attempt++) {
    const signed = await config().client.sign(url.toString(), rest);
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(new StorageError(`Storage didn't answer ${rest.method ?? "GET"} ${url.pathname} within ${timeoutMs / 1000}s`, 504, "timeout")), timeoutMs);
    let res: Response;
    try {
      res = await fetch(signed.url, { method: signed.method, headers: signed.headers, body: rest.body, signal: stop.signal, next: { internal: true } } as RequestInit);
    } catch (err) {
      clearTimeout(timer);
      if (attempt < RETRIES) {
        await pause(attempt);
        continue;
      }
      if (err instanceof StorageError) throw err;
      throw new StorageError(`Storage couldn't be reached for ${rest.method ?? "GET"} ${url.pathname}: ${(err as Error).message}`, 503, "unreachable");
    }
    clearTimeout(timer);
    if ((res.status >= 500 || res.status === 429) && attempt < RETRIES) {
      await res.body?.cancel().catch(() => {});
      await pause(attempt);
      continue;
    }
    if (res.ok) return watchIdle(res, stop);
    if (res.status === 404 && missingOk) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const text = await res.text().catch(() => "");
    const code = text.match(/<Code>([^<]+)<\/Code>/)?.[1] ?? null;
    throw new StorageError(`Storage answered ${res.status}${code ? ` (${code})` : ""} to ${rest.method ?? "GET"} ${url.pathname}`, res.status, code);
  }
}

/** The answer, stopped if its body stalls: nothing arriving for IDLE_MS. */
function watchIdle(res: Response, stop: AbortController): Response {
  if (!res.body) return res;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stop.abort(new StorageError("A download from storage stalled.", 504, "stalled")), IDLE_MS);
    // Never what keeps a process running, if a reader stops early.
    (timer as { unref?: () => void }).unref?.();
  };
  arm();
  const body = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        arm();
        controller.enqueue(chunk);
      },
      flush() {
        clearTimeout(timer);
      },
    }),
  );
  // Whoever reads it may stop early (cancel): the timer goes with it.
  stop.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** XML's escapes undone: named ones, and numbered ones (MinIO writes a quote as &#34;). */
const xmlText = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? xmlText(m[1]) : null;
};
const blocks = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g"))].map((m) => m[1]);

/** Keeps `body` at `key`, replacing anything there. */
export async function putObject(key: string, body: Uint8Array, contentType: string, opts: { cacheControl?: string } = {}) {
  await call(urlOf(key), {
    method: "PUT",
    body: body as unknown as BodyInit,
    headers: { "Content-Type": contentType, "Content-Length": String(body.byteLength), ...(opts.cacheControl ? { "Cache-Control": opts.cacheControl } : {}) },
    timeoutMs: 120_000,
  });
}

/** What's at `key`, as a response to stream from (with `range`, part of it), or null when there's nothing there. */
export async function getObject(key: string, range?: string): Promise<Response | null> {
  return await call(urlOf(key), { headers: range ? { Range: range } : {}, missingOk: true, timeoutMs: 60_000 });
}

/** What's at `key`, read whole into memory (photos, playlists: small things), or null when there's nothing there. */
export async function getBytes(key: string): Promise<Buffer | null> {
  const res = await getObject(key);
  return res ? Buffer.from(await res.arrayBuffer()) : null;
}

/** How big what's at `key` is, and when it was kept; null when there's nothing there. */
export async function headObject(key: string): Promise<{ size: number; modified: string | null; etag: string | null } | null> {
  const res = await call(urlOf(key), { method: "HEAD", missingOk: true });
  if (!res) return null;
  const modified = res.headers.get("last-modified");
  return {
    size: Number(res.headers.get("content-length") ?? 0),
    modified: modified ? new Date(modified).toISOString() : null,
    etag: res.headers.get("etag"),
  };
}

/** Deletes what's at `key`. Nothing there is fine. */
export async function deleteObject(key: string) {
  await call(urlOf(key), { method: "DELETE", missingOk: true });
}

export type Listed = { key: string; size: number; modified: string };

/** One page of what's kept under `prefix`, up to 1000 keys, in key order. `next` carries on from where it stopped. */
export async function listObjects(prefix: string, next?: string): Promise<{ items: Listed[]; next: string | null }> {
  const { endpoint, bucket } = config();
  const url = new URL(`${endpoint}/${bucket}`);
  url.searchParams.set("list-type", "2");
  url.searchParams.set("prefix", prefix);
  url.searchParams.set("max-keys", "1000");
  if (next) url.searchParams.set("continuation-token", next);
  const xml = await (await call(url))!.text();
  const items = blocks(xml, "Contents").map((c) => ({
    key: tag(c, "Key") ?? "",
    size: Number(tag(c, "Size") ?? 0),
    modified: tag(c, "LastModified") ?? "",
  }));
  return { items: items.filter((i) => i.key), next: tag(xml, "IsTruncated") === "true" ? tag(xml, "NextContinuationToken") : null };
}

/** Everything kept under `prefix` (in pages of 1000). */
export async function listAll(prefix: string): Promise<Listed[]> {
  const out: Listed[] = [];
  let next: string | null = null;
  do {
    const page: { items: Listed[]; next: string | null } = await listObjects(prefix, next ?? undefined);
    out.push(...page.items);
    next = page.next;
  } while (next);
  return out;
}

/** Deletes these keys, 1000 at a time. */
export async function deleteObjects(keys: string[]) {
  const { endpoint, bucket } = config();
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    if (batch.length === 1) {
      await deleteObject(batch[0]);
      continue;
    }
    const body = `<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>${batch.map((k) => `<Object><Key>${xmlEscape(k)}</Key></Object>`).join("")}</Delete>`;
    const url = new URL(`${endpoint}/${bucket}`);
    url.searchParams.set("delete", "");
    const res = await call(url, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/xml", "Content-MD5": createHash("md5").update(body).digest("base64") },
    });
    const xml = await res!.text();
    const failed = blocks(xml, "Error").map((e) => tag(e, "Key")).filter(Boolean);
    if (failed.length) throw new StorageError(`Storage didn't delete ${failed.length} of ${batch.length} keys.`, 500, "partial-delete");
  }
}

/**
 * Deletes everything kept under `prefix`: one file's folder, or the start of its id. Refused for anything short enough
 * to take in more than that by mistake.
 */
export async function deletePrefix(prefix: string) {
  if (prefix.length < 8) throw new StorageError(`Refused to delete everything under "${prefix}".`, 400, "prefix-too-short");
  await deleteObjects((await listAll(prefix)).map((i) => i.key));
}

/**
 * A link to `key` that works for `seconds`, then stops: for a browser to fetch one piece of a video straight from
 * storage, once the site has checked it's theirs to watch. `type` is the content type storage answers with.
 */
export async function presignGet(key: string, seconds: number, opts: { type?: string } = {}): Promise<string> {
  const url = urlOf(key, { "X-Amz-Expires": String(Math.round(seconds)), ...(opts.type ? { "response-content-type": opts.type } : {}) });
  return (await config().client.sign(url.toString(), { method: "GET", aws: { signQuery: true } })).url;
}

// ---------- Uploads in pieces (multipart): straight from the browser ----------

/** Starts an upload in pieces to `key`. Returns storage's id for it. */
export async function startMultipart(key: string, contentType: string): Promise<string> {
  const res = await call(urlOf(key, { uploads: "" }), { method: "POST", headers: { "Content-Type": contentType } });
  const id = tag(await res!.text(), "UploadId");
  if (!id) throw new StorageError("Storage didn't start the upload.", 500, "no-upload-id");
  return id;
}

/** A link the browser sends piece `part` (1 to 10,000) of an upload to, working for `seconds`. */
export async function presignPart(key: string, uploadId: string, part: number, seconds: number): Promise<string> {
  const url = urlOf(key, { partNumber: String(part), uploadId, "X-Amz-Expires": String(Math.round(seconds)) });
  return (await config().client.sign(url.toString(), { method: "PUT", aws: { signQuery: true } })).url;
}

export type Part = { part: number; size: number; etag: string };

/** The pieces storage has of an upload, in order; null when storage no longer has the upload (finished or abandoned). */
export async function listParts(key: string, uploadId: string): Promise<Part[] | null> {
  const parts: Part[] = [];
  let marker: string | null = null;
  for (;;) {
    let res: Response | null;
    try {
      res = await call(urlOf(key, { uploadId, "max-parts": "1000", ...(marker ? { "part-number-marker": marker } : {}) }), { missingOk: true });
    } catch (err) {
      if (err instanceof StorageError && err.code === "NoSuchUpload") return null;
      throw err;
    }
    if (!res) return null;
    const xml = await res.text();
    for (const p of blocks(xml, "Part")) {
      parts.push({ part: Number(tag(p, "PartNumber")), size: Number(tag(p, "Size")), etag: tag(p, "ETag") ?? "" });
    }
    if (tag(xml, "IsTruncated") !== "true") break;
    marker = tag(xml, "NextPartNumberMarker");
    if (!marker) break;
  }
  return parts.sort((a, b) => a.part - b.part);
}

/** Joins an upload's pieces into the finished object at `key`. */
export async function completeMultipart(key: string, uploadId: string, parts: Part[]) {
  const body = `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUpload>${parts
    .map((p) => `<Part><PartNumber>${p.part}</PartNumber><ETag>${xmlEscape(p.etag)}</ETag></Part>`)
    .join("")}</CompleteMultipartUpload>`;
  let res: Response | null;
  try {
    res = await call(urlOf(key, { uploadId }), { method: "POST", body, headers: { "Content-Type": "application/xml" }, timeoutMs: 120_000 });
  } catch (err) {
    // Tried again after an answer that was lost, storage may already have joined it: then it's done.
    if (err instanceof StorageError && err.code === "NoSuchUpload") {
      const joined = await headObject(key);
      if (joined && joined.size === parts.reduce((sum, p) => sum + p.size, 0)) return;
    }
    throw err;
  }
  // Storage can answer 200 and still report a failure in the body.
  const xml = await res!.text();
  if (/<Error>/.test(xml)) throw new StorageError(`Storage couldn't join the upload: ${tag(xml, "Code") ?? "unknown"}`, 500, tag(xml, "Code"));
}

/** Throws an upload's pieces away. Already gone is fine. */
export async function abortMultipart(key: string, uploadId: string) {
  try {
    await call(urlOf(key, { uploadId }), { method: "DELETE", missingOk: true });
  } catch (err) {
    if (!(err instanceof StorageError && err.code === "NoSuchUpload")) throw err;
  }
}

/** Uploads in pieces that were started and neither finished nor thrown away, with when each started. */
export async function listMultipartUploads(): Promise<{ key: string; uploadId: string; started: string }[]> {
  const { endpoint, bucket } = config();
  const out: { key: string; uploadId: string; started: string }[] = [];
  let keyMarker: string | null = null;
  let idMarker: string | null = null;
  for (;;) {
    const url = new URL(`${endpoint}/${bucket}`);
    url.searchParams.set("uploads", "");
    url.searchParams.set("max-uploads", "1000");
    if (keyMarker) url.searchParams.set("key-marker", keyMarker);
    if (idMarker) url.searchParams.set("upload-id-marker", idMarker);
    const xml = await (await call(url))!.text();
    for (const u of blocks(xml, "Upload")) {
      out.push({ key: tag(u, "Key") ?? "", uploadId: tag(u, "UploadId") ?? "", started: tag(u, "Initiated") ?? "" });
    }
    if (tag(xml, "IsTruncated") !== "true") break;
    keyMarker = tag(xml, "NextKeyMarker");
    idMarker = tag(xml, "NextUploadIdMarker");
    if (!keyMarker) break;
  }
  return out.filter((u) => u.key && u.uploadId);
}
