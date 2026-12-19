/**
 * Finding the same spots in overlapping photos: corners picked out at a few
 * scales, each described by the small patch of picture around it — turned
 * to its own gradient and evened out for brightness and contrast, so a
 * photo taken a little turned, or brighter, still matches (Brown, Szeliski
 * and Winder's "multi-scale oriented patches", the features panorama
 * stitchers were built on). Pure: tested on pictures made in the test.
 */
import type { Match, Point } from "./geometry";
import { reportProgress } from "../jobs/progress";

export interface Gray {
  width: number;
  height: number;
  data: Float32Array;
}

export interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Features {
  /** Where each feature is, in the photo's own pixels. */
  points: Point[];
  /** 64 numbers per feature, one after another. */
  descriptors: Float32Array;
}

/** Features are found on the photo shrunk to at most this many px along its longer side. */
export const WORK_PX = 800;
/** At most this many features are kept per photo, spread over it. */
export const MAX_FEATURES = 700;
const DESCRIPTOR = 64;
/** A corner must be at least this strong (det / trace of the structure tensor, with brightness evened out to a spread of 50). */
const MIN_RESPONSE = 10;
/** Pixels clear of each edge at a level, for most of the patch to be inside the photo. */
const MARGIN = 16;

/** Brightness 0–255, the way the eye weighs the channels. */
export const toGray = (img: Rgba): Gray => {
  const n = img.width * img.height;
  const out = new Float32Array(n);
  const d = img.data;
  for (let i = 0; i < n; i += 1) out[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return { width: img.width, height: img.height, data: out };
};

/** Shrunk by a whole or fractional factor, each output pixel the mean of the box it covers. */
export const shrinkGray = (src: Gray, width: number, height: number): Gray => {
  if (width === src.width && height === src.height) return src;
  const out = new Float32Array(width * height);
  const sx = src.width / width;
  const sy = src.height / height;
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(src.height, Math.floor((y + 1) * sy)));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(src.width, Math.floor((x + 1) * sx)));
      let s = 0;
      for (let yy = y0; yy < y1; yy += 1) for (let xx = x0; xx < x1; xx += 1) s += src.data[yy * src.width + xx];
      out[y * width + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return { width, height, data: out };
};

/** A Gaussian blur, done as two passes, edges extended. */
export const blurGray = (src: Gray, sigma: number): Gray => {
  if (sigma <= 0) return src;
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(r * 2 + 1);
  let sum = 0;
  for (let i = -r; i <= r; i += 1) sum += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i += 1) k[i] /= sum;
  const { width: w, height: h } = src;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      let s = 0;
      for (let i = -r; i <= r; i += 1) {
        const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i;
        s += src.data[row + xx] * k[i + r];
      }
      tmp[row + x] = s;
    }
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let s = 0;
      for (let i = -r; i <= r; i += 1) {
        const yy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i;
        s += tmp[yy * w + x] * k[i + r];
      }
      out[y * w + x] = s;
    }
  }
  return { width: w, height: h, data: out };
};

const gradients = (g: Gray) => {
  const { width: w, height: h, data } = g;
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const up = (y > 0 ? y - 1 : y) * w;
    const down = (y < h - 1 ? y + 1 : y) * w;
    for (let x = 0; x < w; x += 1) {
      const l = x > 0 ? x - 1 : x;
      const r = x < w - 1 ? x + 1 : x;
      gx[y * w + x] = (data[y * w + r] - data[y * w + l]) / 2;
      gy[y * w + x] = (data[down + x] - data[up + x]) / 2;
    }
  }
  return { gx: { width: w, height: h, data: gx }, gy: { width: w, height: h, data: gy } };
};

/** The picture at (x, y), between pixels by bilinear interpolation, edges extended. */
const sample = (g: Gray, x: number, y: number): number => {
  const { width: w, height: h, data } = g;
  const cx = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
  const cy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const fx = cx - x0;
  const fy = cy - y0;
  const a = data[y0 * w + x0] + (data[y0 * w + x1] - data[y0 * w + x0]) * fx;
  const b = data[y1 * w + x0] + (data[y1 * w + x1] - data[y1 * w + x0]) * fx;
  return a + (b - a) * fy;
};

interface Candidate {
  /** In the shrunk photo's pixels. */
  x: number;
  y: number;
  response: number;
  level: number;
  angle: number;
}

/** One pyramid level's corners: local maxima of the Harris (harmonic mean) response. */
const levelCorners = (level: Gray, index: number, scale: number, out: Candidate[]) => {
  const smooth = blurGray(level, 1);
  const { gx, gy } = gradients(smooth);
  const { width: w, height: h } = level;
  const n = w * h;
  const xx = new Float32Array(n);
  const yy = new Float32Array(n);
  const xy = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    xx[i] = gx.data[i] * gx.data[i];
    yy[i] = gy.data[i] * gy.data[i];
    xy[i] = gx.data[i] * gy.data[i];
  }
  const sxx = blurGray({ width: w, height: h, data: xx }, 1.5).data;
  const syy = blurGray({ width: w, height: h, data: yy }, 1.5).data;
  const sxy = blurGray({ width: w, height: h, data: xy }, 1.5).data;
  const f = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const tr = sxx[i] + syy[i];
    f[i] = tr > 1e-6 ? (sxx[i] * syy[i] - sxy[i] * sxy[i]) / tr : 0;
  }
  // Which way each corner faces: its gradient, blurred wide.
  const broad = gradients(blurGray(level, 4.5));
  // The patch reaches about this far either side, at the level's own scale.
  const m = MARGIN + 1;
  for (let y = m; y < h - m; y += 1) {
    for (let x = m; x < w - m; x += 1) {
      const i = y * w + x;
      const v = f[i];
      if (v < MIN_RESPONSE) continue;
      if (v <= f[i - 1] || v <= f[i + 1] || v <= f[i - w] || v <= f[i + w] || v <= f[i - w - 1] || v <= f[i - w + 1] || v <= f[i + w - 1] || v <= f[i + w + 1]) continue;
      // Where between the pixels the peak is: a parabola through each pair of neighbours.
      const dx = f[i - 1] - 2 * v + f[i + 1];
      const dy = f[i - w] - 2 * v + f[i + w];
      const ox = dx < 0 ? Math.max(-0.5, Math.min(0.5, (f[i - 1] - f[i + 1]) / (2 * dx))) : 0;
      const oy = dy < 0 ? Math.max(-0.5, Math.min(0.5, (f[i - w] - f[i + w]) / (2 * dy))) : 0;
      out.push({
        x: (x + ox + 0.5) * scale - 0.5,
        y: (y + oy + 0.5) * scale - 0.5,
        response: v,
        level: index,
        angle: Math.atan2(broad.gy.data[i], broad.gx.data[i]),
      });
    }
  }
};

/**
 * Keeps the strongest corners that are also spread out: each corner's reach
 * is how far it is from one clearly stronger, and those reaching furthest
 * are kept (adaptive non-maximal suppression).
 */
const spreadOut = (candidates: Candidate[], keep: number): Candidate[] => {
  const sorted = candidates.sort((a, b) => b.response - a.response).slice(0, 5000);
  if (sorted.length <= keep) return sorted;
  const radius = new Float64Array(sorted.length);
  radius[0] = Infinity;
  for (let i = 1; i < sorted.length; i += 1) {
    const p = sorted[i];
    let best = Infinity;
    const limit = p.response / 0.9;
    for (let j = 0; j < i; j += 1) {
      const q = sorted[j];
      if (q.response < limit) break;
      const d = (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
      if (d < best) best = d;
    }
    radius[i] = best;
  }
  return sorted
    .map((c, i) => ({ c, r: radius[i] }))
    .sort((a, b) => b.r - a.r)
    .slice(0, keep)
    .map((e) => e.c);
};

/** A photo's features. */
export const detectFeatures = (img: Rgba, maxFeatures = MAX_FEATURES): Features => {
  const full = toGray(img);
  const shrink = Math.min(1, WORK_PX / Math.max(img.width, img.height));
  const w = Math.max(8, Math.round(img.width * shrink));
  const h = Math.max(8, Math.round(img.height * shrink));
  const work = shrinkGray(full, w, h);
  // Evened out to one contrast, so a photo taken darker yields the same corners.
  let mean = 0;
  for (let i = 0; i < work.data.length; i += 1) mean += work.data[i];
  mean /= work.data.length;
  let variance = 0;
  for (let i = 0; i < work.data.length; i += 1) variance += (work.data[i] - mean) ** 2;
  const sd = Math.sqrt(variance / work.data.length);
  if (sd > 1) {
    const k = 50 / sd;
    for (let i = 0; i < work.data.length; i += 1) work.data[i] = 128 + (work.data[i] - mean) * k;
  }
  const toPhotoX = img.width / w;
  const toPhotoY = img.height / h;

  // A few levels, each half the size of the last.
  const levels: Gray[] = [work];
  while (levels.length < 3) {
    const last = levels[levels.length - 1];
    if (Math.min(last.width, last.height) < 120) break;
    levels.push(shrinkGray(blurGray(last, 1), Math.floor(last.width / 2), Math.floor(last.height / 2)));
  }
  const candidates: Candidate[] = [];
  levels.forEach((level, i) => {
    levelCorners(level, i, work.width / level.width, candidates);
    reportProgress(((i + 1) / levels.length) * 0.6);
  });
  const chosen = spreadOut(candidates, maxFeatures);

  // Each corner's patch: 8 × 8 samples five pixels apart at its own level, turned its way, from that level blurred.
  const patches = levels.map((l) => blurGray(l, 2));
  const points: Point[] = [];
  const descriptors = new Float32Array(chosen.length * DESCRIPTOR);
  let count = 0;
  for (const c of chosen) {
    const level = patches[c.level];
    const k = level.width / work.width;
    const lx = (c.x + 0.5) * k - 0.5;
    const ly = (c.y + 0.5) * k - 0.5;
    const cos = Math.cos(c.angle);
    const sin = Math.sin(c.angle);
    const at = count * DESCRIPTOR;
    let mean = 0;
    for (let j = 0; j < 8; j += 1) {
      for (let i = 0; i < 8; i += 1) {
        const u = (i - 3.5) * 5;
        const v = (j - 3.5) * 5;
        const value = sample(level, lx + u * cos - v * sin, ly + u * sin + v * cos);
        descriptors[at + j * 8 + i] = value;
        mean += value;
      }
    }
    mean /= DESCRIPTOR;
    let variance = 0;
    for (let i = 0; i < DESCRIPTOR; i += 1) variance += (descriptors[at + i] - mean) ** 2;
    const sd = Math.sqrt(variance / DESCRIPTOR);
    // A flat patch says nothing about where it is.
    if (sd < 2) continue;
    for (let i = 0; i < DESCRIPTOR; i += 1) descriptors[at + i] = (descriptors[at + i] - mean) / sd;
    points.push({ x: (c.x + 0.5) * toPhotoX - 0.5, y: (c.y + 0.5) * toPhotoY - 0.5 });
    count += 1;
  }
  reportProgress(1);
  return { points, descriptors: descriptors.slice(0, count * DESCRIPTOR) };
};

/**
 * Each feature of `a` paired with the feature of `b` it looks most like —
 * where it looks clearly more like that one than like any other (Lowe's
 * ratio test), and no other feature of `a` claims it more strongly.
 */
export const matchFeatures = (a: Features, b: Features, ratio = 0.75): Match[] => {
  const na = a.points.length;
  const nb = b.points.length;
  if (na === 0 || nb < 2) return [];
  const r2 = ratio * ratio;
  const claim = new Map<number, { i: number; d: number }>();
  const da = a.descriptors;
  const db = b.descriptors;
  for (let i = 0; i < na; i += 1) {
    const ai = i * DESCRIPTOR;
    let best = Infinity;
    let second = Infinity;
    let bestJ = -1;
    for (let j = 0; j < nb; j += 1) {
      const bj = j * DESCRIPTOR;
      let d = 0;
      for (let k = 0; k < DESCRIPTOR; k += 1) {
        const t = da[ai + k] - db[bj + k];
        d += t * t;
        if (d >= second) break;
      }
      if (d < best) {
        second = best;
        best = d;
        bestJ = j;
      } else if (d < second) second = d;
    }
    if (bestJ < 0 || !(best < r2 * second)) continue;
    const prior = claim.get(bestJ);
    if (!prior || best < prior.d) claim.set(bestJ, { i, d: best });
  }
  const out: Match[] = [];
  for (const [j, { i }] of claim) out.push({ a: a.points[i], b: b.points[j] });
  return out;
};

/** The photo shrunk (box filter) so its longer side is at most `side` px; the same photo when it already is. */
export const fitRgba = (img: Rgba, side: number): Rgba => {
  const k = side / Math.max(img.width, img.height);
  if (k >= 1) return img;
  const width = Math.max(1, Math.round(img.width * k));
  const height = Math.max(1, Math.round(img.height * k));
  const out = new Uint8ClampedArray(width * height * 4);
  const sx = img.width / width;
  const sy = img.height / height;
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(img.height, Math.floor((y + 1) * sy)));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(img.width, Math.floor((x + 1) * sx)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let yy = y0; yy < y1; yy += 1) {
        for (let xx = x0; xx < x1; xx += 1) {
          const i = (yy * img.width + xx) * 4;
          r += img.data[i];
          g += img.data[i + 1];
          b += img.data[i + 2];
          a += img.data[i + 3];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * width + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = a / n;
    }
  }
  return { width, height, data: out };
};
