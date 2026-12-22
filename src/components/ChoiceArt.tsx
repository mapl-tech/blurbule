"use client";

import { useId, type ReactNode } from "react";
import { skinHex } from "@/lib/face";

/**
 * Fine-line drawings for the face profile's choices (the user, 2026-12-20: "a popup that explains what the option is
 * with a picture"): cocoa lines on the peach tile behind them, with dashed guides where a measurement is the point (eye
 * widths for spacing, the line between the corners for tilt, widths across the face for its shape). Diagrams, not
 * characters: no faces with expressions. One 120 × 120 drawing per option, scaled to the tile and to the popup; the
 * line widths come from CSS (--ca-line, --ca-guide) so they read the same at both sizes.
 */

type Pt = readonly [number, number];
const n = (v: number) => Math.round(v * 10) / 10;
const p = (q: Pt) => `${n(q[0])} ${n(q[1])}`;

/** A clip-path id that's safe in url(#…), unique to this drawing. */
function useClip() {
  return `ca${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

function Svg({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 120 120" className="ca" aria-hidden={label ? undefined : true} role={label ? "img" : undefined} aria-label={label} focusable="false">
      {children}
    </svg>
  );
}

/**
 * An eye between its outer and inner corner: the upper lid rises about `up`, the lower lid drops about `down`, both
 * measured square to the line between the corners, so a tilted eye keeps its shape.
 */
function eyeGeometry(o: Pt, i: Pt, up: number, down: number) {
  const dx = i[0] - o[0];
  const dy = i[1] - o[1];
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  // Square to the eye's line, pointing up the page.
  let nx = -uy;
  let ny = ux;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  const at = (t: number, h: number): Pt => [o[0] + ux * len * t + nx * h, o[1] + uy * len * t + ny * h];
  const u1 = at(0.2, up * 1.3);
  const u2 = at(0.74, up * 1.3);
  const l1 = at(0.26, -down * 1.3);
  const l2 = at(0.8, -down * 1.3);
  return {
    upper: `M${p(o)} C${p(u1)} ${p(u2)} ${p(i)}`,
    lower: `M${p(o)} C${p(l1)} ${p(l2)} ${p(i)}`,
    outline: `M${p(o)} C${p(u1)} ${p(u2)} ${p(i)} C${p(l2)} ${p(l1)} ${p(o)} Z`,
    centre: at(0.5, (up - down) * 0.3),
  };
}

/** One eye: white, iris and pupil inside the lids, the upper lash line a touch heavier. */
function Eye({ o, i, up, down, r, clip }: { o: Pt; i: Pt; up: number; down: number; r: number; clip: string }) {
  const g = eyeGeometry(o, i, up, down);
  const [cx, cy] = g.centre;
  return (
    <g>
      <clipPath id={clip}>
        <path d={g.outline} />
      </clipPath>
      <path d={g.outline} className="ca-white" />
      <g clipPath={`url(#${clip})`}>
        <circle cx={n(cx)} cy={n(cy)} r={r} className="ca-iris" />
        <circle cx={n(cx)} cy={n(cy)} r={r * 0.42} className="ca-pupil" />
        <circle cx={n(cx + r * 0.32)} cy={n(cy - r * 0.34)} r={r * 0.16} className="ca-glint" />
      </g>
      <path d={g.lower} className="ca-l" />
      <path d={g.upper} className="ca-l ca-lash" />
    </g>
  );
}

/** A width guide: a dashed line with an upright tick at each end. */
function Span({ x1, x2, y, opt = false }: { x1: number; x2: number; y: number; opt?: boolean }) {
  return (
    <g className={opt ? "ca-g ca-opt" : "ca-g"}>
      <path d={`M${n(x1)} ${n(y)} H${n(x2)}`} />
      <path d={`M${n(x1)} ${n(y - 3.5)} V${n(y + 3.5)} M${n(x2)} ${n(y - 3.5)} V${n(y + 3.5)}`} className="ca-tick" />
    </g>
  );
}

/** The same, upright. */
function Rise({ x, y1, y2, opt = false }: { x: number; y1: number; y2: number; opt?: boolean }) {
  return (
    <g className={opt ? "ca-g ca-opt" : "ca-g"}>
      <path d={`M${n(x)} ${n(y1)} V${n(y2)}`} />
      <path d={`M${n(x - 3.5)} ${n(y1)} H${n(x + 3.5)} M${n(x - 3.5)} ${n(y2)} H${n(x + 3.5)}`} className="ca-tick" />
    </g>
  );
}

// ---------- Face shape ----------
// Outlines with the width across the forehead, cheekbones and jaw, and the length beside them: the measurements the
// shapes are told apart by. Widths measured from these outlines (nf/tools/art/extent.mjs).
const FACES: Record<string, { d: string; lines: [number, number, number][]; top: number; bottom: number; right: number }> = {
  oval: {
    d: "M60 13 C79 13 91 30 91 53 C91 79 76 106 60 106 C44 106 29 79 29 53 C29 30 41 13 60 13 Z",
    lines: [[32, 33, 87], [54, 29, 91], [88, 37.8, 82.2]],
    top: 13, bottom: 106, right: 91,
  },
  round: {
    d: "M60 17 C83 17 98 35 98 58 C98 84 81 102 60 102 C39 102 22 84 22 58 C22 35 37 17 60 17 Z",
    lines: [[36, 27.3, 92.7], [59, 22, 98], [86, 30.2, 89.8]],
    top: 17, bottom: 102, right: 98,
  },
  square: {
    d: "M60 17 C77 17 91 20 93 33 C95 45 95 60 95 72 C95 86 89 95 78 99 C71 101 65 102 60 102 C55 102 49 101 42 99 C31 95 25 86 25 72 C25 60 25 45 27 33 C29 20 43 17 60 17 Z",
    lines: [[33, 27, 93], [60, 25.1, 94.9], [92, 31.4, 88.6]],
    top: 17, bottom: 102, right: 95,
  },
  heart: {
    d: "M60 15 C65 13 72 12.5 79 13.5 C90 15 95 24 95.5 36 C96 50 92 65 84 78 C77 89 67.5 100.5 62 104.6 C61 105.4 59 105.4 58 104.6 C52.5 100.5 43 89 36 78 C28 65 24 50 24.5 36 C25 24 30 15 41 13.5 C48 12.5 55 13 60 15 Z",
    lines: [[36, 24.5, 95.5], [60, 27.8, 92.2], [88, 42.9, 77.1]],
    top: 13, bottom: 105.2, right: 95.5,
  },
  oblong: {
    d: "M60 11 C77 11 87 21 87 37 L87 82 C87 98 75 109 60 109 C45 109 33 98 33 82 L33 37 C33 21 43 11 60 11 Z",
    lines: [[34, 33.1, 86.9], [60, 33, 87], [94, 35.6, 84.4]],
    top: 11, bottom: 109, right: 87,
  },
  diamond: {
    d: "M60 13 C70 13 77 19 81 28 L93 52 C95 56 95 60 93 64 L76 91 C70 100 65 106 60 106 C55 106 50 100 44 91 L27 64 C25 60 25 56 27 52 L39 28 C43 19 50 13 60 13 Z",
    lines: [[33, 36.5, 83.5], [58, 25.5, 94.5], [88, 42.1, 77.9]],
    top: 13, bottom: 106, right: 94,
  },
};

function FaceShapeArt({ option }: { option: string }) {
  const f = FACES[option] ?? FACES.oval;
  return (
    <Svg>
      <path d={f.d} className="ca-face" />
      {f.lines.map(([y, x1, x2]) => (
        <Span key={y} x1={x1} x2={x2} y={y} opt />
      ))}
      <Rise x={Math.min(112, f.right + 9)} y1={f.top} y2={f.bottom} opt />
      <path d={f.d} className="ca-l" />
    </Svg>
  );
}

// ---------- Eye shape ----------
function EyeShapeArt({ option }: { option: string }) {
  const clip = useClip();
  const shape = { almond: { w: 88, up: 21, down: 15 }, round: { w: 80, up: 29, down: 25 }, narrow: { w: 92, up: 12, down: 8 } }[option] ?? { w: 88, up: 21, down: 15 };
  const o: Pt = [60 - shape.w / 2, 62];
  const i: Pt = [60 + shape.w / 2, 62];
  return (
    <Svg>
      <Eye o={o} i={i} up={shape.up} down={shape.down} r={17} clip={clip} />
      <Span x1={o[0]} x2={i[0]} y={98} />
      <Rise x={112} y1={62 - shape.up} y2={62 + shape.down} />
    </Svg>
  );
}

// ---------- Eyelids ----------
// The same eye under the same brow each time; what sits between them changes.
const BROW = "M14 31 C30 21 64 14 106 24 C107 26 106 28 104 28 C76 22 44 25 16 36 C13 37 12 33 14 31 Z";
function LidArt({ option }: { option: string }) {
  const clip = useClip();
  const o: Pt = [18, 82];
  const i: Pt = [102, 82];
  const narrowEye = option === "monolid";
  return (
    <Svg>
      {option === "deep-set" && (
        // The brow bone's shadow: a crescent between the bone and the deep crease.
        <path d="M18 66 C36 40 86 38 104 60 C86 50 40 52 22 72 Z" className="ca-shade" />
      )}
      {option === "hooded" && (
        // The fold of skin, hanging down over the crease and most of the lid.
        <path d="M17 76 C34 56 86 54 105 74 C94 72 90 72 88 76 C70 66 40 66 17 76 Z" className="ca-fold" />
      )}
      <path d={BROW} className="ca-brow" />
      <Eye o={o} i={i} up={narrowEye ? 12 : 15} down={narrowEye ? 9 : 10} r={13} clip={clip} />
      {option === "visible crease" && <path d="M22 72 C40 52 82 51 100 70" className="ca-l" />}
      {option === "hooded" && <path d="M17 76 C34 56 86 54 105 74 C99 73 94 74 90 77" className="ca-l" />}
      {option === "deep-set" && (
        <>
          <path d="M18 66 C36 40 86 38 104 60" className="ca-l" />
          <path d="M24 74 C42 58 80 57 98 71" className="ca-s" />
        </>
      )}
      {option === "monolid" && (
        // Smooth from the lashes to the brow: nothing in between (the guide is for the popup).
        <Rise x={60} y1={39} y2={67} opt />
      )}
    </Svg>
  );
}

// ---------- Eye tilt ----------
// Both eyes, so the outer corners read as outer: they sit on the outside of the pair.
function TiltArt({ option }: { option: string }) {
  const left = useClip();
  const right = useClip();
  const lift = option === "upturned" ? -12 : option === "downturned" ? 12 : 0;
  const y = 60;
  const lo: Pt = [6, y + lift];
  const li: Pt = [52, y];
  const ri: Pt = [68, y];
  const ro: Pt = [114, y + lift];
  return (
    <Svg>
      <g className="ca-g">
        <path d={`M4 ${y} H116`} />
      </g>
      <Eye o={lo} i={li} up={15} down={11} r={12} clip={left} />
      <Eye o={ro} i={ri} up={15} down={11} r={12} clip={right} />
      {lift !== 0 && (
        <g className="ca-g ca-strong ca-opt">
          <path d={`M${p(li)} L${p(lo)} M${p(ri)} L${p(ro)}`} />
        </g>
      )}
      <circle cx={li[0]} cy={y} r={2.4} className="ca-dot" />
      <circle cx={ri[0]} cy={y} r={2.4} className="ca-dot" />
      <circle cx={lo[0]} cy={lo[1]} r={2.4} className="ca-dot" />
      <circle cx={ro[0]} cy={ro[1]} r={2.4} className="ca-dot" />
    </Svg>
  );
}

// ---------- Eye spacing ----------
// One eye's width beside the gap between the eyes.
function SpacingArt({ option }: { option: string }) {
  const left = useClip();
  const right = useClip();
  const { w, gap } = { "close-set": { w: 38, gap: 20 }, average: { w: 33, gap: 33 }, "wide-set": { w: 29, gap: 44 } }[option] ?? { w: 33, gap: 33 };
  const x0 = 60 - gap / 2 - w;
  const y = 56;
  return (
    <Svg>
      <Eye o={[x0, y]} i={[x0 + w, y]} up={13} down={10} r={10} clip={left} />
      <Eye o={[120 - x0, y]} i={[120 - x0 - w, y]} up={13} down={10} r={10} clip={right} />
      <g className="ca-g ca-quiet">
        <path d={`M${n(x0)} 80 H${n(x0 + w)} M${n(120 - x0 - w)} 80 H${n(120 - x0)}`} />
        <path d={`M${n(x0)} 76.5 V83.5 M${n(120 - x0)} 76.5 V83.5`} className="ca-tick" />
      </g>
      <Span x1={x0 + w} x2={120 - x0 - w} y={80} />
      <path d={`M${n(x0 + w)} 66 V76 M${n(120 - x0 - w)} 66 V76`} className="ca-g ca-quiet" />
    </Svg>
  );
}

// ---------- Nose width ----------
// The inner corners of the eyes drop guides to the nose: inside them, on them, or past them.
function NoseArt({ option }: { option: string }) {
  const left = useClip();
  const right = useClip();
  const w = { narrow: 22, medium: 32, wide: 44 }[option] ?? 32;
  const h = w / 2;
  const c = 60;
  const base = 92;
  const tip = Math.max(4.5, h * 0.42);
  return (
    <Svg>
      <Eye o={[10, 26]} i={[44, 26]} up={8} down={6} r={6.5} clip={left} />
      <Eye o={[110, 26]} i={[76, 26]} up={8} down={6} r={6.5} clip={right} />
      <g className="ca-g">
        <path d="M44 34 V110 M76 34 V110" />
      </g>
      {/* Bridge, softly */}
      <path d={`M${c - 6} 36 C${c - 5} 56 ${c - h + 6} 70 ${c - h + 4} 80 M${c + 6} 36 C${c + 5} 56 ${c + h - 6} 70 ${c + h - 4} 80`} className="ca-s" />
      {/* Wings and tip */}
      <path
        d={`M${c - h + 4} 80 C${c - h - 1} 84 ${c - h - 1} ${base} ${c - h + 5} ${base + 1} C${c - h + 8} ${base + 2} ${c - tip - 3} ${base} ${c - tip} ${base - 1}`}
        className="ca-l"
      />
      <path
        d={`M${c + h - 4} 80 C${c + h + 1} 84 ${c + h + 1} ${base} ${c + h - 5} ${base + 1} C${c + h - 8} ${base + 2} ${c + tip + 3} ${base} ${c + tip} ${base - 1}`}
        className="ca-l"
      />
      <path d={`M${c - tip} ${base - 1} C${c - tip * 0.55} ${base + 4} ${c + tip * 0.55} ${base + 4} ${c + tip} ${base - 1}`} className="ca-l" />
      <ellipse cx={c - h / 2 - 1.5} cy={base - 0.5} rx={Math.max(2.4, h / 6)} ry={1.6} className="ca-nostril" />
      <ellipse cx={c + h / 2 + 1.5} cy={base - 0.5} rx={Math.max(2.4, h / 6)} ry={1.6} className="ca-nostril" />
      <Span x1={c - h} x2={c + h} y={108} />
    </Svg>
  );
}

// ---------- Lips ----------
function lipPaths(top: number, bottom: number, y = 62, x1 = 16, x2 = 104) {
  const c = (x1 + x2) / 2;
  const t = y - top;
  const b = y + bottom;
  const upper = `M${x1} ${y} C${x1 + 12} ${y - 3} ${c - 20} ${t} ${c - 10} ${t} C${c - 6} ${t} ${c - 3} ${t + 2.5} ${c} ${t + 3} C${c + 3} ${t + 2.5} ${c + 6} ${t} ${c + 10} ${t} C${c + 20} ${t} ${x2 - 12} ${y - 3} ${x2} ${y}`;
  const lower = `M${x1} ${y} C${x1 + 14} ${y + bottom * 0.75} ${c - 18} ${b} ${c} ${b} C${c + 18} ${b} ${x2 - 14} ${y + bottom * 0.75} ${x2} ${y}`;
  const seam = `M${x1} ${y} C${x1 + 18} ${y + 1.5} ${c - 12} ${y - 0.5} ${c} ${y + 1.2} C${c + 12} ${y - 0.5} ${x2 - 18} ${y + 1.5} ${x2} ${y}`;
  return { upper: `${upper} C${x2 - 18} ${y + 1.5} ${c + 12} ${y - 0.5} ${c} ${y + 1.2} C${c - 12} ${y - 0.5} ${x1 + 18} ${y + 1.5} ${x1} ${y} Z`, lower: `${lower} C${x2 - 18} ${y + 1.5} ${c + 12} ${y - 0.5} ${c} ${y + 1.2} C${c - 12} ${y - 0.5} ${x1 + 18} ${y + 1.5} ${x1} ${y} Z`, seam, t, b };
}

function LipsArt({ top, bottom, guide }: { top: number; bottom: number; guide: "height" | "balance" }) {
  const l = lipPaths(top, bottom);
  return (
    <Svg>
      <path d={l.upper} className="ca-lip ca-lip-top" />
      <path d={l.lower} className="ca-lip" />
      <path d={l.upper} className="ca-l" />
      <path d={l.lower} className="ca-l" />
      <path d={l.seam} className="ca-l" />
      {guide === "height" ? (
        <>
          <Rise x={112} y1={l.t} y2={l.b} />
          <Span x1={16} x2={104} y={102} />
        </>
      ) : (
        <>
          <Rise x={112} y1={l.t} y2={62} />
          <Rise x={112} y1={62} y2={l.b} />
          <g className="ca-g ca-quiet">
            <path d="M104 62 H116" />
          </g>
        </>
      )}
    </Svg>
  );
}

// ---------- Brows ----------
function BrowArt({ option }: { option: string }) {
  // How high the peak rises above the line from the brow's start to its tail, how far the tail drops, how sharp the peak.
  const { a, drop, sharp } =
    { straight: { a: 1, drop: 2, sharp: 0 }, "soft arch": { a: 9, drop: 6, sharp: 0.2 }, "high arch": { a: 18, drop: 9, sharp: 1 } }[option] ??
    { a: 9, drop: 6, sharp: 0.2 };
  const base = 60;
  const px = 76;
  const k = 10 - sharp * 7;
  const tail = base + drop;
  // Upper edge to the tail's tip, then the lower edge back: nine units thick at the start, five at the peak, a point at
  // the tail.
  const d = [
    `M17 ${base - 5}`,
    `C34 ${base - 7 - a * 0.35} ${px - k - 12} ${base - 8 - a} ${px} ${base - 8 - a}`,
    `C${px + k} ${base - 8 - a} ${100 - sharp * 3} ${tail - 4 - a * 0.25} 107 ${tail}`,
    `C${101 - sharp * 3} ${tail - 1 - a * 0.2} ${px + k} ${base - 3 - a} ${px} ${base - 3 - a}`,
    `C${px - k - 12} ${base - 3 - a} 36 ${base + 4 - a * 0.3} 19 ${base + 4}`,
    `C14 ${base + 4} 13 ${base - 4} 17 ${base - 5} Z`,
  ].join(" ");
  return (
    <Svg>
      <path d="M32 98 C48 85 76 85 92 96" className="ca-s" />
      <path d="M32 98 C50 105 76 105 92 96" className="ca-s ca-faint" />
      <g className="ca-g">
        <path d={`M15 ${base} L109 ${tail}`} />
      </g>
      <path d={d} className="ca-brow" />
      {a > 3 && <Rise x={px} y1={base - 9 - a} y2={base + (tail - base) * ((px - 15) / 94)} />}
    </Svg>
  );
}

const LIP_FULLNESS: Record<string, [number, number]> = { thin: [6, 10], medium: [11, 16], full: [16, 22] };
const LIP_BALANCE: Record<string, [number, number]> = { "fuller top lip": [15, 10], balanced: [10, 15], "fuller bottom lip": [6, 21] };

/** The drawing for one feature option. */
export function FeatureArt({ feature, option }: { feature: string; option: string }) {
  switch (feature) {
    case "faceShape":
      return <FaceShapeArt option={option} />;
    case "eyeShape":
      return <EyeShapeArt option={option} />;
    case "lidType":
      return <LidArt option={option} />;
    case "eyeTilt":
      return <TiltArt option={option} />;
    case "eyeSpacing":
      return <SpacingArt option={option} />;
    case "noseWidth":
      return <NoseArt option={option} />;
    case "lipFullness": {
      const [t, b] = LIP_FULLNESS[option] ?? LIP_FULLNESS.medium;
      return <LipsArt top={t} bottom={b} guide="height" />;
    }
    case "lipBalance": {
      const [t, b] = LIP_BALANCE[option] ?? LIP_BALANCE.balanced;
      return <LipsArt top={t} bottom={b} guide="balance" />;
    }
    case "browArch":
      return <BrowArt option={option} />;
    default:
      return null;
  }
}

// ---------- Undertone ----------
// The test the site recommends (lib/face.ts, UNDERTONES): skin held against white paper in daylight. The skin is the
// person's own shade from the scale, in that undertone; the chip on the paper is the cast it shows there.
const CAST: Record<string, string[]> = {
  warm: ["#e3a93c"],
  cool: ["#e98aa6"],
  neutral: ["#e3a93c", "#e98aa6"],
  olive: ["#9aa152"],
};

export function UndertoneArt({ undertone, depth }: { undertone: string; depth?: number | null }) {
  const paper = useClip();
  const glowA = useClip();
  const glowB = useClip();
  const d = depth ?? 5;
  const cast = CAST[undertone];
  const skin = skinHex(d, cast ? undertone : null);
  const sheet = <rect x="54" y="14" width="54" height="90" rx="5" transform="rotate(5 81 59)" />;
  return (
    <Svg>
      <defs>
        <clipPath id={paper}>{sheet}</clipPath>
        {cast && (
          <>
            <radialGradient id={glowA} gradientUnits="userSpaceOnUse" cx="46" cy="62" r="50">
              <stop offset="0.5" stopColor={cast[0]} stopOpacity="0.85" />
              <stop offset="1" stopColor={cast[0]} stopOpacity="0" />
            </radialGradient>
            <radialGradient id={glowB} gradientUnits="userSpaceOnUse" cx="46" cy="62" r="50">
              <stop offset="0.5" stopColor={cast[cast.length - 1]} stopOpacity="0.85" />
              <stop offset="1" stopColor={cast[cast.length - 1]} stopOpacity="0" />
            </radialGradient>
          </>
        )}
      </defs>
      {/* The sheet of white paper */}
      <g className="ca-paper">{sheet}</g>
      {cast ? (
        <>
          {/* The cast the skin shows against the paper: golden, pink, both, or green */}
          <g clipPath={`url(#${paper})`}>
            {cast.length === 1 ? (
              <circle cx="46" cy="62" r="50" fill={`url(#${glowA})`} />
            ) : (
              <>
                <path d="M46 62 L46 0 L120 0 L120 62 Z" fill={`url(#${glowA})`} />
                <path d="M46 62 L120 62 L120 120 L46 120 Z" fill={`url(#${glowB})`} />
              </>
            )}
          </g>
          {/* The skin, held against it */}
          <circle cx="46" cy="62" r="29" style={{ fill: skin }} className="ca-skin" />
        </>
      ) : (
        // Not sure: the same shade in all four undertones, and nothing chosen between them.
        <g>
          {(["warm", "cool", "neutral", "olive"] as const).map((u, k) => (
            <circle key={u} cx={k % 2 ? 58 : 34} cy={k < 2 ? 46 : 74} r="12" style={{ fill: skinHex(d, u) }} className="ca-skin" />
          ))}
          <rect x="18" y="30" width="56" height="60" rx="18" className="ca-g ca-quiet" />
        </g>
      )}
    </Svg>
  );
}

// ---------- Skin type ----------
// Where shine or dryness sits on a face, in the person's own shade when it's known.
const SKIN_FACE = "M60 12 C80 12 93 30 93 54 C93 81 77 108 60 108 C43 108 27 81 27 54 C27 30 40 12 60 12 Z";

function Shine({ x, y, rx = 4.5, ry = 2.4, rotate = 0 }: { x: number; y: number; rx?: number; ry?: number; rotate?: number }) {
  return <ellipse cx={x} cy={y} rx={rx} ry={ry} transform={rotate ? `rotate(${rotate} ${x} ${y})` : undefined} className="ca-shine" />;
}

function Flakes({ x, y }: { x: number; y: number }) {
  // Small lifting flakes and fine lines, in a cluster.
  return (
    <path
      d={`M${x - 9} ${y - 3} l6 2 M${x - 2} ${y + 4} l7 -1.5 M${x + 2} ${y - 6} l5 3 M${x - 7} ${y + 9} l5 -1 M${x + 6} ${y + 8} l4 2`}
      className="ca-flake"
    />
  );
}

export function SkinTypeArt({ type, depth }: { type: string; depth?: number | null }) {
  const skin = skinHex(depth ?? 5, null);
  const deep = (depth ?? 5) >= 7;
  return (
    <Svg>
      <path d={SKIN_FACE} style={{ fill: type === "unsure" ? undefined : skin }} className={type === "unsure" ? "ca-face ca-unknown" : "ca-face"} />
      {type === "oily" && (
        <>
          <Shine x={60} y={28} rx={7} ry={3} />
          <Shine x={60} y={66} rx={2.6} ry={5} />
          <Shine x={40} y={66} rx={5} ry={2.6} rotate={-18} />
          <Shine x={80} y={66} rx={5} ry={2.6} rotate={18} />
          <Shine x={60} y={98} rx={4.5} ry={2.2} />
        </>
      )}
      {type === "combination" && (
        <>
          <path d="M36 24 C48 18 72 18 84 24 L84 38 C76 36 70 37 68 40 L68 84 C68 92 66 102 60 104 C54 102 52 92 52 84 L52 40 C50 37 44 36 36 38 Z" className="ca-g ca-zone" />
          <Shine x={60} y={29} rx={7} ry={3} />
          <Shine x={60} y={66} rx={2.6} ry={5} />
          <Shine x={60} y={98} rx={4} ry={2} />
        </>
      )}
      {type === "dry" && (
        <g className={deep ? "ca-on-deep" : undefined}>
          <Flakes x={40} y={68} />
          <Flakes x={80} y={68} />
          <Flakes x={60} y={28} />
        </g>
      )}
      <path d={SKIN_FACE} className={type === "unsure" ? "ca-g ca-quiet" : "ca-l"} />
    </Svg>
  );
}
