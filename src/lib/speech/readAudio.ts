// Reads the sound of a tutorial video as 16 kHz mono samples, the form speech-to-text takes. Browser only.
//
// MP4 and MOV files (what phones and most cameras record) are read a piece at a time: the file's index says where every
// audio frame is, so only the audio's bytes are fetched, in ranges. A 2 GB video costs a few dozen megabytes and never
// sits in memory whole. The AAC frames are wrapped as an ADTS stream, a minute at a time, which every browser's
// decodeAudioData reads. Any other file (WebM, or an MP4 with unusual audio) is fetched whole and decoded by the browser.
//
// A tutorial video that's ready to watch is stored as short pieces (HLS), which no browser can decode as sound, so its
// sound is also kept on its own, as a small MP3 (lib/storage-keys.ts SPEECH): that's fetched whole.

export const SPEECH_RATE = 16_000;

/** A problem worth telling the artist about in its own words. */
export class SpeechAudioError extends Error {
  constructor(public reason: "no-sound" | "too-large" | "unreadable") {
    super(reason);
  }
}

/** Not an MP4 we can read piece by piece: fall back to decoding the whole file. */
class NotPiecewise extends Error {}

type Source = { size: number; read(start: number, end: number): Promise<Uint8Array> };

/** The largest non-MP4 file decoded whole: past this, browsers run out of memory. */
const WHOLE_FILE_MAX = 1024 ** 3;
/** Audio decoded per call, in seconds of sound. */
const BATCH_SECONDS = 60;
/** Gaps smaller than this between audio pieces are fetched through rather than asked for separately. */
const MERGE_GAP = 64 * 1024;
const CONCURRENT_FETCHES = 6;

/**
 * The sound at `url`: a video file as it was uploaded, or with `soundOnly`, a ready video's sound on its own (fetched
 * whole, where there being none means the video has no sound).
 */
export async function readSpeechAudio(
  url: string,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
  { soundOnly = false }: { soundOnly?: boolean } = {},
): Promise<Float32Array> {
  if (soundOnly) return readWholeFile(url, onProgress, signal, true);
  try {
    return await readMp4Audio(url, onProgress, signal);
  } catch (err) {
    if (!(err instanceof NotPiecewise)) throw err;
  }
  return readWholeFile(url, onProgress, signal);
}

// ---------- Byte ranges over HTTP ----------

async function rangeSource(url: string, signal: AbortSignal): Promise<Source> {
  const probe = await fetch(url, { headers: { Range: "bytes=0-0" }, signal });
  const size = Number(probe.headers.get("Content-Range")?.split("/")[1]);
  await probe.body?.cancel();
  if (probe.status !== 206 || !size) throw new NotPiecewise();
  return {
    size,
    async read(start, end) {
      const res = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` }, signal });
      if (res.status !== 206) throw new SpeechAudioError("unreadable");
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

// ---------- MP4 / MOV boxes ----------

type Box = { type: string; start: number; end: number }; // the box's contents, [start, end) in its buffer

const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

function* boxes(b: Uint8Array, from: number, to: number): Generator<Box> {
  const dv = view(b);
  let p = from;
  while (p + 8 <= to) {
    let size = dv.getUint32(p);
    let header = 8;
    if (size === 1) {
      size = Number(dv.getBigUint64(p + 8));
      header = 16;
    } else if (size === 0) size = to - p;
    if (size < header || p + size > to) return;
    yield { type: fourcc(b, p + 4), start: p + header, end: p + size };
    p += size;
  }
}

function child(b: Uint8Array, box: Box | undefined, type: string, skip = 0): Box | undefined {
  if (!box) return undefined;
  for (const c of boxes(b, box.start + skip, box.end)) if (c.type === type) return c;
  return undefined;
}

/** Walks the file's top-level boxes, reading only their headers, and returns the index box (moov) whole. */
async function readMoov(src: Source): Promise<{ moov: Uint8Array; box: Box }> {
  let pos = 0;
  while (pos + 8 <= src.size) {
    const h = await src.read(pos, Math.min(pos + 16, src.size));
    const type = fourcc(h, 4);
    // MP4 box names are printable; WebM and others aren't.
    if (!/^[\x20-\x7e]{4}$/.test(type)) throw new NotPiecewise();
    let size = view(h).getUint32(0);
    let header = 8;
    if (size === 1) {
      size = Number(view(h).getBigUint64(8));
      header = 16;
    } else if (size === 0) size = src.size - pos;
    if (size < header) throw new NotPiecewise();
    if (type === "moov") {
      if (size > 256 * 1024 ** 2) throw new NotPiecewise();
      const moov = await src.read(pos, pos + size);
      return { moov, box: { type, start: header, end: moov.length } };
    }
    pos += size;
  }
  throw new NotPiecewise();
}

/** An MPEG-4 descriptor inside an esds box: its tag and where its body is. */
function descriptor(b: Uint8Array, p: number) {
  const tag = b[p++];
  let len = 0;
  for (let i = 0; i < 4; i++) {
    const c = b[p++];
    len = (len << 7) | (c & 0x7f);
    if (!(c & 0x80)) break;
  }
  return { tag, start: p, end: p + len };
}

type Codec = { kind: "aac"; profile: number; freqIndex: number; channels: number } | { kind: "mp3" };

/** What the audio is, from its sample description: AAC (with what ADTS needs) or MP3. Anything else isn't piecewise. */
function audioCodec(b: Uint8Array, stsd: Box): Codec {
  const entry = boxes(b, stsd.start + 8, stsd.end).next().value;
  if (!entry) throw new NotPiecewise();
  if (entry.type === ".mp3") return { kind: "mp3" };
  if (entry.type !== "mp4a") throw new NotPiecewise();
  // Sample entry (8 bytes), then the sound description: 20 bytes, plus 16 (QuickTime version 1) or 36 (version 2).
  const version = view(b).getUint16(entry.start + 8);
  const childrenAt = entry.start + 28 + (version === 1 ? 16 : version === 2 ? 36 : 0);
  const inner: Box = { type: "mp4a", start: childrenAt, end: entry.end };
  const esds = child(b, inner, "esds") ?? child(b, child(b, inner, "wave"), "esds");
  if (!esds) throw new NotPiecewise();

  const es = descriptor(b, esds.start + 4);
  if (es.tag !== 3) throw new NotPiecewise();
  let p = es.start + 2;
  const flags = b[p++];
  if (flags & 0x80) p += 2;
  if (flags & 0x40) p += 1 + b[p];
  if (flags & 0x20) p += 2;
  const dc = descriptor(b, p);
  if (dc.tag !== 4) throw new NotPiecewise();
  const objectType = b[dc.start];
  if (objectType === 0x6b || objectType === 0x69) return { kind: "mp3" };
  const dsi = descriptor(b, dc.start + 13);
  if (dsi.tag !== 5) throw new NotPiecewise();

  // AudioSpecificConfig: object type, sampling frequency index, channel layout. HE-AAC names its core type after.
  let bit = dsi.start * 8;
  const read = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++, bit++) v = (v << 1) | ((b[bit >> 3] >> (7 - (bit & 7))) & 1);
    return v;
  };
  const objectTypeOf = () => {
    const t = read(5);
    return t === 31 ? 32 + read(6) : t;
  };
  let aot = objectTypeOf();
  const freqIndex = read(4);
  if (freqIndex === 15) throw new NotPiecewise();
  const channels = read(4);
  if (aot === 5 || aot === 29) {
    if (read(4) === 15) read(24);
    aot = objectTypeOf();
  }
  if (aot < 1 || aot > 4 || channels < 1 || channels > 7) throw new NotPiecewise();
  return { kind: "aac", profile: aot - 1, freqIndex, channels };
}

/** The 7-byte ADTS header that lets a raw AAC frame be decoded on its own. */
function adtsHeader(frameBytes: number, c: Extract<Codec, { kind: "aac" }>) {
  const len = frameBytes + 7;
  return Uint8Array.of(
    0xff,
    0xf1,
    (c.profile << 6) | (c.freqIndex << 2) | (c.channels >> 2),
    ((c.channels & 3) << 6) | (len >> 11),
    (len >> 3) & 0xff,
    ((len & 7) << 5) | 0x1f,
    0xfc,
  );
}

/** Where every audio frame is in the file, how big it is and when it plays. */
function audioFrames(b: Uint8Array, moovBox: Box) {
  const dv = view(b);
  const u32 = (o: number) => dv.getUint32(o);
  for (const trak of boxes(b, moovBox.start, moovBox.end)) {
    if (trak.type !== "trak") continue;
    const mdia = child(b, trak, "mdia");
    const hdlr = child(b, mdia, "hdlr");
    if (!hdlr || fourcc(b, hdlr.start + 8) !== "soun") continue;
    const mdhd = child(b, mdia, "mdhd")!;
    const timescale = u32(mdhd.start + (b[mdhd.start] === 1 ? 20 : 12));
    const stbl = child(b, child(b, mdia, "minf"), "stbl");
    const stsd = child(b, stbl, "stsd");
    const stsz = child(b, stbl, "stsz");
    const stsc = child(b, stbl, "stsc");
    const stts = child(b, stbl, "stts");
    const stco = child(b, stbl, "stco");
    const co64 = child(b, stbl, "co64");
    if (!stsd || !stsz || !stsc || !stts || !(stco || co64) || !timescale) throw new NotPiecewise();
    const codec = audioCodec(b, stsd);

    const fixed = u32(stsz.start + 4);
    const count = u32(stsz.start + 8);
    const offsets = new Float64Array(count);
    const sizes = new Uint32Array(count);
    const times = new Float64Array(count);
    const chunks = u32((stco ?? co64)!.start + 4);
    const chunkOffset = (i: number) => (stco ? u32(stco.start + 8 + i * 4) : Number(dv.getBigUint64(co64!.start + 8 + i * 8)));
    const runs = u32(stsc.start + 4);
    let s = 0;
    for (let k = 0; k < runs; k++) {
      const first = u32(stsc.start + 8 + k * 12) - 1;
      const perChunk = u32(stsc.start + 12 + k * 12);
      const next = k + 1 < runs ? u32(stsc.start + 8 + (k + 1) * 12) - 1 : chunks;
      for (let c = first; c < next && s < count; c++) {
        let off = chunkOffset(c);
        for (let j = 0; j < perChunk && s < count; j++, s++) {
          offsets[s] = off;
          sizes[s] = fixed || u32(stsz.start + 12 + s * 4);
          off += sizes[s];
        }
      }
    }
    let t = 0;
    let si = 0;
    for (let k = 0, n = u32(stts.start + 4); k < n; k++) {
      const c = u32(stts.start + 8 + k * 8);
      const d = u32(stts.start + 12 + k * 8);
      for (let j = 0; j < c && si < count; j++, si++) {
        times[si] = t / timescale;
        t += d;
      }
    }
    if (s < count || si < count || !count) throw new NotPiecewise();
    return { codec, offsets, sizes, times, duration: t / timescale };
  }
  throw new SpeechAudioError("no-sound");
}

/** Mixes any number of channels down to one. */
function mono(audio: AudioBuffer) {
  if (audio.numberOfChannels === 1) return audio.getChannelData(0);
  const out = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const data = audio.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += data[i];
  }
  for (let i = 0; i < out.length; i++) out[i] /= audio.numberOfChannels;
  return out;
}

/** Runs tasks a few at a time, keeping their order. */
async function limited<T>(tasks: (() => Promise<T>)[], n: number) {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, tasks.length) }, async () => {
      while (next < tasks.length) {
        const i = next++;
        out[i] = await tasks[i]();
      }
    }),
  );
  return out;
}

async function readMp4Audio(url: string, onProgress: (f: number) => void, signal: AbortSignal) {
  const src = await rangeSource(url, signal);
  const { moov, box } = await readMoov(src);
  const { codec, offsets, sizes, times, duration } = audioFrames(moov, box);
  // decodeAudioData resamples to the context's rate, so a 16 kHz context hands back 16 kHz sound.
  const ctx = new OfflineAudioContext(1, 1, SPEECH_RATE);
  const out = new Float32Array(Math.ceil(duration * SPEECH_RATE));

  for (let first = 0; first < offsets.length; ) {
    let last = first;
    while (last < offsets.length && times[last] - times[first] < BATCH_SECONDS) last++;

    // The byte ranges holding these frames, neighbours merged.
    const ranges: { start: number; end: number }[] = [];
    for (let i = first; i < last; i++) {
      const r = ranges.at(-1);
      if (r && offsets[i] >= r.end && offsets[i] - r.end <= MERGE_GAP) r.end = offsets[i] + sizes[i];
      else ranges.push({ start: offsets[i], end: offsets[i] + sizes[i] });
    }
    const bytes = await limited(ranges.map((r) => () => src.read(r.start, r.end)), CONCURRENT_FETCHES);

    // The frames back to back, each with its ADTS header for AAC.
    let total = 0;
    for (let i = first; i < last; i++) total += sizes[i] + (codec.kind === "aac" ? 7 : 0);
    const stream = new Uint8Array(total);
    let at = 0;
    let r = 0;
    for (let i = first; i < last; i++) {
      while (offsets[i] >= ranges[r].end) r++;
      if (codec.kind === "aac") {
        stream.set(adtsHeader(sizes[i], codec), at);
        at += 7;
      }
      const from = offsets[i] - ranges[r].start;
      stream.set(bytes[r].subarray(from, from + sizes[i]), at);
      at += sizes[i];
    }

    let decoded: AudioBuffer;
    try {
      decoded = await ctx.decodeAudioData(stream.buffer);
    } catch {
      // The browser can't decode this audio piecewise (an unusual AAC variant): let it read the whole file.
      if (first === 0) throw new NotPiecewise();
      throw new SpeechAudioError("unreadable");
    }
    const samples = mono(decoded);
    const offset = Math.round(times[first] * SPEECH_RATE);
    out.set(samples.subarray(0, Math.max(0, out.length - offset)), offset);
    onProgress(last / offsets.length);
    first = last;
  }
  return out;
}

async function readWholeFile(url: string, onProgress: (f: number) => void, signal: AbortSignal, soundOnly = false) {
  const res = await fetch(url, { signal });
  if (soundOnly && res.status === 404) throw new SpeechAudioError("no-sound");
  if (!res.ok || !res.body) throw new SpeechAudioError("unreadable");
  const size = Number(res.headers.get("Content-Length")) || 0;
  if (size > WHOLE_FILE_MAX) throw new SpeechAudioError("too-large");
  // Read straight into one buffer when the size is known, so the file is held once, not three times.
  let data: Uint8Array;
  if (size) {
    data = new Uint8Array(size);
    const reader = res.body.getReader();
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (got + value.length > size) throw new SpeechAudioError("unreadable");
      data.set(value, got);
      got += value.length;
      onProgress((0.8 * got) / size);
    }
    data = data.subarray(0, got);
  } else {
    data = new Uint8Array(await res.arrayBuffer());
    if (data.length > WHOLE_FILE_MAX) throw new SpeechAudioError("too-large");
  }
  const ctx = new OfflineAudioContext(1, 1, SPEECH_RATE);
  let audio: AudioBuffer;
  try {
    audio = await ctx.decodeAudioData(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
  } catch {
    throw new SpeechAudioError("no-sound");
  }
  onProgress(1);
  return mono(audio);
}
