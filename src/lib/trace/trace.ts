/**
 * Image Trace: a picture's pixels turned into vector shapes.
 *
 * The picture is first sorted into a few flat colours — two for a threshold
 * (black and white), a number of greys, or a palette picked from the picture
 * itself — and each colour's area is then outlined along its pixel edges and
 * fitted with smooth curves (the same fitting Make Work Path uses). The
 * result is one layer of closed paths per colour, in fractions of the
 * picture, so it lands on a layer of any size.
 *
 * Pure: a pool worker runs it, and so do tests.
 */
import type { Subpath, VectorPath } from "../../types";
import { gaussianBlur } from "../filters/blur";
import type { Pixels } from "../filters/noise";
import { MAX_SUBPATHS } from "../paths/normalize";
import { loopsToSubpaths } from "../paths/region";
import { outlineLoops } from "../selection/contour";

export type TraceMode = "blackWhite" | "grayscale" | "color";

export interface TraceSettings {
  mode: TraceMode;
  /** Black and white: pixels darker than this (0–255) are the shape. */
  threshold: number;
  /** Black and white: the light areas are the shape instead. */
  invert: boolean;
  /** Grayscale and colour: how many greys or colours the picture is reduced to (2–16). */
  colors: number;
  /** 0–100: how closely the paths follow the pixels. Low is fewer, tidier anchors. */
  detail: number;
  /** 0–100: how much pixel-level roughness is evened out before outlining. */
  smoothing: number;
  /** 0–100: how readily a turn becomes a corner point rather than a curve. */
  corners: number;
  /** Areas smaller than this many square pixels are left out (0–400). */
  noise: number;
  /** Leave white (the paper) out, so only the artwork becomes shapes. */
  ignoreWhite: boolean;
  /** Each colour also lies under the colours above it, so no gaps show between them; off cuts them to fit side by side. */
  stacked: boolean;
}

export const TRACE_LIMITS = {
  colors: { min: 2, max: 16 },
  noise: { min: 0, max: 400 },
} as const;

export const DEFAULT_TRACE: TraceSettings = {
  mode: "blackWhite",
  threshold: 128,
  invert: false,
  colors: 6,
  detail: 70,
  smoothing: 30,
  corners: 50,
  noise: 16,
  ignoreWhite: true,
  stacked: true,
};

/** Settings read back from storage: anything unusable falls back to the default. */
export const sanitizeTrace = (raw: unknown): TraceSettings => {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  const d = DEFAULT_TRACE;
  return {
    mode: r.mode === "grayscale" || r.mode === "color" ? r.mode : "blackWhite",
    threshold: Math.round(num(r.threshold, 1, 255, d.threshold)),
    invert: bool(r.invert, d.invert),
    colors: Math.round(num(r.colors, TRACE_LIMITS.colors.min, TRACE_LIMITS.colors.max, d.colors)),
    detail: Math.round(num(r.detail, 0, 100, d.detail)),
    smoothing: Math.round(num(r.smoothing, 0, 100, d.smoothing)),
    corners: Math.round(num(r.corners, 0, 100, d.corners)),
    noise: Math.round(num(r.noise, TRACE_LIMITS.noise.min, TRACE_LIMITS.noise.max, d.noise)),
    ignoreWhite: bool(r.ignoreWhite, d.ignoreWhite),
    stacked: bool(r.stacked, d.stacked),
  };
};

/** One colour of a trace: its shapes, in fractions (0–1) of the picture. */
export interface TraceLayer {
  /** #rrggbb */
  color: string;
  path: VectorPath;
  /** Anchor points in `path`. */
  anchors: number;
  /** The share (0–1) of the picture's opaque pixels that are this colour. */
  share: number;
}

export interface TraceResult {
  /** The size of the picture that was traced, px. */
  width: number;
  height: number;
  /** Bottom first: draw them in order. */
  layers: TraceLayer[];
  /** Some of the smallest shapes were left out: a colour holds at most `MAX_SUBPATHS`. */
  truncated: boolean;
}

/* -------------------------------------------------------------------------
 * Sorting pixels into colours
 * ---------------------------------------------------------------------- */

type Rgb = [number, number, number];

/** A pixel that belongs to no colour: see-through, or a colour left out. */
const NONE = 255;

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const hex2 = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
export const rgbHex = ([r, g, b]: Rgb) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** Perceptual-ish distance between two colours: green counts most, as the eye has it. */
const colorDist = (a: Rgb, b: Rgb) => 2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2;

/**
 * A palette of at most `count` colours picked from the picture: its colours
 * are gathered into a coarse histogram, and the histogram's cells clustered
 * (k-means, seeded heaviest-and-farthest first, so the result is repeatable).
 */
export const pickPalette = (img: Pixels, count: number): Rgb[] => {
  const { data } = img;
  const n = img.width * img.height;
  // 4 bits a channel: 4096 cells, each remembering how many pixels and their sum.
  const cells = new Float64Array(4096 * 4);
  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    if (data[p + 3] < 128) continue;
    const c = (((data[p] >> 4) << 8) | ((data[p + 1] >> 4) << 4) | (data[p + 2] >> 4)) * 4;
    cells[c] += 1;
    cells[c + 1] += data[p];
    cells[c + 2] += data[p + 1];
    cells[c + 3] += data[p + 2];
  }
  const bins: { w: number; c: Rgb }[] = [];
  for (let c = 0; c < 4096; c += 1) {
    const w = cells[c * 4];
    if (w > 0) bins.push({ w, c: [cells[c * 4 + 1] / w, cells[c * 4 + 2] / w, cells[c * 4 + 3] / w] });
  }
  if (!bins.length) return [];
  bins.sort((a, b) => b.w - a.w);
  const centres: Rgb[] = [[...bins[0].c]];
  const nearest = (c: Rgb) => {
    let best = 0;
    let bestD = Infinity;
    for (let k = 0; k < centres.length; k += 1) {
      const d = colorDist(c, centres[k]);
      if (d < bestD) [best, bestD] = [k, d];
    }
    return { k: best, d: bestD };
  };
  while (centres.length < count) {
    // The next colour: far from those picked so far, and common enough to matter.
    let pick = -1;
    let score = 0;
    for (let i = 0; i < bins.length; i += 1) {
      const s = nearest(bins[i].c).d * Math.sqrt(bins[i].w);
      if (s > score) [pick, score] = [i, s];
    }
    // Nothing left that differs: the picture has fewer colours than asked for.
    if (pick < 0 || nearest(bins[pick].c).d < 48) break;
    centres.push([...bins[pick].c]);
  }
  for (let round = 0; round < 12; round += 1) {
    const sums = centres.map(() => [0, 0, 0, 0]);
    for (const bin of bins) {
      const s = sums[nearest(bin.c).k];
      s[0] += bin.w;
      s[1] += bin.c[0] * bin.w;
      s[2] += bin.c[1] * bin.w;
      s[3] += bin.c[2] * bin.w;
    }
    let moved = 0;
    for (let k = 0; k < centres.length; k += 1) {
      if (!sums[k][0]) continue;
      const next: Rgb = [sums[k][1] / sums[k][0], sums[k][2] / sums[k][0], sums[k][3] / sums[k][0]];
      moved += colorDist(next, centres[k]);
      centres[k] = next;
    }
    if (moved < 0.5) break;
  }
  return centres.map((c) => [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])] as Rgb);
};

interface Sorted {
  /** A palette index per pixel, or NONE. */
  labels: Uint8Array;
  palette: Rgb[];
}

const WHITE: Rgb = [255, 255, 255];
/** Near enough to white to be the paper. */
const isWhite = (c: Rgb) => Math.min(c[0], c[1], c[2]) >= 232;

/**
 * Take out the thin seams of in-between colour that anti-aliased edges
 * leave: where red meets blue the edge pixels are purple, and a palette with
 * a purple in it would otherwise outline every such edge. A pixel in a seam —
 * its colour has no solid area nearby, and lies between the colours of two
 * solid areas that are nearby — goes to the nearer of those two. A real thin
 * line (black between red and yellow) is not between its neighbours' colours
 * and stays.
 */
const cleanSeams = (img: Pixels, { labels, palette }: Sorted) => {
  const { width: W, height: H, data } = img;
  if (palette.length < 3) return;
  // Solid: the pixel and its four neighbours are one colour.
  const solid = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      const l = labels[i];
      if (l === NONE) continue;
      if ((x > 0 && labels[i - 1] !== l) || (x < W - 1 && labels[i + 1] !== l) || (y > 0 && labels[i - W] !== l) || (y < H - 1 && labels[i + W] !== l)) continue;
      solid[i] = 1;
    }
  }
  const next = new Uint8Array(labels);
  const near: number[] = [];
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      const l = labels[i];
      if (l === NONE || solid[i]) continue;
      near.length = 0;
      let own = false;
      for (let yy = Math.max(0, y - 2); yy <= Math.min(H - 1, y + 2) && !own; yy += 1) {
        for (let xx = Math.max(0, x - 2); xx <= Math.min(W - 1, x + 2); xx += 1) {
          const j = yy * W + xx;
          if (!solid[j]) continue;
          if (labels[j] === l) {
            own = true;
            break;
          }
          if (!near.includes(labels[j])) near.push(labels[j]);
        }
      }
      if (own || near.length < 2) continue;
      const c: Rgb = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
      let best = -1;
      let bestD = 40 * 40 * 3;
      for (let a = 0; a < near.length; a += 1) {
        for (let b = a + 1; b < near.length; b += 1) {
          const A = palette[near[a]];
          const B = palette[near[b]];
          const ab: Rgb = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
          const len = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
          if (len < 1) continue;
          const t = ((c[0] - A[0]) * ab[0] + (c[1] - A[1]) * ab[1] + (c[2] - A[2]) * ab[2]) / len;
          if (t <= 0.05 || t >= 0.95) continue;
          const d = (c[0] - A[0] - ab[0] * t) ** 2 + (c[1] - A[1] - ab[1] * t) ** 2 + (c[2] - A[2] - ab[2] * t) ** 2;
          if (d < bestD) {
            bestD = d;
            best = t < 0.5 ? near[a] : near[b];
          }
        }
      }
      if (best >= 0) next[i] = best;
    }
  }
  labels.set(next);
};

/** Each pixel takes the colour most of its 3 × 3 neighbourhood has: single-pixel roughness along edges evens out. */
const majority = (labels: Uint8Array, W: number, H: number, passes: number) => {
  const counts = new Uint8Array(256);
  const seen: number[] = [];
  for (let pass = 0; pass < passes; pass += 1) {
    const src = new Uint8Array(labels);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        seen.length = 0;
        for (let yy = Math.max(0, y - 1); yy <= Math.min(H - 1, y + 1); yy += 1) {
          for (let xx = Math.max(0, x - 1); xx <= Math.min(W - 1, x + 1); xx += 1) {
            const l = src[yy * W + xx];
            if (counts[l] === 0) seen.push(l);
            counts[l] += 1;
          }
        }
        const own = src[y * W + x];
        let best = own;
        for (const l of seen) if (counts[l] > counts[best]) best = l;
        for (const l of seen) counts[l] = 0;
        labels[y * W + x] = best;
      }
    }
  }
};

/** The picture's pixels sorted into the colours these settings ask for. */
export const sortPixels = (img: Pixels, s: TraceSettings): Sorted => {
  const { width: W, height: H } = img;
  const n = W * H;
  const labels = new Uint8Array(n).fill(NONE);
  if (s.mode === "blackWhite") {
    // Softening the picture first rounds off the pixel staircase: the classic way to a tidy threshold.
    const radius = (s.smoothing / 100) * 2.4;
    const d = (radius > 0.15 ? gaussianBlur(img, radius) : img).data;
    for (let i = 0; i < n; i += 1) {
      const p = i * 4;
      if (d[p + 3] < 128) continue;
      const dark = luma(d[p], d[p + 1], d[p + 2]) < s.threshold;
      labels[i] = dark !== s.invert ? 0 : 1;
    }
    return { labels, palette: [[0, 0, 0], WHITE] };
  }
  const d = img.data;
  let palette: Rgb[];
  if (s.mode === "grayscale") {
    const levels = Math.min(TRACE_LIMITS.colors.max, Math.max(2, Math.round(s.colors)));
    palette = Array.from({ length: levels }, (_, i) => {
      const v = Math.round((i * 255) / (levels - 1));
      return [v, v, v] as Rgb;
    });
    for (let i = 0; i < n; i += 1) {
      const p = i * 4;
      if (d[p + 3] < 128) continue;
      labels[i] = Math.min(levels - 1, Math.floor((luma(d[p], d[p + 1], d[p + 2]) * levels) / 256));
    }
  } else {
    palette = pickPalette(img, Math.min(TRACE_LIMITS.colors.max, Math.max(2, Math.round(s.colors))));
    // The nearest palette colour, looked up through a 5-bit-a-channel table filled in as colours come up.
    const lut = new Int16Array(32768).fill(-1);
    for (let i = 0; i < n; i += 1) {
      const p = i * 4;
      if (d[p + 3] < 128) continue;
      const key = ((d[p] >> 3) << 10) | ((d[p + 1] >> 3) << 5) | (d[p + 2] >> 3);
      let l = lut[key];
      if (l < 0) {
        const c: Rgb = [((key >> 10) << 3) + 4, (((key >> 5) & 31) << 3) + 4, ((key & 31) << 3) + 4];
        let bestD = Infinity;
        for (let k = 0; k < palette.length; k += 1) {
          const dd = colorDist(c, palette[k]);
          if (dd < bestD) [l, bestD] = [k, dd];
        }
        lut[key] = l;
      }
      labels[i] = l;
    }
  }
  const sorted = { labels, palette };
  cleanSeams(img, sorted);
  majority(labels, W, H, Math.round((s.smoothing / 100) * 3));
  return sorted;
};

/* -------------------------------------------------------------------------
 * Outlining
 * ---------------------------------------------------------------------- */

/**
 * How far (px) the curves may stray from the pixel edge: half a pixel at
 * full detail — any closer and they would follow the pixel staircase itself —
 * and 5 px at none.
 */
export const detailTolerance = (detail: number) => 5 * 0.1 ** (Math.min(100, Math.max(0, detail)) / 100);
/** The turn (degrees) past which a point is a corner: 120° (hardly any corners) down to 20° (corners everywhere). */
export const cornerAngle = (corners: number) => 120 * (20 / 120) ** (Math.min(100, Math.max(0, corners)) / 100);

/**
 * The points an outline is fitted through, from the corners of its pixel
 * edge. The edge is a staircase, and its corners stand up to half a pixel off
 * the line the picture's shape really follows — close enough for a curve
 * fitted tightly to chase the steps. The middle of each step lies almost on
 * that line, so each run of the edge gives its middle (a long run, two more
 * points near its ends, to hold a straight side straight). A corner of the
 * picture itself — where two runs of two pixels or more meet, which a
 * slanted or curved edge never has — is kept exactly.
 */
export const edgeSamples = (loop: { x: number; y: number }[]): { x: number; y: number }[] => {
  const n = loop.length;
  const run = loop.map((a, i) => {
    const b = loop[(i + 1) % n];
    return Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
  });
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = loop[i];
    const b = loop[(i + 1) % n];
    const L = run[i];
    if (L >= 2 && run[(i - 1 + n) % n] >= 2) pts.push(a);
    const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    if (L >= 6) {
      const e = Math.min(2, L / 4) / L;
      pts.push(at(e), at(0.5), at(1 - e));
    } else pts.push(at(0.5));
  }
  return pts;
};

const offLine = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return len < 1e-9 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len;
};

/**
 * Tidy a fitted outline (in pixels): a segment that bends less than `slack`
 * is made a plain straight side, and an anchor standing on a straight side
 * between two others is taken out. A square comes out as four corner points,
 * as one drawn by hand would be.
 */
export const tidy = (sp: Subpath, slack: number): Subpath => {
  let pts = sp.points.map((p) => ({ ...p }));
  const count = () => (sp.closed ? pts.length : pts.length - 1);
  // Straight sides lose their handles.
  for (let i = 0; i < count(); i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    // Barely off the line, and barely turned from it: a facet of a circle is short of the first too, but not the second.
    const flat = (h: { x: number; y: number } | undefined, from: { x: number; y: number }) => {
      if (!h) return true;
      const off = offLine(h, a, b);
      return off <= slack && off <= 0.07 * Math.hypot(h.x - from.x, h.y - from.y);
    };
    if (flat(a.out, a) && flat(b.in, b)) {
      delete a.out;
      delete b.in;
    }
  }
  // A handle several times longer than the side it bends makes a loop no picture has: it is drawn in to a third of the side.
  for (let i = 0; i < count(); i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    const rein = (h: { x: number; y: number } | undefined, from: { x: number; y: number }) => {
      if (!h) return h;
      const len = Math.hypot(h.x - from.x, h.y - from.y);
      if (len <= chord * 3 || len < 1e-9) return h;
      const k = chord / 3 / len;
      return { x: from.x + (h.x - from.x) * k, y: from.y + (h.y - from.y) * k };
    };
    if (a.out) a.out = rein(a.out, a);
    if (b.in) b.in = rein(b.in, b);
  }
  for (const p of pts) if (!(p.in && p.out)) delete p.smooth;
  // An anchor with no handles, on the line between its neighbours, holds nothing.
  for (let again = true; again && pts.length > 3; ) {
    again = false;
    for (let i = 0; i < pts.length && pts.length > 3; i += 1) {
      const p = pts[i];
      const a = pts[(i - 1 + pts.length) % pts.length];
      const b = pts[(i + 1) % pts.length];
      if (p.in || p.out || a.out || b.in) continue;
      if (!sp.closed && (i === 0 || i === pts.length - 1)) continue;
      // Between them, not beyond either.
      const along = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
      if (along <= 0 || along >= (b.x - a.x) ** 2 + (b.y - a.y) ** 2) continue;
      if (offLine(p, a, b) > slack) continue;
      pts = pts.filter((_, j) => j !== i);
      again = true;
      i -= 1;
    }
  }
  return { ...sp, points: pts };
};

const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** A component in picture pixels as one in fractions of the picture, rounded so a saved design stays small. */
const toFractions = (sp: Subpath, W: number, H: number): Subpath => {
  const f = (p: { x: number; y: number }) => ({ x: round5(p.x / W), y: round5(p.y / H) });
  return {
    ...sp,
    points: sp.points.map((p) => ({ ...p, ...f(p), ...(p.in ? { in: f(p.in) } : {}), ...(p.out ? { out: f(p.out) } : {}) })),
  };
};

/**
 * Stacking: grow colour `r`'s area (`mask`, 255 where it is) under the
 * colours that lie above it, so no gap can show between them.
 *
 * - An area of higher colours that `r` surrounds on every side is filled in
 *   whole: the paper under a logo is one plain shape, not a sheet with the
 *   logo cut out of it.
 * - Elsewhere `r` reaches one pixel under a higher neighbour: enough to hide
 *   the hairline two independently fitted outlines would leave.
 *
 * `scratch` is working room, one entry per pixel.
 */
const stackUnder = (ranks: Int16Array, W: number, H: number, r: number, mask: Uint8ClampedArray, scratch: Int32Array) => {
  const n = W * H;
  // Areas of higher colours, numbered from 1 as they are found; 0 = not one.
  scratch.fill(0);
  const enclosed: boolean[] = [false];
  const stack: number[] = [];
  for (let start = 0; start < n; start += 1) {
    if (ranks[start] <= r || scratch[start]) continue;
    const id = enclosed.length;
    let inside = true;
    scratch[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop() as number;
      const x = i % W;
      const y = (i - x) / W;
      // At the picture's edge nothing surrounds it.
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) inside = false;
      const visit = (j: number) => {
        if (ranks[j] > r) {
          if (!scratch[j]) {
            scratch[j] = id;
            stack.push(j);
          }
        } else if (ranks[j] !== r) inside = false; // a lower colour, or nothing at all, shows here
      };
      if (x > 0) visit(i - 1);
      if (x < W - 1) visit(i + 1);
      if (y > 0) visit(i - W);
      if (y < H - 1) visit(i + W);
    }
    enclosed.push(inside);
  }
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      const id = scratch[i];
      if (!id) continue;
      if (enclosed[id]) {
        mask[i] = 255;
        continue;
      }
      let touches = false;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(H - 1, y + 1) && !touches; yy += 1) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(W - 1, x + 1); xx += 1) {
          if (ranks[yy * W + xx] === r) {
            touches = true;
            break;
          }
        }
      }
      if (touches) mask[i] = 255;
    }
  }
};

/**
 * Trace a picture. Nothing in it that is see-through is traced; a picture
 * with nothing to trace gives no layers.
 */
export const traceImage = (img: Pixels, settings: TraceSettings): TraceResult => {
  const { width: W, height: H } = img;
  const s = sanitizeTrace(settings);
  const { labels, palette } = sortPixels(img, s);
  const n = W * H;

  // White left out is like see-through: nothing lies under it either.
  const dropped = palette.map((c) => s.ignoreWhite && isWhite(c));
  const counts = new Float64Array(palette.length);
  let opaque = 0;
  for (let i = 0; i < n; i += 1) {
    const l = labels[i];
    if (l === NONE) continue;
    opaque += 1;
    if (dropped[l]) labels[i] = NONE;
    else counts[l] += 1;
  }

  // Largest first: it lies at the bottom.
  const order = palette.map((_, k) => k).filter((k) => counts[k] > 0).sort((a, b) => counts[b] - counts[a]);
  const rank = new Int16Array(256).fill(-1);
  order.forEach((k, r) => (rank[k] = r));

  const tolerance = detailTolerance(s.detail);
  const angle = cornerAngle(s.corners);
  const minArea = Math.max(1, s.noise);

  const layers: TraceLayer[] = [];
  let truncated = false;
  const ranks = new Int16Array(n);
  for (let i = 0; i < n; i += 1) ranks[i] = rank[labels[i]];
  const mask = new Uint8ClampedArray(n);
  const scratch = new Int32Array(n);
  order.forEach((k, r) => {
    for (let i = 0; i < n; i += 1) mask[i] = ranks[i] === r ? 255 : 0;
    if (s.stacked) stackUnder(ranks, W, H, r, mask, scratch);
    const loops = outlineLoops({ width: W, height: H, pxPerMm: 1, data: mask }, 127);
    // A corner is a turn seen over several pixels: over fewer, every step of the pixel edge looks like one.
    let traced = loopsToSubpaths(loops, { tolerance, cornerAngle: angle, minArea, cornerSpan: Math.max(5, tolerance * 3), simplify: Math.max(0.3, tolerance * 0.3), sample: edgeSamples, tangentSpan: Math.max(6, tolerance * 4), lineSlack: Math.max(0.6, tolerance * 0.75), spacing: Math.max(1.5, tolerance * 1.5) });
    if (traced.length > MAX_SUBPATHS) {
      traced = traced.slice(0, MAX_SUBPATHS);
      truncated = true;
    }
    if (!traced.length) return;
    const subpaths = traced.map(({ sp }) => toFractions(tidy(sp, Math.max(0.5, tolerance * 0.6)), W, H));
    layers.push({
      color: rgbHex(palette[k]),
      path: { subpaths },
      anchors: subpaths.reduce((sum, sp) => sum + sp.points.length, 0),
      share: opaque ? counts[k] / opaque : 0,
    });
  });
  return { width: W, height: H, layers, truncated };
};

/* -------------------------------------------------------------------------
 * Presets
 * ---------------------------------------------------------------------- */

export interface TracePreset {
  id: string;
  settings: Partial<TraceSettings>;
}

/** Starting points for the usual jobs; the names are in the dialog. */
export const TRACE_PRESETS: TracePreset[] = [
  { id: "logo", settings: { mode: "blackWhite", threshold: 128, invert: false, detail: 60, smoothing: 30, corners: 50, noise: 16, ignoreWhite: true } },
  { id: "lineArt", settings: { mode: "blackWhite", threshold: 170, invert: false, detail: 80, smoothing: 15, corners: 60, noise: 4, ignoreWhite: true } },
  { id: "silhouette", settings: { mode: "blackWhite", threshold: 128, invert: false, detail: 35, smoothing: 60, corners: 35, noise: 80, ignoreWhite: true } },
  { id: "colors3", settings: { mode: "color", colors: 3, detail: 60, smoothing: 30, corners: 50, noise: 16, ignoreWhite: false, stacked: true } },
  { id: "colors6", settings: { mode: "color", colors: 6, detail: 60, smoothing: 30, corners: 50, noise: 16, ignoreWhite: false, stacked: true } },
  { id: "colors16", settings: { mode: "color", colors: 16, detail: 75, smoothing: 20, corners: 50, noise: 8, ignoreWhite: false, stacked: true } },
  { id: "grays", settings: { mode: "grayscale", colors: 5, detail: 60, smoothing: 30, corners: 50, noise: 16, ignoreWhite: false, stacked: true } },
];
