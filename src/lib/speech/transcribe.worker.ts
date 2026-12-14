// Turns a video's sound (16 kHz mono) into timed lines of text, in a worker so the page stays responsive. Everything it
// loads comes from this site (public/speech, see scripts/setup-assets.mjs): no third party sees the sound or the text.
//
// In:  { audio: Float32Array }
// Out: { type: "loading", loaded, total }   the one-time download of the speech files
//      { type: "line", start, end, text }    a line, as soon as it's written
//      { type: "progress", done, total }     seconds of sound written so far
//      { type: "done" } | { type: "error" }
import { env, pipeline } from "@huggingface/transformers";

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = "/speech/models/";
env.backends.onnx.wasm!.wasmPaths = { mjs: "/speech/ort/ort-wasm-simd-threaded.mjs", wasm: "/speech/ort/ort-wasm-simd-threaded.wasm" };

const MODEL = "onnx-community/whisper-base.en";
const RATE = 16_000;
/** Whisper hears 30 seconds at a time. */
const WINDOW = 30 * RATE;
/** Each window ends at the quietest tenth of a second in its last six, so words aren't cut in half. */
const CUT_SEARCH = 6 * RATE;
const FRAME = RATE / 10;
/** Windows quieter than this are silence: skipped, since speech-to-text invents words for silence. */
const SILENCE_RMS = 0.004;

type Chunk = { timestamp: [number, number | null]; text: string };
type Asr = (audio: Float32Array, options: { return_timestamps: boolean }) => Promise<{ text: string; chunks?: Chunk[] }>;

const post = (message: object) => postMessage(message);

function rms(a: Float32Array) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * a[i];
  return Math.sqrt(sum / Math.max(1, a.length));
}

function quietestCut(audio: Float32Array, from: number, to: number) {
  let best = to;
  let bestEnergy = Infinity;
  for (let p = from; p + FRAME <= to; p += FRAME) {
    const e = rms(audio.subarray(p, p + FRAME));
    if (e < bestEnergy) {
      bestEnergy = e;
      best = p + FRAME / 2;
    }
  }
  return best;
}

/** Drops sound labels ("[Music]", "(laughs)") and tidies spacing; an empty result means no speech. */
function clean(text: string) {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)|♪/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–—.,\s]+$/, "");
}

let asr: Asr | null = null;

async function load() {
  if (asr) return asr;
  const files = new Map<string, { loaded: number; total: number }>();
  asr = (await pipeline("automatic-speech-recognition", MODEL, {
    device: "wasm",
    dtype: "q8",
    progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (p.status !== "progress" || !p.file || !p.total) return;
      files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
      let loaded = 0;
      let total = 0;
      for (const f of files.values()) {
        loaded += f.loaded;
        total += f.total;
      }
      post({ type: "loading", loaded, total });
    },
  })) as unknown as Asr;
  return asr;
}

onmessage = async (e: MessageEvent<{ audio: Float32Array }>) => {
  const { audio } = e.data;
  try {
    const run = await load();
    const total = audio.length / RATE;
    post({ type: "progress", done: 0, total });
    for (let pos = 0; pos < audio.length; ) {
      let end = Math.min(pos + WINDOW, audio.length);
      if (end < audio.length) end = quietestCut(audio, end - CUT_SEARCH, end);
      const piece = audio.subarray(pos, end);
      const offset = pos / RATE;
      if (rms(piece) >= SILENCE_RMS) {
        const out = await run(piece, { return_timestamps: true });
        const chunks = out.chunks?.length ? out.chunks : [{ timestamp: [0, null] as [number, null], text: out.text }];
        for (const c of chunks) {
          const text = clean(c.text);
          if (!text) continue;
          const start = offset + (c.timestamp[0] ?? 0);
          const stop = c.timestamp[1] == null ? end / RATE : offset + c.timestamp[1];
          post({ type: "line", start: Math.round(start * 100) / 100, end: Math.round(Math.max(stop, start + 0.5) * 100) / 100, text });
        }
      }
      pos = end;
      post({ type: "progress", done: pos / RATE, total });
    }
    post({ type: "done" });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
