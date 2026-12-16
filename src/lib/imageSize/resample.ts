/**
 * Resampling pixels to a new size, with a choice of filter.
 *
 * Separable: rows first, then columns, each a 1-D convolution whose weights
 * are worked out once per output column (or row). When shrinking, a filter
 * is stretched to cover every source pixel that falls into an output pixel,
 * so detail averages out instead of aliasing (moiré on fine patterns, broken
 * hairlines); when enlarging it is used as it is. Weights near the edge are
 * renormalised over the pixels that exist, so edges don't darken.
 *
 * Colours are premultiplied by alpha while they are mixed, so a soft edge
 * against transparency keeps its colour instead of picking up a dark fringe
 * from the invisible black beside it.
 *
 * Pure: no canvas, so it runs in a worker and in tests alike.
 */
import type { Pixels } from "../filters/noise";
import { tr } from "../../i18n";

export type ResampleMethod =
  | "automatic"
  | "preserve-details"
  | "bicubic-smoother"
  | "bicubic-sharper"
  | "bicubic"
  | "bilinear"
  | "nearest";

export const RESAMPLE_METHODS: { value: ResampleMethod; label: string; hint: string }[] = [
  { value: "automatic", get label() { return tr("imageSize.methodAutomatic"); }, get hint() { return tr("imageSize.methodAutomaticHint"); } },
  { value: "preserve-details", get label() { return tr("imageSize.methodPreserveDetails"); }, get hint() { return tr("imageSize.methodPreserveDetailsHint"); } },
  { value: "bicubic-smoother", get label() { return tr("imageSize.methodBicubicSmoother"); }, get hint() { return tr("imageSize.methodBicubicSmootherHint"); } },
  { value: "bicubic-sharper", get label() { return tr("imageSize.methodBicubicSharper"); }, get hint() { return tr("imageSize.methodBicubicSharperHint"); } },
  { value: "bicubic", get label() { return tr("imageSize.methodBicubic"); }, get hint() { return tr("imageSize.methodBicubicHint"); } },
  { value: "bilinear", get label() { return tr("imageSize.methodBilinear"); }, get hint() { return tr("imageSize.methodBilinearHint"); } },
  { value: "nearest", get label() { return tr("imageSize.methodNearest"); }, get hint() { return tr("imageSize.methodNearestHint"); } },
];

/** A reconstruction filter: its weight at distance x (in source pixels, unstretched) and how far it reaches. */
interface Kernel {
  support: number;
  weight: (x: number) => number;
}

/** Keys' cubic convolution; a = −0.5 is Catmull-Rom, more negative is crisper. */
const keys = (a: number): Kernel => ({
  support: 2,
  weight: (x) => {
    const t = Math.abs(x);
    if (t < 1) return ((a + 2) * t - (a + 3)) * t * t + 1;
    if (t < 2) return ((a * t - 5 * a) * t + 8 * a) * t - 4 * a;
    return 0;
  },
});

/** Mitchell–Netravali, B = C = 1/3: smooth, almost no ringing. */
const mitchell = (B = 1 / 3, C = 1 / 3): Kernel => ({
  support: 2,
  weight: (x) => {
    const t = Math.abs(x);
    if (t < 1) return ((12 - 9 * B - 6 * C) * t ** 3 + (-18 + 12 * B + 6 * C) * t * t + (6 - 2 * B)) / 6;
    if (t < 2) return ((-B - 6 * C) * t ** 3 + (6 * B + 30 * C) * t * t + (-12 * B - 48 * C) * t + (8 * B + 24 * C)) / 6;
    return 0;
  },
});

const sinc = (x: number) => {
  if (x === 0) return 1;
  const p = Math.PI * x;
  return Math.sin(p) / p;
};

/** Lanczos, 3 lobes: keeps the most detail, at the cost of a little ringing beside hard edges. */
const lanczos3: Kernel = { support: 3, weight: (x) => (Math.abs(x) < 3 ? sinc(x) * sinc(x / 3) : 0) };

const triangle: Kernel = { support: 1, weight: (x) => Math.max(0, 1 - Math.abs(x)) };

/** The filter a method uses, for one axis scaled by `factor` (output ÷ input). Null: nearest neighbour. */
export const kernelFor = (method: ResampleMethod, factor: number): Kernel | null => {
  switch (method) {
    case "nearest":
      return null;
    case "bilinear":
      return triangle;
    case "bicubic":
      return keys(-0.5);
    case "bicubic-sharper":
      return keys(-0.75);
    case "bicubic-smoother":
      return mitchell();
    case "preserve-details":
      return lanczos3;
    case "automatic":
      // Enlarging: keep what detail there is. Reducing: crisp, without Lanczos' halo on hard edges.
      return factor > 1 ? lanczos3 : keys(-0.75);
  }
};

/** The method Automatic picks for this change, for the dialog to say. */
export const automaticChoice = (fx: number, fy: number): ResampleMethod =>
  fx > 1 || fy > 1 ? (fx < 1 || fy < 1 ? "automatic" : "preserve-details") : "bicubic-sharper";

interface Taps {
  /** First source index of each output pixel's window. */
  start: Int32Array;
  /** Window length of each output pixel. */
  count: Int32Array;
  /** Weights, `maxCount` per output pixel. */
  weights: Float32Array;
  maxCount: number;
}

/** The weights mapping `inSize` source pixels onto `outSize` output pixels. */
const taps = (inSize: number, outSize: number, kernel: Kernel | null): Taps => {
  const scale = inSize / outSize;
  if (!kernel) {
    // Nearest: each output pixel takes the source pixel under its centre.
    const start = new Int32Array(outSize);
    for (let i = 0; i < outSize; i += 1) start[i] = Math.min(inSize - 1, Math.floor((i + 0.5) * scale));
    return { start, count: new Int32Array(outSize).fill(1), weights: new Float32Array(outSize).fill(1), maxCount: 1 };
  }
  const stretch = Math.max(scale, 1);
  const support = kernel.support * stretch;
  const maxCount = Math.ceil(support) * 2 + 1;
  const start = new Int32Array(outSize);
  const count = new Int32Array(outSize);
  const weights = new Float32Array(outSize * maxCount);
  for (let i = 0; i < outSize; i += 1) {
    const centre = (i + 0.5) * scale;
    const lo = Math.max(0, Math.floor(centre - support + 0.5));
    const hi = Math.min(inSize, Math.floor(centre + support + 0.5));
    let sum = 0;
    const n = Math.min(hi - lo, maxCount);
    for (let k = 0; k < n; k += 1) {
      const w = kernel.weight((lo + k + 0.5 - centre) / stretch);
      weights[i * maxCount + k] = w;
      sum += w;
    }
    if (sum !== 0) for (let k = 0; k < n; k += 1) weights[i * maxCount + k] /= sum;
    start[i] = lo;
    count[i] = n;
  }
  return { start, count, weights, maxCount };
};

/** One axis: `lines` consecutive lines of `inSize` RGBA samples, each to `outSize` samples. */
const pass = (src: Float32Array, inSize: number, outSize: number, lines: number, t: Taps): Float32Array => {
  const out = new Float32Array(outSize * lines * 4);
  for (let line = 0; line < lines; line += 1) {
    for (let i = 0; i < outSize; i += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      const base = i * t.maxCount;
      const s0 = t.start[i];
      for (let k = 0; k < t.count[i]; k += 1) {
        const w = t.weights[base + k];
        const j = (line * inSize + s0 + k) * 4;
        r += src[j] * w;
        g += src[j + 1] * w;
        b += src[j + 2] * w;
        a += src[j + 3] * w;
      }
      const o = (line * outSize + i) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = a;
    }
  }
  return out;
};

/**
 * `img` resampled to `width` × `height`. Each axis may grow or shrink on its
 * own; an axis that keeps its size is left as it is.
 */
export const resample = (img: Pixels, width: number, height: number, method: ResampleMethod): Pixels => {
  const W = img.width;
  const H = img.height;
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (w === W && h === H) return { width: W, height: H, data: new Uint8ClampedArray(img.data) };

  // Premultiplied, 0–1.
  let buf = new Float32Array(W * H * 4);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    buf[i] = (d[i] / 255) * a;
    buf[i + 1] = (d[i + 1] / 255) * a;
    buf[i + 2] = (d[i + 2] / 255) * a;
    buf[i + 3] = a;
  }
  // Rows: W → w for each of H lines. Then columns: H → h for each of w lines.
  if (w !== W) buf = pass(buf, W, w, H, taps(W, w, kernelFor(method, w / W)));
  if (h !== H) {
    // The vertical pass reads column-wise; lay the rows out as lines of length H.
    const t = taps(H, h, kernelFor(method, h / H));
    const cols = new Float32Array(w * H * 4);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const from = (y * w + x) * 4;
        const to = (x * H + y) * 4;
        cols[to] = buf[from];
        cols[to + 1] = buf[from + 1];
        cols[to + 2] = buf[from + 2];
        cols[to + 3] = buf[from + 3];
      }
    }
    // Lines are columns now: sample k of line x sits at (x * H + k).
    const out = pass(cols, H, h, w, t);
    buf = new Float32Array(w * h * 4);
    for (let x = 0; x < w; x += 1) {
      for (let y = 0; y < h; y += 1) {
        const from = (x * h + y) * 4;
        const to = (y * w + x) * 4;
        buf[to] = out[from];
        buf[to + 1] = out[from + 1];
        buf[to + 2] = out[from + 2];
        buf[to + 3] = out[from + 3];
      }
    }
  }

  // Back to straight alpha, 0–255. A sharp filter overshoots: no alpha past 0–1, no colour brighter than its alpha.
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    const a = Math.min(1, Math.max(0, buf[i + 3]));
    if (a <= 0) continue;
    for (let c = 0; c < 3; c += 1) data[i + c] = Math.round((Math.min(a, Math.max(0, buf[i + c])) / a) * 255);
    data[i + 3] = Math.round(a * 255);
  }
  return { width: w, height: h, data };
};
