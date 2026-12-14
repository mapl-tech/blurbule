import "server-only";
import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { setPriority } from "node:os";
import ffmpegStatic from "ffmpeg-static";
import { LENGTH_GRACE_SECONDS, VIDEO_LIMITS } from "./video-limits";

// ---------------------------------------------------------------------------------------------
// Tutorial videos (the user, 2026-12-11): artists can upload up to 4 GB and 45 minutes, and our own server compresses
// each upload with ffmpeg into an MP4 of 500 MB or less that streams well everywhere. The upload itself is then deleted
// (video-jobs.ts). Nothing leaves this server: no video service is involved.
// ---------------------------------------------------------------------------------------------

export { LENGTH_GRACE_SECONDS, VIDEO_LIMITS };

/** The ffmpeg program: FFMPEG_PATH when it's set, else the copy installed with the app (ffmpeg-static), else the system's. */
export function ffmpegPath() {
  return process.env.FFMPEG_PATH?.trim() || ffmpegStatic || "ffmpeg";
}

type Ran = { code: number | null; stdout: string; stderr: string; aborted: boolean };

/**
 * Runs ffmpeg at a low priority, so the site stays quick while a video is processed. `onTime` hears how far into the
 * video it has got, in seconds.
 */
function runFfmpeg(args: string[], opts: { onTime?: (seconds: number) => void; signal?: AbortSignal } = {}): Promise<Ran> {
  return new Promise((resolve) => {
    let stderr = "";
    let stdout = "";
    let pending = "";
    let settled = false;
    const done = (r: Ran) => {
      if (!settled) {
        settled = true;
        resolve(r);
      }
    };
    const child = spawn(ffmpegPath(), args, { stdio: ["ignore", "pipe", "pipe"] });
    if (child.pid) {
      try {
        setPriority(child.pid, 10);
      } catch {
        // Not allowed on this system: it runs at normal priority.
      }
    }
    const abort = () => child.kill("SIGKILL");
    opts.signal?.addEventListener("abort", abort, { once: true });
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-30_000);
    });
    child.stdout.on("data", (d: Buffer) => {
      if (!opts.onTime) stdout = (stdout + d.toString()).slice(-200_000);
      pending += d.toString();
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        const at = line.match(/^out_time_us=(\d+)/);
        if (at && opts.onTime) opts.onTime(Number(at[1]) / 1e6);
      }
    });
    child.on("error", (err) => done({ code: null, stdout, stderr: `${stderr}\n${err.message}`, aborted: false }));
    child.on("close", (code) => {
      opts.signal?.removeEventListener("abort", abort);
      done({ code, stdout, stderr, aborted: !!opts.signal?.aborted });
    });
  });
}

let available: Promise<boolean> | undefined;

/** Whether ffmpeg runs here, with the encoder and filters this file needs. Asked once. */
export function ffmpegAvailable(): Promise<boolean> {
  available ??= runFfmpeg(["-hide_banner", "-encoders"]).then((r) => r.code === 0 && /\blibx264\b/.test(r.stdout));
  return available;
}

let zscale: Promise<boolean> | undefined;

/** Whether this ffmpeg can turn HDR video (most new iPhones film in HDR) into ordinary colour. */
function hasZscale(): Promise<boolean> {
  zscale ??= runFfmpeg(["-hide_banner", "-filters"]).then((r) => r.code === 0 && /\bzscale\b/.test(r.stdout));
  return zscale;
}

export type VideoProbe = {
  seconds: number;
  /** As shown, after any rotation the file asks for. */
  width: number;
  height: number;
  /** HDR video: HLG (iPhones) or PQ (HDR10). */
  hdr: "hlg" | "pq" | null;
  hasAudio: boolean;
};

const clock = (h: string, m: string, s: string) => Number(h) * 3600 + Number(m) * 60 + Number(s);

/** What's in a video file, read by ffmpeg. Null when it has no video ffmpeg can read. */
export async function probeVideo(file: string): Promise<VideoProbe | null> {
  const { stderr } = await runFfmpeg(["-hide_banner", "-nostdin", "-i", file]);
  const video = stderr.match(/Stream #\d+:\d+\S*: Video: ([^\n]+)/);
  if (!video) return null;
  const size = video[1].match(/, (\d{2,5})x(\d{2,5})[ ,]/);
  if (!size) return null;
  let [width, height] = [Number(size[1]), Number(size[2])];
  const rotation = Number(stderr.match(/rotation of (-?[\d.]+) degrees/)?.[1] ?? 0);
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
  const transfer = video[1].match(/\((?:tv|pc), ([^)]*)\)/)?.[1] ?? "";
  const hdr = /arib-std-b67/.test(transfer) ? "hlg" : /smpte2084/.test(transfer) ? "pq" : null;
  const hasAudio = /Stream #\d+:\d+\S*: Audio: /.test(stderr);

  let seconds = 0;
  const duration = stderr.match(/Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/);
  if (duration) seconds = clock(duration[1], duration[2], duration[3]);
  else {
    // No length in the file's header (a browser's own recording, say): read it to the end, without decoding.
    const read = await runFfmpeg(["-hide_banner", "-nostdin", "-i", file, "-map", "0:v:0", "-c", "copy", "-f", "null", "-"]);
    const times = [...read.stderr.matchAll(/time=(\d+):(\d\d):(\d\d(?:\.\d+)?)/g)];
    const last = times.at(-1);
    if (last) seconds = clock(last[1], last[2], last[3]);
  }
  if (!(seconds > 0)) return null;
  return { seconds, width, height, hdr, hasAudio };
}

/**
 * How a video of `seconds` is compressed: a bitrate that keeps the whole file under 500 MB with room to spare, capped
 * at what a tutorial needs (4.5 Mb/s, plenty for 1080p), and 720p when the budget is too small for 1080p to look good.
 * At 45 minutes that's about 1.3 Mb/s of 720p video; most tutorials are shorter and get 1080p.
 */
export function encodePlan(seconds: number, squeeze = 1) {
  const budget = Math.min(4500, Math.floor((((VIDEO_LIMITS.storedBytes * 8) / Math.max(seconds, 1) / 1000) * 0.92) * squeeze));
  const audioKbps = budget >= 1200 ? 128 : 96;
  const videoKbps = Math.max(250, budget - audioKbps);
  return { videoKbps, audioKbps, longSide: videoKbps >= 2400 ? 1920 : 1280, crf: 21, mono: false };
}

export type EncodePlan = ReturnType<typeof encodePlan>;

/**
 * How a session recording is made smaller once our team has checked it (video-jobs.ts). The artist's browser records
 * the call at 720p and 2 Mb/s (VideoRoom); this is about half that, plenty for two people talking on camera.
 */
export const RECORDING_PLAN: EncodePlan = { videoKbps: 900, audioKbps: 64, longSide: 1280, crf: 27, mono: true };

/** The picture's filters: HDR turned into ordinary colour, then scaled down to the plan's size (never up), in BT.709. */
async function filtersFor(probe: VideoProbe, longSide: number) {
  const chain: string[] = [];
  if (probe.hdr && (await hasZscale())) {
    const tin = probe.hdr === "hlg" ? "arib-std-b67" : "smpte2084";
    chain.push(
      `zscale=tin=${tin}:min=bt2020nc:pin=bt2020:rin=tv:t=linear:npl=100`,
      "format=gbrpf32le",
      "zscale=p=bt709",
      // Everything up to just under ordinary white (faces, skin, makeup) stays as filmed; only brighter highlights are
      // eased down to fit.
      "tonemap=tonemap=mobius:param=0.8:desat=0",
      "zscale=t=bt709:m=bt709:r=tv",
    );
  }
  chain.push(
    `scale=w='if(gte(iw,ih),min(iw,${longSide}),-2)':h='if(gte(iw,ih),-2,min(ih,${longSide}))':out_color_matrix=bt709:out_range=tv`,
    "format=yuv420p",
  );
  return chain.join(",");
}

export type Encoded = { ok: true; bytes: number } | { ok: false; aborted: boolean; detail: string };

/**
 * Compresses `input` into an MP4 at `output`: H.264 and AAC, which every browser and phone plays; at most 30 frames a
 * second; with the index at the front so it starts playing at once; and with no metadata at all (where and on what it
 * was filmed). `onProgress` hears 0–1. A tutorial follows encodePlan; anything else passes its own `plan`.
 */
export async function encodeVideo(
  input: string,
  output: string,
  probe: VideoProbe,
  opts: { squeeze?: number; plan?: EncodePlan; signal?: AbortSignal; onProgress?: (share: number) => void } = {},
): Promise<Encoded> {
  const plan = opts.plan ?? encodePlan(probe.seconds, opts.squeeze);
  const args = [
    "-hide_banner", "-nostdin", "-y", "-i", input,
    "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
    "-vf", await filtersFor(probe, plan.longSide), "-fpsmax", "30",
    "-c:v", "libx264", "-preset", "faster", "-crf", String(plan.crf), "-maxrate", `${plan.videoKbps}k`, "-bufsize", `${plan.videoKbps * 2}k`,
    "-profile:v", "high", "-pix_fmt", "yuv420p",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    ...(probe.hasAudio ? ["-c:a", "aac", "-b:a", `${plan.audioKbps}k`, "-ac", plan.mono ? "1" : "2"] : []),
    "-movflags", "+faststart", "-max_muxing_queue_size", "1024",
    "-progress", "pipe:1", "-nostats",
    output,
  ];
  const ran = await runFfmpeg(args, { signal: opts.signal, onTime: (t) => opts.onProgress?.(Math.min(1, t / probe.seconds)) });
  if (ran.aborted) return { ok: false, aborted: true, detail: "stopped" };
  if (ran.code !== 0) return { ok: false, aborted: false, detail: ran.stderr.trim().split("\n").slice(-6).join("\n") };
  return { ok: true, bytes: statSync(output).size };
}
