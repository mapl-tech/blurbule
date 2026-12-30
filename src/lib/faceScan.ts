"use client";
// In-browser face analysis with MediaPipe Face Landmarker (478 landmarks).
// Photos never leave the device for analysis: only the resulting ratios and the photos the
// person chooses to save are uploaded.

import type { FaceLandmarker, NormalizedLandmark } from "@mediapipe/tasks-vision";
import { shadesFromPhotoLightness, rgbToLab, type Measurements, type PartialFeatureSet } from "./face";

let landmarkerPromise: Promise<FaceLandmarker> | null = null;

// MediaPipe's web library reports to Google, about once a minute while it's open, which of its tools ran, on what kind
// of device and how long each reading took. The report holds no photo and no face data, but our privacy policy says
// Google hears nothing about what you do on Blurbule, so the browser refuses to send it. A refused report (rather than
// one that seems to go through) also makes the library stop reporting for the rest of the visit.
const MEDIAPIPE_REPORTS = "odml.pa.googleapis.com";

function stopMediaPipeReports() {
  const page = globalThis as typeof globalThis & { blurbuleStopsMediaPipeReports?: true };
  if (page.blurbuleStopsMediaPipeReports || typeof page.fetch !== "function") return;
  page.blurbuleStopsMediaPipeReports = true;
  const send = page.fetch.bind(page);
  page.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let host = "";
    try {
      host = new URL(input instanceof Request ? input.url : String(input), page.location?.href).hostname;
    } catch {}
    return host === MEDIAPIPE_REPORTS ? Promise.reject(new TypeError("Usage report not sent")) : send(input, init);
  };
}

async function getLandmarker(): Promise<FaceLandmarker> {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      stopMediaPipeReports();
      const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
      const fileset = await FilesetResolver.forVisionTasks("/mediapipe/wasm");
      // The runtime prints its start-up notes ("INFO: Created TensorFlow Lite XNNPACK delegate for CPU.") as errors,
      // which the dev overlay then reports. It takes its error printer from a global Module as it starts, and clears
      // that global once started: the notes are dropped there, and anything else still prints as an error.
      (globalThis as { Module?: object }).Module = {
        printErr: (...args: unknown[]) => {
          if (typeof args[0] === "string" && args[0].startsWith("INFO:")) return;
          console.error(...args);
        },
      };
      return FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: "/mediapipe/face_landmarker.task" },
        runningMode: "IMAGE",
        numFaces: 2,
      });
    })().catch((err) => {
      landmarkerPromise = null;
      throw err;
    });
  }
  return landmarkerPromise;
}

/** Starts loading the face reader before a photo arrives, so the reading feels immediate. A failure shows up later. */
export function preloadFaceReader() {
  getLandmarker().catch(() => {});
}

export type Angle = "front" | "left" | "right";

export type ScanResult =
  | {
      ok: true;
      /** Which way the face is turned, from the viewer's point of view. */
      detectedAngle: Angle;
      yaw: number; // -1 (turned to viewer's left) … 0 (front) … 1 (viewer's right)
      measurements: Measurements | null; // only computed for front-facing photos
      suggested: PartialFeatureSet;
    }
  | { ok: false; reason: "no_face" | "multiple_faces" | "load_failed" };

export async function scanPhoto(img: HTMLImageElement): Promise<ScanResult> {
  let landmarker: FaceLandmarker;
  try {
    landmarker = await getLandmarker();
  } catch {
    return { ok: false, reason: "load_failed" };
  }
  const result = landmarker.detect(img);
  if (result.faceLandmarks.length === 0) return { ok: false, reason: "no_face" };
  if (result.faceLandmarks.length > 1) return { ok: false, reason: "multiple_faces" };

  // Work in pixel space so horizontal and vertical distances are comparable.
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const pts = result.faceLandmarks[0].map((p: NormalizedLandmark) => ({ x: p.x * w, y: p.y * h }));

  // Yaw: where the nose tip sits between the two cheek edges (0.5 = straight on).
  const left = pts[234].x;
  const right = pts[454].x;
  const nosePos = (pts[1].x - left) / (right - left);
  const yaw = Math.max(-1, Math.min(1, (nosePos - 0.5) * 4));
  const detectedAngle: Angle = yaw < -0.35 ? "left" : yaw > 0.35 ? "right" : "front";

  if (detectedAngle !== "front") {
    return { ok: true, detectedAngle, yaw, measurements: null, suggested: {} };
  }

  // Skin tone is read separately, by readSkinPhoto, which can also read any one spot.
  const m = measure(pts);
  return { ok: true, detectedAngle, yaw, measurements: m, suggested: classify(m) };
}

type P = { x: number; y: number };
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);

// MediaPipe face mesh landmark indices used below.
const L = {
  top: 10,
  chin: 152,
  cheekR: 234,
  cheekL: 454,
  jawR: 172,
  jawL: 397,
  foreheadR: 54,
  foreheadL: 284,
  // subject's right eye (viewer's left)
  rOuter: 33,
  rInner: 133,
  rUpper: 159,
  rLower: 145,
  // subject's left eye
  lInner: 362,
  lOuter: 263,
  lUpper: 386,
  lLower: 374,
  noseR: 129,
  noseL: 358,
  mouthR: 61,
  mouthL: 291,
  upperLipTop: 0,
  upperLipBottom: 13,
  lowerLipTop: 14,
  lowerLipBottom: 17,
  rBrowInner: 107,
  rBrowPeak: 105,
  rBrowOuter: 70,
  lBrowInner: 336,
  lBrowPeak: 334,
  lBrowOuter: 300,
};

function measure(p: P[]): Measurements {
  const cheek = dist(p[L.cheekR], p[L.cheekL]);
  const rEyeW = dist(p[L.rOuter], p[L.rInner]);
  const lEyeW = dist(p[L.lOuter], p[L.lInner]);
  const eyeW = (rEyeW + lEyeW) / 2;
  const innerGap = dist(p[L.rInner], p[L.lInner]);

  // Face roll: the line between the inner eye corners defines "horizontal".
  const roll = Math.atan2(p[L.lInner].y - p[L.rInner].y, p[L.lInner].x - p[L.rInner].x);
  // Canthal tilt per eye, in degrees, positive = outer corner higher than inner.
  const tiltR = -(Math.atan2(p[L.rOuter].y - p[L.rInner].y, p[L.rInner].x - p[L.rOuter].x) + roll) * (180 / Math.PI);
  const tiltL = -(Math.atan2(p[L.lOuter].y - p[L.lInner].y, p[L.lOuter].x - p[L.lInner].x) - roll) * (180 / Math.PI);

  const browArch = (inner: P, peak: P, outer: P) => {
    const len = dist(inner, outer);
    // perpendicular distance of the peak above the inner→outer line
    const cross = (outer.x - inner.x) * (inner.y - peak.y) - (inner.x - peak.x) * (outer.y - inner.y);
    return Math.abs(cross) / len / len;
  };

  return {
    faceLengthToWidth: dist(p[L.top], p[L.chin]) / cheek,
    jawToCheek: dist(p[L.jawR], p[L.jawL]) / cheek,
    foreheadToCheek: dist(p[L.foreheadR], p[L.foreheadL]) / cheek,
    eyeOpenness:
      (dist(p[L.rUpper], p[L.rLower]) / rEyeW + dist(p[L.lUpper], p[L.lLower]) / lEyeW) / 2,
    eyeTiltDeg: (tiltR + tiltL) / 2,
    eyeSpacing: innerGap / eyeW,
    noseToEyeGap: dist(p[L.noseR], p[L.noseL]) / innerGap,
    lipHeightToWidth: dist(p[L.upperLipTop], p[L.lowerLipBottom]) / dist(p[L.mouthR], p[L.mouthL]),
    upperToLowerLip:
      dist(p[L.upperLipTop], p[L.upperLipBottom]) / Math.max(1, dist(p[L.lowerLipTop], p[L.lowerLipBottom])),
    browArch:
      (browArch(p[L.rBrowInner], p[L.rBrowPeak], p[L.rBrowOuter]) +
        browArch(p[L.lBrowInner], p[L.lBrowPeak], p[L.lBrowOuter])) /
      2,
  };
}

// Thresholds are first estimates from typical landmark proportions; people confirm every value,
// and the confirmed value (not the guess) is what matching uses.
function classify(m: Measurements): PartialFeatureSet {
  let faceShape: string;
  const long = m.faceLengthToWidth > 1.42;
  const short = m.faceLengthToWidth < 1.25;
  if (m.foreheadToCheek > m.jawToCheek + 0.1 && m.jawToCheek < 0.78) faceShape = "heart";
  else if (m.foreheadToCheek < 0.8 && m.jawToCheek < 0.78) faceShape = "diamond";
  else if (long && m.jawToCheek > 0.8) faceShape = "oblong";
  else if (short && m.jawToCheek > 0.84) faceShape = "square";
  else if (short) faceShape = "round";
  else faceShape = "oval";

  return {
    faceShape,
    eyeShape: m.eyeOpenness > 0.36 ? "round" : m.eyeOpenness < 0.24 ? "narrow" : "almond",
    eyeTilt: m.eyeTiltDeg > 4 ? "upturned" : m.eyeTiltDeg < -1 ? "downturned" : "straight",
    eyeSpacing: m.eyeSpacing > 1.15 ? "wide-set" : m.eyeSpacing < 0.92 ? "close-set" : "average",
    noseWidth: m.noseToEyeGap > 1.12 ? "wide" : m.noseToEyeGap < 0.92 ? "narrow" : "medium",
    lipFullness: m.lipHeightToWidth > 0.42 ? "full" : m.lipHeightToWidth < 0.28 ? "thin" : "medium",
    lipBalance: m.upperToLowerLip > 0.95 ? "fuller top lip" : m.upperToLowerLip < 0.6 ? "fuller bottom lip" : "balanced",
    browArch: m.browArch > 0.14 ? "high arch" : m.browArch < 0.07 ? "straight" : "soft arch",
  };
}

// ---------- Skin tone ----------
// Lighting and white balance shift every reading, so a reading is only ever a first guess for the person to check.

export type SkinReading = { /** CIELAB lightness, 0–100 */ L: number; /** One shade or two neighbours, 1 (Fair) to 10 (Very deep) */ shades: number[] };

/** What a photo says about skin tone: the whole face's reading where one face was found, and a reader for any spot. */
export type SkinPhoto = {
  face:
    | { ok: true; reading: SkinReading; /** The cheek to show the reading on, 0–1 across and down the photo. */ spot: { x: number; y: number } }
    | { ok: false; reason: "no_face" | "multiple_faces" | "load_failed" };
  /** Radius of the patch `at` reads, as a fraction of the photo's width. */
  radius: number;
  /** The reading of a small round patch centred on (x, y), both 0–1; null where the photo has no pixels to read. */
  at: (x: number, y: number) => SkinReading | null;
};

// Outlines on the face mesh: the face, and what inside it isn't skin.
const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const NOT_SKIN = [
  [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], // subject's right eye
  [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249], // left eye
  [70, 63, 105, 66, 107, 55, 65, 52, 53, 46], // right brow
  [300, 293, 334, 296, 336, 285, 295, 282, 283, 276], // left brow
  [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146], // lips
  [98, 97, 2, 326, 327, 294, 278, 344, 440, 275, 4, 45, 220, 115, 48, 64], // nostrils and the base of the nose
];

type Analysis = { w: number; h: number; data: Uint8ClampedArray };

/** The photo at no more than 640px on its long side: plenty for colour, and quick to read. */
function drawForAnalysis(img: HTMLImageElement): Analysis | null {
  const scale = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(img, 0, 0, w, h);
    return { w, h, data: ctx.getImageData(0, 0, w, h).data };
  } catch {
    return null;
  }
}

/** Mean colour of the middle half of some pixels by lightness: shine and shadow fall away at either end. */
function middleHalf(a: Analysis, indices: number[]): { L: number; a: number; b: number } | null {
  if (indices.length < 12) return null;
  const labs = indices.map((i) => rgbToLab(a.data[i * 4], a.data[i * 4 + 1], a.data[i * 4 + 2]));
  labs.sort((x, y) => x[0] - y[0]);
  const mid = labs.slice(Math.floor(labs.length * 0.25), Math.ceil(labs.length * 0.75));
  const mean = (k: number) => mid.reduce((sum, v) => sum + v[k], 0) / mid.length;
  return { L: mean(0), a: mean(1), b: mean(2) };
}

/**
 * The face's skin as one colour: every pixel inside the face outline except the eyes, brows, lips and nostrils, kept
 * clear of the hairline and jaw edge. Reading the whole face averages the side that catches the light with the side in
 * shadow, which one spot can't; on test portraits it orders faces from fair to deep where a three-point cheek sample
 * did not.
 */
function faceSkin(a: Analysis, landmarks: NormalizedLandmark[]) {
  const canvas = document.createElement("canvas");
  canvas.width = a.w;
  canvas.height = a.h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const at = (i: number): [number, number] => [landmarks[i].x * a.w, landmarks[i].y * a.h];
  const outline = (ids: number[]) => {
    ctx.beginPath();
    ids.forEach((i, k) => (k ? ctx.lineTo(...at(i)) : ctx.moveTo(...at(i))));
    ctx.closePath();
  };
  const faceWidth = Math.hypot(at(454)[0] - at(234)[0], at(454)[1] - at(234)[1]);
  ctx.fillStyle = "#fff";
  ctx.lineJoin = "round";
  outline(OVAL);
  ctx.fill();
  ctx.globalCompositeOperation = "destination-out";
  ctx.lineWidth = faceWidth * 0.12;
  outline(OVAL);
  ctx.stroke();
  ctx.lineWidth = faceWidth * 0.05;
  for (const ids of NOT_SKIN) {
    outline(ids);
    ctx.fill();
    ctx.stroke();
  }
  const mask = ctx.getImageData(0, 0, a.w, a.h).data;
  const skin: number[] = [];
  for (let i = 0; i < a.w * a.h; i++) if (mask[i * 4 + 3] > 200) skin.push(i);
  return middleHalf(a, skin);
}

/** Every pixel index within `r` of (cx, cy), in analysis pixels. */
function disc(a: Analysis, cx: number, cy: number, r: number) {
  const out: number[] = [];
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(a.h - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(a.w - 1, Math.ceil(cx + r)); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) out.push(y * a.w + x);
    }
  }
  return out;
}

/**
 * Reads skin tone from a photo, on this device: the whole face when MediaPipe finds exactly one, and any spot the
 * person points at. With no face found, spots can still be read, so a close-up of a cheek or jaw works too.
 */
export async function readSkinPhoto(img: HTMLImageElement): Promise<SkinPhoto> {
  const a = drawForAnalysis(img);
  const toReading = (L: number): SkinReading => ({ L, shades: shadesFromPhotoLightness(L) });
  let face: SkinPhoto["face"] = { ok: false, reason: "no_face" };
  // The patch is a bit wider than a fingertip on a phone photo of a whole face; on a close-up it stays small.
  let r = a ? Math.max(3, Math.min(a.w, a.h) * 0.025) : 3;
  try {
    const result = (await getLandmarker()).detect(img);
    if (result.faceLandmarks.length > 1) face = { ok: false, reason: "multiple_faces" };
    else if (a && result.faceLandmarks.length === 1) {
      const lm = result.faceLandmarks[0];
      const faceWidth = Math.hypot((lm[454].x - lm[234].x) * a.w, (lm[454].y - lm[234].y) * a.h);
      r = Math.max(3, faceWidth * 0.06);
      const whole = faceSkin(a, lm);
      if (whole) {
        // Show it on whichever cheek reads closest to the whole face: the one in neither shine nor shadow.
        const cheeks = [lm[50], lm[280]].map((p) => ({ x: p.x, y: p.y, read: middleHalf(a, disc(a, p.x * a.w, p.y * a.h, r)) }));
        cheeks.sort((p, q) => Math.abs((p.read?.L ?? 999) - whole.L) - Math.abs((q.read?.L ?? 999) - whole.L));
        face = { ok: true, reading: toReading(whole.L), spot: { x: cheeks[0].x, y: cheeks[0].y } };
      }
    }
  } catch {
    face = { ok: false, reason: "load_failed" };
  }
  return {
    face,
    radius: a ? r / a.w : 0.025,
    at: (x, y) => {
      if (!a) return null;
      const read = middleHalf(a, disc(a, x * a.w, y * a.h, r));
      return read ? toReading(read.L) : null;
    },
  };
}
