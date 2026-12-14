import "server-only";
import { existsSync, readdirSync, statSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { all, one } from "./db";
import { STORAGE_DIR, VARIANTS_DIR } from "./files";
import { UPLOADS_DIR } from "./uploads";
import { WORK_DIR } from "./video-jobs";
import { ffmpegAvailable } from "./video-encode";
import { getSetting, setSetting } from "./settings";
import { flushTraffic, type TrafficKind } from "./traffic";
import { mailTeamAlert } from "./mails";

// ---------------------------------------------------------------------------------------------
// How much the site keeps and sends (the user, 2026-12-11: "storage, bandwidth and monthly cost tracking"), for the
// admin page: the server's disk, everything stored by kind, what was sent this month and last, and what that costs
// at the hosting prices our team enters. Our team is emailed when the disk is nearly full.
// ---------------------------------------------------------------------------------------------

const GB = 1024 ** 3;

/** "31 GB", "4.2 GB", "820 MB". */
export function sizeText(bytes: number) {
  if (bytes >= GB) return `${(bytes / GB).toFixed(bytes >= 100 * GB ? 0 : 1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return bytes > 0 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : "None";
}

export type Disk = { total: number; free: number };

/** The disk that holds people's photos and videos. */
export function diskSpace(): Disk {
  const s = statfsSync(existsSync(STORAGE_DIR) ? STORAGE_DIR : process.cwd());
  return { total: Number(s.blocks) * Number(s.bsize), free: Number(s.bavail) * Number(s.bsize) };
}

/** Nearly full: under 10 GB or a tenth free. Our team is emailed. */
export const diskLow = (d: Disk) => d.free < 10 * GB || d.free < d.total * 0.1;
/** Filling up: under 20 GB or 15% free. The admin page says so. */
export const diskFilling = (d: Disk) => d.free < 20 * GB || d.free < d.total * 0.15;

const folderCache = new Map<string, { at: number; bytes: number; files: number }>();
/** Everything in a folder, added up. Kept for ten minutes when `cache` is set: there can be many small photo copies. */
function folderSize(dir: string, cache = false) {
  const hit = cache ? folderCache.get(dir) : undefined;
  if (hit && Date.now() - hit.at < 600_000) return hit;
  let bytes = 0;
  let files = 0;
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        try {
          bytes += statSync(p).size;
          files++;
        } catch {
          // Deleted while we looked.
        }
      }
    }
  };
  if (existsSync(dir)) walk(dir);
  const out = { at: Date.now(), bytes, files };
  if (cache) folderCache.set(dir, out);
  return out;
}

const STORED: Record<"bare_photo" | "look_photo" | "video" | "recording", string> = {
  bare_photo: "Face photos",
  look_photo: "Look photos",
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

/** Everything the admin page shows about storage and traffic. */
export async function storageReport() {
  await flushTraffic();
  const disk = diskSpace();

  const byKind = await all<{ kind: keyof typeof STORED; files: number; bytes: number }>("SELECT kind, COUNT(*) AS files, COALESCE(SUM(size), 0) AS bytes FROM files GROUP BY kind");
  const stored = (Object.keys(STORED) as (keyof typeof STORED)[]).map((k) => {
    const row = byKind.find((b) => b.kind === k);
    return { label: STORED[k], files: row?.files ?? 0, bytes: row?.bytes ?? 0 };
  });
  const copies = folderSize(VARIANTS_DIR, true);
  stored.push({ label: "Smaller copies of photos", files: copies.files, bytes: copies.bytes });
  const uploads = folderSize(UPLOADS_DIR);
  const work = folderSize(WORK_DIR);
  stored.push({ label: "Uploads in progress", files: uploads.files + work.files, bytes: uploads.bytes + work.bytes });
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
    "SELECT l.title, j.progress FROM video_jobs j JOIN looks l ON l.id = j.look_id WHERE j.status = 'running' LIMIT 1",
  );
  // Session recordings made smaller once our team has checked them (video-jobs.ts), and what that saved.
  const recordings = (await one<{ waiting: number; shrunk: number; saved: number }>(
    `SELECT COUNT(CASE WHEN r.shrunk_at IS NULL AND r.shrink_attempts < 3 AND b.recording_checked_at IS NOT NULL THEN 1 END) AS waiting,
            COUNT(r.original_size) AS shrunk,
            COALESCE(SUM(r.original_size - f.size), 0) AS saved
       FROM recordings r JOIN bookings b ON b.id = r.booking_id JOIN files f ON f.id = r.file_id`,
  ))!;

  return {
    disk,
    stored,
    storedBytes,
    sent,
    sentThisMonth,
    sentLastMonth,
    sentByMonthEnd,
    prices,
    cost,
    videos: { ...queue, running: running ?? null, ffmpeg: await ffmpegAvailable() },
    recordings: { ...recordings, running: globalThis.__mmuVideoCurrent?.kind === "recording" },
  };
}

/** Emails our team when the disk is nearly full (diskLow), at most once a day. Run by the clean-up (lib/cleanup.ts). */
export async function alertIfDiskLow() {
  const d = diskSpace();
  if (!diskLow(d)) return;
  const last = await getSetting("disk_alert_at");
  if (last && Date.now() - Date.parse(last) < 86_400_000) return;
  await setSetting("disk_alert_at", new Date().toISOString());
  await mailTeamAlert("Blurbule’s server is running out of space", [
    `Only ${sizeText(d.free)} of ${sizeText(d.total)} is free on the server that keeps people’s photos and videos.`,
    "When there isn’t room for a new video, the upload is turned away and the artist is asked to try again later. Add space soon, or move videos to other storage.",
  ]);
}
