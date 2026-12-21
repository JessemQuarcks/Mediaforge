/**
 * What a reference image's *look* is made of, measured — the part of Style
 * Transfer that needs no AI model.
 *
 * A reference (a painting, a texture, a brand photo) is reduced to a
 * `StyleModel`:
 *
 *  - its colours as a distribution (mean and covariance), so a picture's
 *    colours can be moved onto it exactly (see engine.ts);
 *  - its palette: the few colours it is mostly made of, and how flat it is
 *    (a poster is its palette; a photograph is not);
 *  - its local contrast at three scales (crisp or soft, gritty or smooth);
 *  - its surface: the fine relief of its brush marks, grain or weave, kept
 *    as a tile to lay over a picture.
 *
 * Pure and deterministic; runs in the filter worker.
 */
import type { Pixels } from "../filters/noise";
import { fitPixels } from "../filters/blur";

/** A reference is analysed at this size (its longer side, at most). */
export const ANALYSIS_PX = 384;

/** Colours the palette holds. */
export const PALETTE_SIZE = 5;

export type Rgb = [number, number, number];

export interface StyleModel {
  /** Mean colour, 0–1. */
  mean: Rgb;
  /** Colour covariance, row-major 3×3. */
  cov: number[];
  /** The colours it is mostly made of, most used first. */
  palette: { color: Rgb; weight: number }[];
  /** 0–1: how completely the palette accounts for the reference (1 = flat colour, like a poster). */
  flatness: number;
  /** Luminance contrast (rms) in three bands, fine to coarse. */
  bands: [number, number, number];
  /** The surface relief: relative luminance contrast, zero-mean, `tileWidth` × `tileHeight`. It repeats without a seam. */
  tile: Float32Array;
  tileWidth: number;
  tileHeight: number;
  /** Where the sliders start for this reference, 0–100. */
  suggest: { simplify: number; texture: number };
}

export const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/* ---------- planes ---------- */

/** A box mean of radius `r` (window 2r + 1), edges repeated. In place is fine: returns a new plane. */
export const boxPlane = (src: Float32Array, w: number, h: number, r: number): Float32Array => {
  if (r <= 0) return src;
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const inv = 1 / (2 * r + 1);
  // Along the rows: a running sum, the edge sample repeated beyond the ends.
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    const first = src[row];
    const last = src[row + w - 1];
    let sum = first * (r + 1);
    for (let k = 1; k <= r; k += 1) sum += k < w ? src[row + k] : last;
    for (let x = 0; x < w; x += 1) {
      tmp[row + x] = sum * inv;
      const add = x + r + 1;
      const drop = x - r;
      sum += (add < w ? src[row + add] : last) - (drop >= 0 ? src[row + drop] : first);
    }
  }
  // Down the columns, a row at a time (one running sum per column), so memory is read in order.
  const sums = new Float32Array(w);
  for (let x = 0; x < w; x += 1) sums[x] = tmp[x] * (r + 1);
  for (let k = 1; k <= r; k += 1) {
    const row = Math.min(h - 1, k) * w;
    for (let x = 0; x < w; x += 1) sums[x] += tmp[row + x];
  }
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    const add = Math.min(h - 1, y + r + 1) * w;
    const drop = Math.max(0, y - r) * w;
    for (let x = 0; x < w; x += 1) {
      out[row + x] = sums[x] * inv;
      sums[x] += tmp[add + x] - tmp[drop + x];
    }
  }
  return out;
};

/** A Gaussian blur of standard deviation `sigma`, as three box blurs. */
export const gaussPlane = (src: Float32Array, w: number, h: number, sigma: number): Float32Array => {
  if (sigma < 0.3) return src;
  // Three boxes of radius r have a variance of r(r + 1): the r that comes nearest sigma².
  const r = Math.max(1, Math.round((Math.sqrt(1 + 4 * sigma * sigma) - 1) / 2));
  return boxPlane(boxPlane(boxPlane(src, w, h, r), w, h, r), w, h, r);
};

/**
 * A plane with its fine detail smoothed away and its edges kept where they
 * are (a soft Kuwahara filter: each point takes the calmest of the four
 * neighbourhoods around it). What is left when this is taken from the plane
 * is its texture alone, without the outlines of its shapes.
 */
export const calmPlane = (src: Float32Array, w: number, h: number, radius: number): Float32Array => {
  const sq = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 1) sq[i] = src[i] * src[i];
  const mean = boxPlane(src, w, h, radius);
  const mean2 = boxPlane(sq, w, h, radius);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      let weight = 0;
      for (let q = 0; q < 4; q += 1) {
        const k = Math.min(h - 1, Math.max(0, y + (q & 2 ? radius : -radius))) * w + Math.min(w - 1, Math.max(0, x + (q & 1 ? radius : -radius)));
        const v = Math.max(0, mean2[k] - mean[k] * mean[k]) + 2e-5;
        const wt = 1 / (v * v * v * v);
        sum += mean[k] * wt;
        weight += wt;
      }
      out[y * w + x] = sum / weight;
    }
  }
  return out;
};

/** Bilinear sample of a plane at (x, y) in its own pixels, edges repeated. */
export const samplePlane = (p: Float32Array, w: number, h: number, x: number, y: number): number => {
  const fx = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
  const fy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const tx = fx - x0;
  const ty = fy - y0;
  const a = p[y0 * w + x0] * (1 - tx) + p[y0 * w + x1] * tx;
  const b = p[y1 * w + x0] * (1 - tx) + p[y1 * w + x1] * tx;
  return a * (1 - ty) + b * ty;
};

/* ---------- 3 × 3 symmetric matrices ---------- */

/** Eigenvalues and eigenvectors (columns of `v`) of a symmetric 3×3, by Jacobi rotations. */
export const eigenSym3 = (m: number[]): { values: number[]; v: number[] } => {
  const a = [...m];
  const v = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let sweep = 0; sweep < 24; sweep += 1) {
    const off = Math.abs(a[1]) + Math.abs(a[2]) + Math.abs(a[5]);
    if (off < 1e-14) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      const apq = a[p * 3 + q];
      if (Math.abs(apq) < 1e-18) continue;
      const theta = (a[q * 3 + q] - a[p * 3 + p]) / (2 * apq);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k += 1) {
        const akp = a[k * 3 + p];
        const akq = a[k * 3 + q];
        a[k * 3 + p] = c * akp - s * akq;
        a[k * 3 + q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k += 1) {
        const apk = a[p * 3 + k];
        const aqk = a[q * 3 + k];
        a[p * 3 + k] = c * apk - s * aqk;
        a[q * 3 + k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k += 1) {
        const vkp = v[k * 3 + p];
        const vkq = v[k * 3 + q];
        v[k * 3 + p] = c * vkp - s * vkq;
        v[k * 3 + q] = s * vkp + c * vkq;
      }
    }
  }
  return { values: [a[0], a[4], a[8]], v };
};

/** f applied to a symmetric matrix through its eigenvalues. */
export const mapSym3 = (m: number[], f: (eigenvalue: number) => number): number[] => {
  const { values, v } = eigenSym3(m);
  const d = values.map(f);
  const out = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) for (let k = 0; k < 3; k += 1) out[i * 3 + j] += v[i * 3 + k] * d[k] * v[j * 3 + k];
  return out;
};

export const mul3 = (a: number[], b: number[]): number[] => {
  const out = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) for (let k = 0; k < 3; k += 1) out[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return out;
};

/* ---------- statistics ---------- */

export interface ColourStats {
  mean: Rgb;
  cov: number[];
  /** Samples counted (by weight). */
  n: number;
}

/** Mean and covariance of a picture's colours (0–1), weighted by alpha, from at most ~40 000 samples. */
export const colourStats = (img: Pixels): ColourStats => {
  const { width: w, height: h, data: d } = img;
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 40000)));
  let n = 0;
  const s = [0, 0, 0];
  const ss = new Array<number>(9).fill(0);
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const a = d[i + 3] / 255;
      if (a < 0.02) continue;
      const c = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255];
      n += a;
      for (let p = 0; p < 3; p += 1) {
        s[p] += c[p] * a;
        for (let q = 0; q < 3; q += 1) ss[p * 3 + q] += c[p] * c[q] * a;
      }
    }
  }
  if (n < 1e-6) return { mean: [0.5, 0.5, 0.5], cov: [0, 0, 0, 0, 0, 0, 0, 0, 0], n: 0 };
  const mean: Rgb = [s[0] / n, s[1] / n, s[2] / n];
  return { mean, cov: ss.map((v, k) => v / n - mean[Math.floor(k / 3)] * mean[k % 3]), n };
};

/** Luminance (0–1) of a picture as a plane, and its alpha as 0–1 weights. */
export const lumaPlane = (img: Pixels): { l: Float32Array; a: Float32Array } => {
  const n = img.width * img.height;
  const l = new Float32Array(n);
  const a = new Float32Array(n);
  const d = img.data;
  for (let i = 0; i < n; i += 1) {
    l[i] = luma(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) / 255;
    a[i] = d[i * 4 + 3] / 255;
  }
  return { l, a };
};

/** The blur radii (σ, px) of the three contrast bands for a picture whose longer side is `side` px. */
export const bandSigmas = (side: number): [number, number, number] => {
  const k = Math.max(0.35, side / ANALYSIS_PX);
  return [1 * k, 2.5 * k, 6 * k];
};

export interface Bands {
  /** The luminance blurred at each band's σ. */
  blurred: [Float32Array, Float32Array, Float32Array];
  /** Contrast (rms, weighted by alpha) between the levels: L−G1, G1−G2, G2−G3. */
  rms: [number, number, number];
}

export const bandsOf = (l: Float32Array, a: Float32Array, w: number, h: number): Bands => {
  const [s1, s2, s3] = bandSigmas(Math.max(w, h));
  const g1 = gaussPlane(l, w, h, s1);
  const g2 = gaussPlane(l, w, h, s2);
  const g3 = gaussPlane(l, w, h, s3);
  const rms = (p: Float32Array, q: Float32Array) => {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < p.length; i += 1) {
      const d = p[i] - q[i];
      sum += d * d * a[i];
      n += a[i];
    }
    return n > 0 ? Math.sqrt(sum / n) : 0;
  };
  return { blurred: [g1, g2, g3], rms: [rms(l, g1), rms(g1, g2), rms(g2, g3)] };
};

/* ---------- palette ---------- */

/** The few colours a picture is mostly made of (k-means, seeded from its brightness order), and how flat it is. */
export const paletteOf = (img: Pixels, k = PALETTE_SIZE): { palette: StyleModel["palette"]; flatness: number } => {
  const { width: w, height: h, data: d } = img;
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 12000)));
  const pts: number[][] = [];
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const i = (y * w + x) * 4;
    if (d[i + 3] >= 128) pts.push([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]);
  }
  if (!pts.length) return { palette: [{ color: [0.5, 0.5, 0.5], weight: 1 }], flatness: 0 };
  const sorted = [...pts].sort((p, q) => luma(p[0], p[1], p[2]) - luma(q[0], q[1], q[2]));
  let centres = Array.from({ length: k }, (_, i) => [...sorted[Math.floor(((i + 0.5) / k) * sorted.length)]]);
  const label = new Int32Array(pts.length);
  for (let it = 0; it < 12; it += 1) {
    const sum = centres.map(() => [0, 0, 0, 0]);
    for (let p = 0; p < pts.length; p += 1) {
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < k; c += 1) {
        const dd = (pts[p][0] - centres[c][0]) ** 2 + (pts[p][1] - centres[c][1]) ** 2 + (pts[p][2] - centres[c][2]) ** 2;
        if (dd < bd) {
          bd = dd;
          best = c;
        }
      }
      label[p] = best;
      sum[best][0] += pts[p][0];
      sum[best][1] += pts[p][1];
      sum[best][2] += pts[p][2];
      sum[best][3] += 1;
    }
    centres = centres.map((c, i) => (sum[i][3] ? [sum[i][0] / sum[i][3], sum[i][1] / sum[i][3], sum[i][2] / sum[i][3]] : c));
  }
  const counts = new Array<number>(k).fill(0);
  let within = 0;
  const mean = [0, 0, 0];
  for (let p = 0; p < pts.length; p += 1) {
    const c = centres[label[p]];
    counts[label[p]] += 1;
    within += (pts[p][0] - c[0]) ** 2 + (pts[p][1] - c[1]) ** 2 + (pts[p][2] - c[2]) ** 2;
    for (let j = 0; j < 3; j += 1) mean[j] += pts[p][j] / pts.length;
  }
  let total = 0;
  for (const p of pts) total += (p[0] - mean[0]) ** 2 + (p[1] - mean[1]) ** 2 + (p[2] - mean[2]) ** 2;
  // What the palette leaves unexplained: next to nothing for flat artwork, a tenth and more for photographs.
  const residual = total > 1e-9 ? within / total : 0;
  const flatness = Math.min(1, Math.max(0, (0.1 - residual) / 0.08));
  const palette = centres
    .map((c, i) => ({ color: [c[0], c[1], c[2]] as Rgb, weight: counts[i] / pts.length }))
    .filter((p) => p.weight > 0.01)
    .sort((p, q) => q.weight - p.weight);
  return { palette, flatness };
};

/**
 * A plane made to repeat without a seam: a band along its right and bottom
 * edges is cross-faded into its left and top, and cut off. The result is
 * smaller by the band, and its last column and row run on into its first.
 * (Mirroring would be seamless too, but shows as symmetry in brush marks.)
 */
export const seamless = (src: Float32Array, w: number, h: number, band = 0.15): { data: Float32Array; width: number; height: number } => {
  const bx = Math.min(Math.floor(w / 2), Math.max(1, Math.round(w * band)));
  const by = Math.min(Math.floor(h / 2), Math.max(1, Math.round(h * band)));
  const pw = w - bx;
  const ph = h - by;
  if (pw < 2 || ph < 2) return { data: src, width: w, height: h };
  // Two unrelated textures mixed half and half are calmer than either: the mix is scaled back up to their level.
  const mix = (a: number, b: number, t: number) => (a * t + b * (1 - t)) / Math.sqrt(t * t + (1 - t) * (1 - t));
  const across = new Float32Array(pw * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < pw; x += 1) across[y * pw + x] = x < bx ? mix(src[y * w + x], src[y * w + x + pw], x / bx) : src[y * w + x];
  const out = new Float32Array(pw * ph);
  for (let y = 0; y < ph; y += 1) for (let x = 0; x < pw; x += 1) out[y * pw + x] = y < by ? mix(across[y * pw + x], across[(y + ph) * pw + x], y / by) : across[y * pw + x];
  return { data: out, width: pw, height: ph };
};

/* ---------- the model ---------- */

/** Everything Style Transfer's built-in engine needs to know about a reference. */
export const analyseStyle = (reference: Pixels): StyleModel => {
  const ref = fitPixels(reference, ANALYSIS_PX).img;
  const { width: w, height: h } = ref;
  const stats = colourStats(ref);
  const { palette, flatness } = paletteOf(ref);
  const { l, a } = lumaPlane(ref);
  const bands = bandsOf(l, a, w, h);

  // The surface: what stands out from its surroundings, relative to how bright they are. The
  // surroundings keep the edges of the reference's own shapes, so only its marks come along —
  // not a ghost of what it shows.
  const base = calmPlane(l, w, h, Math.max(2, Math.round(Math.max(w, h) / 128)));
  const tile = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0; i < tile.length; i += 1) {
    tile[i] = (l[i] - base[i]) / (base[i] + 0.15);
    sum += tile[i] * tile[i];
  }
  const tileRms = Math.sqrt(sum / Math.max(1, tile.length));
  const clip = Math.max(1e-4, 2.5 * tileRms);
  let mean = 0;
  for (let i = 0; i < tile.length; i += 1) {
    tile[i] = clip * Math.tanh(tile[i] / clip);
    mean += tile[i] / tile.length;
  }
  for (let i = 0; i < tile.length; i += 1) tile[i] -= mean;
  const repeating = seamless(tile, w, h);
  // Lightening as much as it darkens: laid on a picture, it leaves the picture's brightness where it was.
  let level = 0;
  for (let i = 0; i < repeating.data.length; i += 1) level += repeating.data[i] / repeating.data.length;
  for (let i = 0; i < repeating.data.length; i += 1) repeating.data[i] -= level;

  // Brush-like or flat artwork has still areas between its edges: most gradients are next to
  // nothing and a few are large. Photographs and fine textures spread theirs evenly.
  const grads: number[] = [];
  const g1 = bands.blurred[0];
  for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x += 2) {
    grads.push(Math.hypot(g1[y * w + x + 1] - g1[y * w + x - 1], g1[(y + 1) * w + x] - g1[(y - 1) * w + x]));
  }
  grads.sort((p, q) => p - q);
  const gMean = grads.reduce((s, v) => s + v, 0) / Math.max(1, grads.length);
  const gMedian = grads.length ? grads[Math.floor(grads.length / 2)] : 0;
  const still = gMean > 1e-5 ? Math.min(1, Math.max(0, 1 - gMedian / gMean / 0.7)) : 0;

  return {
    mean: stats.mean,
    cov: stats.cov,
    palette,
    flatness,
    bands: bands.rms,
    tile: repeating.data,
    tileWidth: repeating.width,
    tileHeight: repeating.height,
    suggest: {
      simplify: Math.round(Math.max(still, flatness) * 80),
      texture: Math.round(Math.min(90, Math.max(20, (tileRms / 0.09) * 60))),
    },
  };
};
