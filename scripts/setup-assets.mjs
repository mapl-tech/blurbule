// Copies MediaPipe's WASM runtime into /public and downloads the face landmark model, so face analysis runs entirely
// in the browser with no third-party calls at runtime. Does the same for the speech-to-text files artists' browsers use
// to draft a tutorial's transcript (public/speech): the ONNX runtime and Whisper base.en (Apache-2.0), pinned to one
// revision so every install gets the same files.
import { cpSync, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// --strict (the Netlify build, netlify.toml): stop with an error if a file couldn't be fetched, so a site without its
// face scan or transcript drafting is never published. Without it (npm install), a warning says to run this again.
const strict = process.argv.includes("--strict");
let missing = 0;
const wasmSrc = join(root, "node_modules/@mediapipe/tasks-vision/wasm");
const wasmDest = join(root, "public/mediapipe/wasm");
const modelDest = join(root, "public/mediapipe/face_landmarker.task");
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

if (existsSync(wasmSrc)) {
  mkdirSync(wasmDest, { recursive: true });
  cpSync(wasmSrc, wasmDest, { recursive: true });
  console.log("✓ MediaPipe WASM copied to public/mediapipe/wasm");
}

if (!existsSync(modelDest)) {
  try {
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    writeFileSync(modelDest, Buffer.from(await res.arrayBuffer()));
    console.log("✓ Face landmark model downloaded");
  } catch (err) {
    missing++;
    console.warn(`! Could not download the face model (${err.message}). Run "npm run setup" again when online.`);
  }
} else {
  console.log("✓ Face landmark model already present");
}

// ---------- Speech-to-text for transcripts ----------

const ortSrc = join(root, "node_modules/onnxruntime-web/dist");
const ortDest = join(root, "public/speech/ort");
if (existsSync(ortSrc)) {
  mkdirSync(ortDest, { recursive: true });
  for (const f of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) cpSync(join(ortSrc, f), join(ortDest, f));
  console.log("✓ Speech runtime copied to public/speech/ort");
}

const SPEECH_MODEL = "onnx-community/whisper-base.en";
const SPEECH_REVISION = "51eefc0af78b103839eda9e7e4f4186acc6517fe";
const SPEECH_FILES = [
  "config.json",
  "generation_config.json",
  "preprocessor_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx",
];
const speechDest = join(root, "public/speech/models", SPEECH_MODEL);
let fetched = 0;
for (const file of SPEECH_FILES) {
  const dest = join(speechDest, file);
  if (existsSync(dest)) continue;
  mkdirSync(dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  try {
    const res = await fetch(`https://huggingface.co/${SPEECH_MODEL}/resolve/${SPEECH_REVISION}/${file}`);
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
    renameSync(part, dest); // only whole files ever sit at the real path
    fetched++;
  } catch (err) {
    rmSync(part, { force: true });
    missing++;
    console.warn(`! Could not download ${file} (${err.message}). Run "npm run setup" again when online.`);
    break;
  }
}
console.log(fetched ? `✓ Speech-to-text files downloaded (${fetched})` : "✓ Speech-to-text files already present");

if (strict) {
  const needed = [join(wasmDest, "vision_wasm_internal.wasm"), modelDest, ...["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"].map((f) => join(ortDest, f)), ...SPEECH_FILES.map((f) => join(speechDest, f))];
  const absent = needed.filter((f) => !existsSync(f));
  if (missing || absent.length) {
    console.error(`✗ ${absent.length || missing} file(s) the face scan or transcript drafting need are missing${absent.length ? `: ${absent.map((f) => f.slice(root.length + 1)).join(", ")}` : ""}.`);
    process.exit(1);
  }
}
