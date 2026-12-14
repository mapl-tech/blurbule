import "server-only";
import { run, tx } from "./db";

// ---------------------------------------------------------------------------------------------
// What our server sends of people's photos and videos (the user, 2026-12-11: "storage, bandwidth and monthly cost
// tracking"), counted as it goes out through /api/media and added up by day and kind: totals only, never who watched
// what. Counts are kept in memory and written every 30 seconds, so a busy page doesn't mean a write per photo.
// ---------------------------------------------------------------------------------------------

export type TrafficKind = "photo" | "video" | "recording";

declare global {
  var __mmuTraffic: Map<string, { bytes: number; requests: number }> | undefined;
  var __mmuTrafficTimer: ReturnType<typeof setTimeout> | undefined;
}
const pending = (globalThis.__mmuTraffic ??= new Map());

/** Adds bytes sent, and a request when `request` is set. */
export function countTraffic(kind: TrafficKind, bytes: number, request = false) {
  const key = `${new Date().toISOString().slice(0, 10)}|${kind}`;
  const entry = pending.get(key) ?? { bytes: 0, requests: 0 };
  entry.bytes += bytes;
  if (request) entry.requests += 1;
  pending.set(key, entry);
  if (!globalThis.__mmuTrafficTimer) {
    globalThis.__mmuTrafficTimer = setTimeout(flushTraffic, 30_000);
    globalThis.__mmuTrafficTimer.unref?.();
  }
}

/** Writes what's been counted since last time. */
export async function flushTraffic() {
  globalThis.__mmuTrafficTimer = undefined;
  if (!pending.size) return;
  const rows = [...pending.entries()];
  pending.clear();
  try {
    await tx(async () => {
      for (const [key, e] of rows) {
        const [day, kind] = key.split("|");
        await run(
          `INSERT INTO traffic_daily (day, kind, bytes, requests) VALUES (?, ?, ?, ?)
           ON CONFLICT(day, kind) DO UPDATE SET bytes = traffic_daily.bytes + excluded.bytes, requests = traffic_daily.requests + excluded.requests`,
          day, kind, e.bytes, e.requests,
        );
      }
    });
  } catch (err) {
    console.error("[traffic] Couldn't save the counts.", err);
  }
}

/** A response body that counts what's actually sent: a video someone stops watching isn't counted in full. */
export function counted(body: ReadableStream<Uint8Array>, kind: TrafficKind): ReadableStream<Uint8Array> {
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        countTraffic(kind, chunk.byteLength);
        controller.enqueue(chunk);
      },
    }),
  );
}
