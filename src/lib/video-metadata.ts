import "server-only";
import { closeSync, fstatSync, openSync, readSync, writeSync } from "node:fs";

// Phones write into a video where and on what it was filmed: the place as coordinates, the phone's make and model,
// sometimes the owner's name. Everyone who buys a tutorial can fetch its file, so that goes before anyone can. In an
// MP4 or MOV it lives in "udta" and "meta" boxes, which players don't need, so each one found is renamed "free":
// padding that every player skips. Sizes and offsets stay as they were, so the picture and sound are untouched, and
// even a 2 GB file costs only a few small reads and writes.

/** Boxes whose children are looked through. */
const CONTAINERS = new Set(["moov", "trak", "mdia", "minf"]);
/** Boxes that hold details about the file rather than its picture or sound. */
const METADATA = new Set(["udta", "meta"]);
/** How an MP4 or MOV can start. Anything else (a WebM, say) is left as it is. */
const FIRST_BOX = new Set(["ftyp", "moov", "mdat", "free", "skip", "wide"]);

type Box = { size: number; type: string; header: number };

/** The box starting at `pos`, or null if what's there doesn't fit inside `end`. */
function boxAt(fd: number, pos: number, end: number): Box | null {
  if (end - pos < 8) return null;
  const b = Buffer.alloc(16);
  readSync(fd, b, 0, 16, pos);
  let size = b.readUInt32BE(0);
  const type = b.toString("latin1", 4, 8);
  let header = 8;
  if (size === 1) {
    size = Number(b.readBigUInt64BE(8));
    header = 16;
  } else if (size === 0) size = end - pos;
  return size >= header && pos + size <= end ? { size, type, header } : null;
}

function findMetadata(fd: number, start: number, end: number, depth: number, found: number[]) {
  for (let pos = start; pos < end; ) {
    const box = boxAt(fd, pos, end);
    if (!box) return;
    if (METADATA.has(box.type)) found.push(pos);
    else if (CONTAINERS.has(box.type) && depth < 4) findMetadata(fd, pos + box.header, pos + box.size, depth + 1, found);
    pos += box.size;
  }
}

/** Clears the filming details from an MP4 or MOV file in place. Returns how many boxes it cleared. */
export function stripVideoMetadata(path: string): number {
  const fd = openSync(path, "r+");
  try {
    const end = fstatSync(fd).size;
    const first = boxAt(fd, 0, end);
    if (!first || !FIRST_BOX.has(first.type)) return 0;
    const found: number[] = [];
    findMetadata(fd, 0, end, 0, found);
    const free = Buffer.from("free", "latin1");
    for (const pos of found) writeSync(fd, free, 0, 4, pos + 4);
    return found.length;
  } finally {
    closeSync(fd);
  }
}
