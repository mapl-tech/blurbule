import "server-only";
import { after } from "next/server";
import { run } from "./db";

// ---------------------------------------------------------------------------------------------
// What people's photos and videos cost to send (the user, 2026-12-11: "storage, bandwidth and monthly cost tracking"),
// added up by day and kind: totals only, never who watched what. Photos are counted as our server sends them through
// /api/media. Video pieces go straight from storage to the viewer's browser, once /api/media has checked they may
// watch; each piece's size is in its name, so it's counted when its link is handed out. Counts are kept in memory and
// saved after the response has gone, at most every 15 seconds per server, so a page of photos is one write.
// ---------------------------------------------------------------------------------------------

export type TrafficKind = "photo" | "video" | "recording";

declare global {
  var __mmuTraffic: Map<string, { bytes: number; requests: number }> | undefined;
  var __mmuTrafficSave: { scheduled: boolean; at: number } | undefined;
}
const pending = (globalThis.__mmuTraffic ??= new Map());
const save = (globalThis.__mmuTrafficSave ??= { scheduled: false, at: 0 });

/** Adds bytes sent, and a request when `request` is set. */
export function countTraffic(kind: TrafficKind, bytes: number, request = false) {
  const key = `${new Date().toISOString().slice(0, 10)}|${kind}`;
  const entry = pending.get(key) ?? { bytes: 0, requests: 0 };
  entry.bytes += bytes;
  if (request) entry.requests += 1;
  pending.set(key, entry);
}

/**
 * Saves the counts once this response has gone (Next's after()), unless that's already arranged or was done in the
 * last 15 seconds; the next request after that saves what's waited. Called from the media routes.
 */
export function saveTrafficSoon() {
  if (save.scheduled || Date.now() - save.at < 15_000) return;
  save.scheduled = true;
  after(async () => {
    try {
      await flushTraffic();
    } finally {
      save.scheduled = false;
      save.at = Date.now();
    }
  });
}

/** Writes what's been counted since last time, in one statement. */
export async function flushTraffic() {
  if (!pending.size) return;
  const rows = [...pending.entries()];
  pending.clear();
  try {
    await run(
      `INSERT INTO traffic_daily (day, kind, bytes, requests) VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")}
       ON CONFLICT(day, kind) DO UPDATE SET bytes = traffic_daily.bytes + excluded.bytes, requests = traffic_daily.requests + excluded.requests`,
      ...rows.flatMap(([key, e]) => [...key.split("|"), e.bytes, e.requests]),
    );
  } catch (err) {
    // Put back, to be saved with the next counts.
    for (const [key, e] of rows) {
      const now = pending.get(key) ?? { bytes: 0, requests: 0 };
      pending.set(key, { bytes: now.bytes + e.bytes, requests: now.requests + e.requests });
    }
    console.error("[traffic] Couldn't save the counts.", err);
  }
}

/** A response body that counts what's actually sent: a photo someone stops loading isn't counted in full. */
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
