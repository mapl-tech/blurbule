import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setPriority } from "node:os";
import ffmpegStatic from "ffmpeg-static";
import { VIDEO_LIMITS } from "../src/lib/video-limits.ts";
import { PLAYLIST, SEGMENT_SECONDS, SPEECH } from "../src/lib/storage-keys.ts";

// ---------------------------------------------------------------------------------------------
// Making a video ready to watch, for the video worker (video-worker.ts). Tutorial videos (the user, 2026-12-11): artists
// can upload up to 4 GB and 45 minutes, and each upload is compressed with ffmpeg to 500 MB or less, as 6-second pieces
// and a playlist (HLS), which every browser and phone streams and skips through: Safari and iPhones play it themselves,
// other browsers with hls.js (StoredVideo). Session recordings are made ready the same way, at about half the bitrate
// the artist's browser recorded them at. Nothing leaves our own computers: no video service is involved.
// Written without TypeScript-only syntax: the worker runs in plain Node.
// ---------------------------------------------------------------------------------------------

/** The ffmpeg program: FFMPEG_PATH when it's set, else the copy installed with the app (ffmpeg-static), else the system's. */
export function ffmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || (ffmpegStatic as unknown as string | null) || "ffmpeg";
}

type Ran = { code: number | null; stdout: string; stderr: string; aborted: boolean };

/**
 * Runs ffmpeg at a low priority, so anything else on the computer stays quick while a video is processed. `onTime` hears
 * how far into the video it has got, in seconds.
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
    if (opts.signal?.aborted) abort();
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

/** Whether ffmpeg runs here, with the encoders this file needs: H.264 for the picture, MP3 for a tutorial's sound. */
export async function ffmpegAvailable(): Promise<boolean> {
  const r = await runFfmpeg(["-hide_banner", "-encoders"]);
  return r.code === 0 && /\blibx264\b/.test(r.stdout) && /\blibmp3lame\b/.test(r.stdout);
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
  let width = Number(size[1]);
  let height = Number(size[2]);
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
 * How a video of `seconds` is compressed: a bitrate that keeps the whole thing under 500 MB with room to spare, capped
 * at what a tutorial needs (4.5 Mb/s, plenty for 1080p), and 720p when the budget is too small for 1080p to look good.
 * At 45 minutes that's about 1.3 Mb/s of 720p video; most tutorials are shorter and get 1080p.
 */
export function encodePlan(seconds: number, squeeze = 1) {
  const budget = Math.min(4500, Math.floor((((VIDEO_LIMITS.storedBytes * 8) / Math.max(seconds, 1) / 1000) * 0.9) * squeeze));
  const audioKbps = budget >= 1200 ? 128 : 96;
  const videoKbps = Math.max(250, budget - audioKbps);
  return { videoKbps, audioKbps, longSide: videoKbps >= 2400 ? 1920 : 1280, crf: 21, mono: false };
}

export type EncodePlan = ReturnType<typeof encodePlan>;

/**
 * How a session recording is made ready. The artist's browser records the call at 720p and 2 Mb/s (VideoRoom); this
 * is about half that, plenty for two people talking on camera.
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

/**
 * A finished playlist: its pieces' names (number, then size in bytes), whether the sound was saved on its own too
 * (SPEECH), and everything added up, playlist included.
 */
export type Encoded = { ok: true; bytes: number; files: string[]; speech: boolean } | { ok: false; aborted: boolean; detail: string };

/**
 * Compresses `input` into `outDir` as a playlist (index.m3u8) of 6-second pieces: H.264 and AAC, which every browser
 * and phone plays; at most 30 frames a second; a key frame at the start of every piece, so each starts cleanly; and
 * no metadata at all (where and on what it was filmed). Each piece is renamed with its size in bytes, so what's
 * watched can be added up without asking storage (lib/traffic.ts). With `speech`, the sound is also saved on its own
 * (SPEECH), for drafting captions. `onProgress` hears 0–1.
 */
export async function encodeHls(
  input: string,
  outDir: string,
  probe: VideoProbe,
  opts: { squeeze?: number; plan?: EncodePlan; speech?: boolean; signal?: AbortSignal; onProgress?: (share: number) => void } = {},
): Promise<Encoded> {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const plan = opts.plan ?? encodePlan(probe.seconds, opts.squeeze);
  const raw = join(outDir, "raw.m3u8");
  const speech = !!opts.speech && probe.hasAudio;
  const args = [
    "-hide_banner", "-nostdin", "-y", "-progress", "pipe:1", "-nostats", "-i", input,
    "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
    "-vf", await filtersFor(probe, plan.longSide), "-fpsmax", "30",
    "-c:v", "libx264", "-preset", "faster", "-crf", String(plan.crf), "-maxrate", `${plan.videoKbps}k`, "-bufsize", `${plan.videoKbps * 2}k`,
    "-profile:v", "high", "-pix_fmt", "yuv420p",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    "-force_key_frames", `expr:gte(t,n_forced*${SEGMENT_SECONDS})`,
    ...(probe.hasAudio ? ["-c:a", "aac", "-b:a", `${plan.audioKbps}k`, "-ac", plan.mono ? "1" : "2"] : []),
    "-max_muxing_queue_size", "1024",
    "-f", "hls", "-hls_time", String(SEGMENT_SECONDS), "-hls_playlist_type", "vod", "-hls_list_size", "0",
    "-hls_flags", "independent_segments", "-hls_segment_type", "mpegts",
    "-hls_segment_filename", join(outDir, "%05d.ts"),
    raw,
    // The sound on its own, from the same reading of the file.
    ...(speech
      ? ["-map", "0:a:0", "-vn", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "32k", "-f", "mp3", join(outDir, SPEECH)]
      : []),
  ];
  const ran = await runFfmpeg(args, { signal: opts.signal, onTime: (t) => opts.onProgress?.(Math.min(1, t / probe.seconds)) });
  if (ran.aborted) return { ok: false, aborted: true, detail: "stopped" };
  if (ran.code !== 0) return { ok: false, aborted: false, detail: ran.stderr.trim().split("\n").slice(-6).join("\n") };

  // Each piece named with its size, and the playlist written to match.
  let bytes = 0;
  const files: string[] = [];
  const lines = readFileSync(raw, "utf8").split("\n").map((line) => {
    const m = line.trim().match(/^(\d{5})\.ts$/);
    if (!m) return line;
    const size = statSync(join(outDir, line.trim())).size;
    const name = `${m[1]}-${size}.ts`;
    renameSync(join(outDir, line.trim()), join(outDir, name));
    bytes += size;
    files.push(name);
    return name;
  });
  if (!files.length) return { ok: false, aborted: false, detail: "ffmpeg made no pieces" };
  const playlist = lines.join("\n");
  writeFileSync(join(outDir, PLAYLIST), playlist);
  rmSync(raw, { force: true });
  if (speech) bytes += statSync(join(outDir, SPEECH)).size;
  return { ok: true, bytes: bytes + Buffer.byteLength(playlist), files, speech };
}

// ---- Joining a session's recording parts ------------------------------------------------------------------------------

/** What joining needs to know of a part: its length and size, whether it has sound, and how it was recorded. */
type PartProbe = { seconds: number; width: number; height: number; hasAudio: boolean; alike: string };

async function probePart(file: string): Promise<PartProbe | null> {
  const probe = await probeVideo(file);
  if (!probe) return null;
  const { stderr } = await runFfmpeg(["-hide_banner", "-nostdin", "-i", file]);
  const video = stderr.match(/Stream #\d+:\d+\S*: Video: ([^\n]+)/)?.[1] ?? "";
  const audio = stderr.match(/Stream #\d+:\d+\S*: Audio: ([^\n]+)/)?.[1] ?? "";
  // The codec, picture format, size and time base, and the sound's codec, rate and channels: parts alike in all of
  // these join as they are.
  // "h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1280x720 [SAR 1:1 DAR 16:9], … 15360 tbn" and
  // "aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s".
  const v = video.match(/^(\w+)[^,]*, (\w+)(?:\([^)]*\))?, (\d+x\d+)/);
  const tbn = video.match(/([\d.]+k?) tbn/)?.[1] ?? "";
  const a = audio.match(/^(\w+)[^,]*, (\d+) Hz, ([^,]+), (\w+)/);
  const alike = [v?.[1], v?.[2], v?.[3], tbn, a?.[1], a?.[2], a?.[3], a?.[4]].join("|");
  return { seconds: probe.seconds, width: probe.width, height: probe.height, hasAudio: probe.hasAudio, alike };
}

export type Joined = { ok: true; copied: boolean; seconds: number } | { ok: false; aborted: boolean; detail: string };

/**
 * Joins whole videos (`inputs`, in order) into one MP4 at `output`, which starts playing before it has all loaded. The
 * parts of a session's recording (the user, 2026-12-19: "will be one stitched video") are recorded alike, so they're
 * joined as they are, without re-encoding; parts that differ are made alike first (the first part's size, 30 frames a
 * second, the same sound, silence for a part without any). Checked by its length: within a second a part of theirs.
 */
export async function joinVideos(inputs: string[], output: string, signal?: AbortSignal): Promise<Joined> {
  const parts: PartProbe[] = [];
  for (const file of inputs) {
    const p = await probePart(file);
    if (!p) return { ok: false, aborted: false, detail: `${file} has no video ffmpeg can read` };
    parts.push(p);
  }
  const total = parts.reduce((sum, p) => sum + p.seconds, 0);
  const lengthOk = async () => {
    const made = await probeVideo(output);
    return made && Math.abs(made.seconds - total) <= inputs.length + 1 ? made.seconds : null;
  };

  if (parts.every((p) => p.alike === parts[0].alike && !p.alike.startsWith("|"))) {
    const list = join(dirname(output), "parts.txt");
    writeFileSync(list, inputs.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n") + "\n");
    const ran = await runFfmpeg(
      ["-hide_banner", "-nostdin", "-y", "-f", "concat", "-safe", "0", "-i", list, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-map_metadata", "-1", "-movflags", "+faststart", output],
      { signal },
    );
    if (ran.aborted) return { ok: false, aborted: true, detail: "stopped" };
    const seconds = ran.code === 0 ? await lengthOk() : null;
    if (seconds) return { ok: true, copied: true, seconds };
    // Not right as they were: made alike below instead.
  }

  const width = parts[0].width - (parts[0].width % 2);
  const height = parts[0].height - (parts[0].height % 2);
  const sound = parts.some((p) => p.hasAudio);
  const args = ["-hide_banner", "-nostdin", "-y", "-progress", "pipe:1", "-nostats"];
  for (const file of inputs) args.push("-i", file);
  let next = inputs.length;
  const soundOf = parts.map((p, i) => {
    if (!sound) return null;
    if (p.hasAudio) return `${i}:a:0`;
    args.push("-f", "lavfi", "-t", p.seconds.toFixed(3), "-i", "anullsrc=r=48000:cl=stereo");
    return `${next++}:a:0`;
  });
  const chains = parts.map((_, i) =>
    [
      `[${i}:v:0]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${i}]`,
      ...(sound ? [`[${soundOf[i]}]aresample=48000,aformat=channel_layouts=stereo[a${i}]`] : []),
    ].join(";"),
  );
  const order = parts.map((_, i) => `[v${i}]${sound ? `[a${i}]` : ""}`).join("");
  args.push(
    "-filter_complex", `${chains.join(";")};${order}concat=n=${parts.length}:v=1:a=${sound ? 1 : 0}[v]${sound ? "[a]" : ""}`,
    "-map", "[v]", ...(sound ? ["-map", "[a]"] : []),
    "-c:v", "libx264", "-preset", "faster", "-crf", "23", "-profile:v", "high", "-pix_fmt", "yuv420p",
    ...(sound ? ["-c:a", "aac", "-b:a", "96k"] : []),
    "-map_metadata", "-1", "-movflags", "+faststart", output,
  );
  const ran = await runFfmpeg(args, { signal });
  if (ran.aborted) return { ok: false, aborted: true, detail: "stopped" };
  if (ran.code !== 0) return { ok: false, aborted: false, detail: ran.stderr.trim().split("\n").slice(-6).join("\n") };
  const seconds = await lengthOk();
  if (!seconds) return { ok: false, aborted: false, detail: `the joined video isn't the parts' length (${Math.round(total)} s)` };
  return { ok: true, copied: false, seconds };
}
