import "server-only";
import { all, one, nowIso } from "./db";
import { getSetting, setSetting } from "./settings";
import { flushTraffic, type TrafficKind } from "./traffic";
import { storageTotals } from "./storage-sweep";
import { workerSeenAt } from "./video-jobs";

// ---------------------------------------------------------------------------------------------
// How much the site keeps and sends (the user, 2026-12-11: "storage, bandwidth and monthly cost tracking"), for the
// admin page: everything kept in storage by kind, what was sent this month and last, and what that costs at the
// prices our team enters; and how the video worker is getting on.
// ---------------------------------------------------------------------------------------------

const GB = 1024 ** 3;

/** "31 GB", "4.2 GB", "820 MB". */
export function sizeText(bytes: number) {
  if (bytes >= GB) return `${(bytes / GB).toFixed(bytes >= 100 * GB ? 0 : 1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return bytes > 0 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : "None";
}

const STORED: Record<"bare_photo" | "look_photo" | "video" | "recording" | "try_photo", string> = {
  bare_photo: "Face photos",
  look_photo: "Look photos",
  try_photo: "Try photos",
  video: "Tutorial videos",
  recording: "Session recordings",
};
const SENT: Record<TrafficKind, string> = { photo: "Photos", video: "Tutorial videos", recording: "Session recordings" };

export type HostingPrices = { storage: number | null; traffic: number | null };

/** What hosting costs, as our team entered it: per GB kept for a month, and per GB sent. */
export async function hostingPrices(): Promise<HostingPrices> {
  const price = async (key: string) => {
    const v = await getSetting(key);
    const n = v === null ? NaN : Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return { storage: await price("price_storage_gb_month"), traffic: await price("price_traffic_gb") };
}

/** Saves the hosting prices from the admin form. An empty box clears that price; anything that isn't a price is ignored. */
export async function saveHostingPrices(storage: FormDataEntryValue | null, traffic: FormDataEntryValue | null) {
  const clean = (v: FormDataEntryValue | null) => {
    const s = String(v ?? "").trim().replace(/^\$/, "");
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 && n <= 1000 ? String(n) : undefined;
  };
  const s = clean(storage);
  const t = clean(traffic);
  if (s !== undefined) await setSetting("price_storage_gb_month", s);
  if (t !== undefined) await setSetting("price_traffic_gb", t);
}

/** Everything the admin page shows about storage, traffic and video processing. */
export async function storageReport() {
  await flushTraffic();

  // Files by kind, from the database. A tutorial video waiting to be made ready is its upload, as it came.
  const byKind = await all<{ kind: keyof typeof STORED; files: number; bytes: number }>("SELECT kind, COUNT(*) AS files, COALESCE(SUM(size), 0) AS bytes FROM files GROUP BY kind");
  const stored = (Object.keys(STORED) as (keyof typeof STORED)[]).map((k) => {
    const row = byKind.find((b) => b.kind === k);
    return { label: STORED[k], files: row?.files ?? 0, bytes: row?.bytes ?? 0 };
  });
  // Photos' smaller copies are counted by the clean-up's walk through storage (lib/storage-sweep.ts).
  const totals = await storageTotals();
  if (totals) stored.push({ label: "Smaller copies of photos", files: totals.variants.objects, bytes: totals.variants.bytes });
  const uploads = (await one<{ files: number; bytes: number }>("SELECT COUNT(*) AS files, COALESCE(SUM(received), 0) AS bytes FROM uploads"))!;
  stored.push({ label: "Uploads in progress", files: uploads.files, bytes: uploads.bytes });
  const storedBytes = stored.reduce((s, r) => s + r.bytes, 0);

  // This month and last, by kind. Days are UTC.
  const now = new Date();
  const thisMonth = now.toISOString().slice(0, 7);
  const lastMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const lastMonth = lastMonthStart.toISOString().slice(0, 7);
  const rows = await all<{ kind: TrafficKind; month: string; bytes: number }>(
    "SELECT kind, substr(day, 1, 7) AS month, SUM(bytes) AS bytes FROM traffic_daily WHERE day >= ? GROUP BY kind, month",
    lastMonthStart.toISOString().slice(0, 10),
  );
  const sent = (Object.keys(SENT) as TrafficKind[]).map((k) => ({
    label: SENT[k],
    thisMonth: rows.find((r) => r.kind === k && r.month === thisMonth)?.bytes ?? 0,
    lastMonth: rows.find((r) => r.kind === k && r.month === lastMonth)?.bytes ?? 0,
  }));
  const sentThisMonth = sent.reduce((s, r) => s + r.thisMonth, 0);
  const sentLastMonth = sent.reduce((s, r) => s + r.lastMonth, 0);
  // The whole month's traffic at this rate, once there's a day to go on.
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const daysSoFar = (now.getTime() - monthStart) / 86_400_000;
  const sentByMonthEnd = daysSoFar >= 1 ? (sentThisMonth * daysInMonth) / daysSoFar : null;

  const prices = await hostingPrices();
  const cost = {
    storage: prices.storage === null ? null : (storedBytes / GB) * prices.storage,
    traffic: prices.traffic === null || sentByMonthEnd === null ? null : (sentByMonthEnd / GB) * prices.traffic,
  };

  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const queue = (await one<{ waiting: number; failed: number; done: number }>(
    `SELECT COUNT(CASE WHEN status = 'queued' THEN 1 END) AS waiting,
            COUNT(CASE WHEN status = 'failed' AND finished_at > ?1 THEN 1 END) AS failed,
            COUNT(CASE WHEN status = 'done' AND finished_at > ?1 THEN 1 END) AS done
       FROM video_jobs`,
    weekAgo,
  ))!;
  const running = await one<{ title: string; progress: number | null }>(
    "SELECT l.title, j.progress FROM video_jobs j JOIN looks l ON l.id = j.look_id WHERE j.status = 'running' ORDER BY j.started_at LIMIT 1",
  );
  // Session recordings, made ready to watch (and about half the size) by the worker once their session is over.
  const recordings = (await one<{ waiting: number; preparing: number; shrunk: number; saved: number }>(
    `SELECT COUNT(CASE WHEN r.shrunk_at IS NULL AND r.shrink_attempts < 3 AND b.status <> 'confirmed' AND b.ends_at < ?1
                        AND (r.preparing_until IS NULL OR r.preparing_until < ?2) THEN 1 END) AS waiting,
            COUNT(CASE WHEN r.preparing_until >= ?2 THEN 1 END) AS preparing,
            COUNT(r.original_size) AS shrunk,
            COALESCE(SUM(CASE WHEN r.original_size IS NOT NULL THEN r.original_size - f.size END), 0) AS saved
       FROM recordings r JOIN bookings b ON b.id = r.booking_id JOIN files f ON f.id = r.file_id`,
    new Date(now.getTime() - 3 * 60_000).toISOString(), nowIso(),
  ))!;
  const seen = await workerSeenAt();

  return {
    stored,
    storedBytes,
    /** The last walk through storage: everything in it, what it removed, and anything whose key says nothing. */
    walk: totals,
    sent,
    sentThisMonth,
    sentLastMonth,
    sentByMonthEnd,
    prices,
    cost,
    videos: { ...queue, running: running ?? null },
    recordings,
    worker: { seenAt: seen, active: !!seen && Date.parse(seen) > now.getTime() - 5 * 60_000 },
  };
}
