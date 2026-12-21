/**
 * Finding the sky in a photo without the AI server, and shaping a sky mask
 * however it was found.
 *
 * The built-in finder works on the photo shrunk to ANALYSIS_PX:
 *
 *  1. The sky border, column by column: the first strong edge from the top.
 *     The edge strength that counts as "strong" is the one that splits the
 *     photo into the most uniform sky and ground (Shen & Wang's energy:
 *     small, compact colour spreads on both sides).
 *  2. A colour model of each side (a Gaussian for the sky, a few for the
 *     ground) classifies every pixel, damped where there is texture.
 *  3. Only sky that reaches the top of the photo counts, and patches of sky
 *     seen through branches above the horizon; a blue car on the road below
 *     it doesn't.
 *
 * `refineMask` then lays the coarse answer onto the photo at any size with a
 * guided filter, so the edge follows leaves, rooftops and the product's
 * outline. All pure: tested as it is, and runnable in a worker.
 */
import type { Gray, Rgba } from "../panorama/features";
import { blurGray, fitRgba } from "../panorama/features";
import { guidedFilter } from "../selection/refine";

/** The built-in finder works on the photo shrunk to this along its longer side. */
export const ANALYSIS_PX = 400;

/** Below this share of the photo, there is no sky to speak of. */
export const MIN_SKY_SHARE = 0.03;

export interface SkyFound {
  /** 1 = sky, 0 = not, at the analysed size. */
  mask: Gray;
  found: boolean;
  /**
   * How many times more textured the land below the sky border is than the
   * sky above it: high for sky over land, low for a picture that is the same
   * all over (all sky, or all land). 0 when no border was found.
   */
  contrast: number;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Perceived brightness, 0–1. */
const lumaOf = (img: Rgba): Gray => {
  const data = new Float32Array(img.width * img.height);
  const d = img.data;
  for (let i = 0; i < data.length; i += 1) data[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255;
  return { width: img.width, height: img.height, data };
};

/** Sobel edge strength of a lightly blurred plane, roughly 0–1. */
const edgeStrength = (plane: Gray): Float32Array => {
  const { width: w, height: h } = plane;
  const s = blurGray(plane, 1).data;
  const out = new Float32Array(w * h);
  const at = (x: number, y: number) => s[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      out[y * w + x] = Math.hypot(gx, gy) / 4;
    }
  }
  return out;
};

/** Per column, the first row whose edge strength passes `t` (height when none does). */
const borderAt = (edges: Float32Array, w: number, h: number, t: number): Int32Array => {
  const b = new Int32Array(w).fill(h);
  for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < h; y += 1) {
      if (edges[y * w + x] > t) {
        b[x] = y;
        break;
      }
    }
  }
  return b;
};

/* ---------- small colour statistics ---------- */

interface Stats {
  n: number;
  mean: [number, number, number];
  /** Row-major 3×3. */
  cov: number[];
}

const accumulate = () => ({ n: 0, s: [0, 0, 0], ss: [0, 0, 0, 0, 0, 0, 0, 0, 0] });
type Acc = ReturnType<typeof accumulate>;
const add = (a: Acc, r: number, g: number, b: number) => {
  a.n += 1;
  a.s[0] += r;
  a.s[1] += g;
  a.s[2] += b;
  const v = [r, g, b];
  for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) a.ss[i * 3 + j] += v[i] * v[j];
};
const finish = (a: Acc): Stats | null => {
  if (a.n < 4) return null;
  const mean: [number, number, number] = [a.s[0] / a.n, a.s[1] / a.n, a.s[2] / a.n];
  const cov = a.ss.map((v, k) => v / a.n - mean[Math.floor(k / 3)] * mean[k % 3]);
  // Regularised, so a flat clear sky doesn't make a singular matrix.
  for (let i = 0; i < 3; i += 1) cov[i * 4] += 1e-4;
  return { n: a.n, mean, cov };
};

const det3 = (m: number[]) =>
  m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);

const inv3 = (m: number[]): number[] => {
  const d = det3(m) || 1e-12;
  return [
    (m[4] * m[8] - m[5] * m[7]) / d,
    (m[2] * m[7] - m[1] * m[8]) / d,
    (m[1] * m[5] - m[2] * m[4]) / d,
    (m[5] * m[6] - m[3] * m[8]) / d,
    (m[0] * m[8] - m[2] * m[6]) / d,
    (m[2] * m[3] - m[0] * m[5]) / d,
    (m[3] * m[7] - m[4] * m[6]) / d,
    (m[1] * m[6] - m[0] * m[7]) / d,
    (m[0] * m[4] - m[1] * m[3]) / d,
  ];
};

/** The largest eigenvalue of a symmetric 3×3, by power iteration. */
const topEigen = (m: number[]) => {
  let v = [1, 1, 1];
  let lambda = 0;
  for (let k = 0; k < 16; k += 1) {
    const w = [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
    lambda = Math.hypot(w[0], w[1], w[2]);
    if (lambda < 1e-12) return 0;
    v = [w[0] / lambda, w[1] / lambda, w[2] / lambda];
  }
  return lambda;
};

/** Squared Mahalanobis distance of a colour from a model's mean. */
const mahalanobis = (s: Stats) => {
  const iv = inv3(s.cov);
  return (r: number, g: number, b: number) => {
    const d0 = r - s.mean[0];
    const d1 = g - s.mean[1];
    const d2 = b - s.mean[2];
    return d0 * (iv[0] * d0 + iv[1] * d1 + iv[2] * d2) + d1 * (iv[3] * d0 + iv[4] * d1 + iv[5] * d2) + d2 * (iv[6] * d0 + iv[7] * d1 + iv[8] * d2);
  };
};

/** A Gaussian colour model: −log likelihood (up to a constant) of a colour. */
const gaussian = (s: Stats) => {
  const m = mahalanobis(s);
  const logDet = Math.log(Math.max(det3(s.cov), 1e-18));
  return (r: number, g: number, b: number) => 0.5 * m(r, g, b) + 0.5 * logDet;
};

/** The sky border that splits the photo into the most uniform sky and ground. */
const bestBorder = (img: Rgba, edges: Float32Array): Int32Array | null => {
  const { width: w, height: h, data } = img;
  let best: { j: number; border: Int32Array } | null = null;
  // Sampled sparsely: the statistics need hundreds of pixels, not all of them.
  const step = Math.max(1, Math.round(Math.sqrt((w * h) / 12000)));
  for (let k = 0; k < 24; k += 1) {
    const t = 0.012 * Math.pow(1.15, k);
    const border = borderAt(edges, w, h, t);
    const sky = accumulate();
    const ground = accumulate();
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const i = (y * w + x) * 4;
        add(y < border[x] ? sky : ground, data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
      }
    }
    const total = sky.n + ground.n;
    if (sky.n < total * 0.02 || ground.n < total * 0.02) continue;
    const s = finish(sky);
    const g = finish(ground);
    if (!s || !g) continue;
    const gamma = 2;
    const j = 1 / (gamma * Math.abs(det3(s.cov)) + Math.abs(det3(g.cov)) + gamma * topEigen(s.cov) + topEigen(g.cov));
    if (!best || j > best.j) best = { j, border };
  }
  return best?.border ?? null;
};

/** A few ground colours (k-means), each a Gaussian: ground is rarely one colour. */
const groundModels = (samples: number[][], k = 4): ((r: number, g: number, b: number) => number)[] => {
  if (samples.length < k * 8) {
    const a = accumulate();
    for (const s of samples) add(a, s[0], s[1], s[2]);
    const st = finish(a);
    return st ? [gaussian(st)] : [];
  }
  // Seeds spread through the samples sorted by brightness.
  const sorted = [...samples].sort((p, q) => p[0] + p[1] + p[2] - (q[0] + q[1] + q[2]));
  let centres = Array.from({ length: k }, (_, i) => sorted[Math.floor(((i + 0.5) / k) * sorted.length)]);
  let label = new Int32Array(samples.length);
  for (let it = 0; it < 8; it += 1) {
    label = Int32Array.from(samples, (s) => {
      let bi = 0;
      let bd = Infinity;
      centres.forEach((c, ci) => {
        const d = (s[0] - c[0]) ** 2 + (s[1] - c[1]) ** 2 + (s[2] - c[2]) ** 2;
        if (d < bd) {
          bd = d;
          bi = ci;
        }
      });
      return bi;
    });
    centres = centres.map((c, ci) => {
      const sum = [0, 0, 0];
      let n = 0;
      samples.forEach((s, si) => {
        if (label[si] !== ci) return;
        sum[0] += s[0];
        sum[1] += s[1];
        sum[2] += s[2];
        n += 1;
      });
      return n ? [sum[0] / n, sum[1] / n, sum[2] / n] : c;
    });
  }
  const models: ((r: number, g: number, b: number) => number)[] = [];
  for (let ci = 0; ci < k; ci += 1) {
    const a = accumulate();
    samples.forEach((s, si) => label[si] === ci && add(a, s[0], s[1], s[2]));
    const st = finish(a);
    if (st && st.n >= 8) models.push(gaussian(st));
  }
  return models;
};

/** The pixels above ½ that connect to the top row through pixels above ½ (1), the rest 0. */
const floodFromTop = (p: Float32Array, w: number, h: number): Uint8Array => {
  const keep = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  for (let x = 0; x < w; x += 1) {
    if (p[x] > 0.5) {
      keep[x] = 1;
      queue[tail++] = x;
    }
  }
  const visit = (j: number) => {
    if (!keep[j] && p[j] > 0.5) {
      keep[j] = 1;
      queue[tail++] = j;
    }
  };
  while (head < tail) {
    const k = queue[head++];
    const x = k % w;
    if (x > 0) visit(k - 1);
    if (x < w - 1) visit(k + 1);
    if (k >= w) visit(k - w);
    if (k < w * (h - 1)) visit(k + w);
  }
  return keep;
};

/** Where the sky is, found from the picture alone. */
export const detectSky = (photo: Rgba): SkyFound => {
  const img = fitRgba(photo, ANALYSIS_PX);
  const { width: w, height: h, data } = img;
  const n = w * h;
  const empty: SkyFound = { mask: { width: w, height: h, data: new Float32Array(n) }, found: false, contrast: 0 };
  if (w < 4 || h < 4) return empty;
  const edges = edgeStrength(lumaOf(img));
  const border = bestBorder(img, edges);
  if (!border) return empty;

  // Sky over land: the land is far more textured than the sky. A picture that
  // is the same all over — all sky, or all land — has no sky to replace.
  let skyTex = 0;
  let skyN = 0;
  let landTex = 0;
  let landN = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (y < border[x]) {
        skyTex += edges[y * w + x];
        skyN += 1;
      } else {
        landTex += edges[y * w + x];
        landN += 1;
      }
    }
  }
  const contrast = landTex / Math.max(1, landN) / Math.max(1e-4, skyTex / Math.max(1, skyN));

  // Colour models from each side of the border, away from the border itself.
  const margin = Math.max(1, Math.round(h * 0.02));
  const sky = accumulate();
  const groundSamples: number[][] = [];
  const step = Math.max(1, Math.round(Math.sqrt(n / 6000)));
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      if (y < border[x] - margin) add(sky, r, g, b);
      else if (y > border[x] + margin) groundSamples.push([r, g, b]);
    }
  }
  const skyStats = finish(sky);
  if (!skyStats) return { ...empty, contrast };
  // What was found has to look like sky: above textured land, or bluish, or
  // brighter than the land. (A close-up of foliage splits into two halves
  // that are neither.)
  const land = [0, 0, 0];
  for (const c of groundSamples) for (let k = 0; k < 3; k += 1) land[k] += c[k] / Math.max(1, groundSamples.length);
  const [sr, sg, sb] = skyStats.mean;
  const skyLike =
    contrast >= 1.5 || (sb >= sr && sb >= sg * 0.95) || 0.299 * sr + 0.587 * sg + 0.114 * sb > 0.299 * land[0] + 0.587 * land[1] + 0.114 * land[2] + 0.05;
  if (!skyLike) return { ...empty, contrast };
  const skyCost = gaussian(skyStats);
  const ground = groundModels(groundSamples);

  // Texture: sky is smooth (clouds included, at this size).
  const texture = blurGray({ width: w, height: h, data: edges }, 1.5).data;
  const p = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const k = y * w + x;
      const r = data[k * 4] / 255;
      const g = data[k * 4 + 1] / 255;
      const b = data[k * 4 + 2] / 255;
      const cs = skyCost(r, g, b);
      let cg = ground.length ? Infinity : cs + 4;
      for (const f of ground) cg = Math.min(cg, f(r, g, b));
      // The likelihood ratio, softened: colour alone is never certain.
      let v = 1 / (1 + Math.exp(Math.max(-30, Math.min(30, (cs - cg) * 0.5))));
      v *= 1 - smoothstep(0.05, 0.2, texture[k]);
      // Above its column's border, colour gets the benefit of the doubt.
      if (y < border[x]) v = Math.max(v, 0.5 + 0.5 * v);
      p[k] = v;
    }
  }

  // Sky has to reach the top of the photo.
  let keep = floodFromTop(p, w, h);

  // A second look, with the sky's colours learnt from all the sky found so
  // far — not just from above the border. A column whose border stopped at
  // a tree's crown has the pale sky near the horizon beneath it, which the
  // first model (mostly the blue higher up) wasn't sure of; the open columns
  // beside it have taught the second one that it is sky.
  const seen = accumulate();
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const k = y * w + x;
      if (keep[k]) add(seen, data[k * 4] / 255, data[k * 4 + 1] / 255, data[k * 4 + 2] / 255);
    }
  }
  const seenStats = finish(seen);
  // The ground's colours, leaving out any that look just like the sky found
  // so far: sky hidden behind a crown must not teach the model that sky is ground.
  const rest: number[][] = [];
  if (seenStats) {
    const likeSky = mahalanobis(seenStats);
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const k = y * w + x;
        const c = [data[k * 4] / 255, data[k * 4 + 1] / 255, data[k * 4 + 2] / 255];
        if (!keep[k] && p[k] < 0.3 && likeSky(c[0], c[1], c[2]) > 4) rest.push(c);
      }
    }
  }
  const restModels = groundModels(rest);
  if (seenStats && restModels.length) {
    const cost = gaussian(seenStats);
    for (let k = 0; k < n; k += 1) {
      if (keep[k]) continue;
      const r = data[k * 4] / 255;
      const g = data[k * 4 + 1] / 255;
      const b = data[k * 4 + 2] / 255;
      let cg = Infinity;
      for (const f of restModels) cg = Math.min(cg, f(r, g, b));
      const v = (1 / (1 + Math.exp(Math.max(-30, Math.min(30, (cost(r, g, b) - cg) * 0.5))))) * (1 - smoothstep(0.05, 0.2, texture[k]));
      p[k] = Math.max(p[k], v);
    }
    keep = floodFromTop(p, w, h);
  }

  // …and patches seen through trees count when they are clearly sky and
  // above the lowest point the connected sky reaches.
  let lowest = -1;
  for (let k = 0; k < n; k += 1) if (keep[k]) lowest = Math.max(lowest, Math.floor(k / w));
  if (lowest < 0) return { ...empty, contrast };
  for (let k = 0; k < n; k += 1) if (!keep[k] && p[k] > 0.85 && Math.floor(k / w) <= lowest) keep[k] = 2;

  // Soft at the edges: a pixel just outside a kept one keeps its own (low) likelihood.
  const out = new Float32Array(n);
  let share = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const k = y * w + x;
      // Kept sky is sky: confident pixels go to fully sky, so none of the old
      // sky ghosts through the new one. Only the uncertain stay in between.
      if (keep[k]) out[k] = smoothstep(0.3, 0.7, p[k]);
      else {
        const near = (x > 0 && keep[k - 1]) || (x < w - 1 && keep[k + 1]) || (y > 0 && keep[k - w]) || (y < h - 1 && keep[k + w]);
        out[k] = near ? smoothstep(0.3, 0.7, p[k]) * 0.5 : 0;
      }
      share += out[k];
    }
  }
  if (share / n < MIN_SKY_SHARE) return { ...empty, contrast };
  return { mask: blurGray({ width: w, height: h, data: out }, 0.7), found: true, contrast };
};

/* ---------- resampling ---------- */

/** A plane resampled (bilinear) to another size. */
export const resizeGray = (src: Gray, width: number, height: number): Gray => {
  if (src.width === width && src.height === height) return src;
  const out = new Float32Array(width * height);
  const sx = src.width / width;
  const sy = src.height / height;
  for (let y = 0; y < height; y += 1) {
    const fy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(src.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(src.width - 1, x0 + 1);
      const tx = fx - x0;
      const a = src.data[y0 * src.width + x0] * (1 - tx) + src.data[y0 * src.width + x1] * tx;
      const b = src.data[y1 * src.width + x0] * (1 - tx) + src.data[y1 * src.width + x1] * tx;
      out[y * width + x] = a * (1 - ty) + b * ty;
    }
  }
  return { width, height, data: out };
};

/** A grey plane (0–255) as 0–1 floats. */
export const grayFromBytes = (bytes: Uint8ClampedArray, width: number, height: number): Gray => ({
  width,
  height,
  data: Float32Array.from(bytes, (v) => v / 255),
});

/** A 0–1 plane as grey bytes, optionally inverted. */
export const bytesFromGray = (plane: Gray, invert = false): Uint8ClampedArray =>
  Uint8ClampedArray.from(plane.data, (v) => Math.round((invert ? 1 - clamp01(v) : clamp01(v)) * 255));

/**
 * The local colour of the sky and of the foreground near every pixel: each
 * a weighted blur of the photo over the pixels surely of that kind, worked
 * out small (colours change slowly) and scaled up. Null where neither kind
 * is near enough to say.
 */
const colourFields = (photo: Rgba, coarse: Gray) => {
  const small = fitRgba(photo, ANALYSIS_PX);
  const { width: sw, height: sh } = small;
  const conf = resizeGray(coarse, sw, sh).data;
  const sigma = 6;
  const field = (weight: (v: number) => number) => {
    const wt = blurGray({ width: sw, height: sh, data: Float32Array.from(conf, weight) }, sigma).data;
    return [0, 1, 2].map((c) => {
      const plane = Float32Array.from({ length: sw * sh }, (_, i) => (small.data[i * 4 + c] / 255) * weight(conf[i]));
      const blurred = blurGray({ width: sw, height: sh, data: plane }, sigma).data;
      return resizeGray({ width: sw, height: sh, data: Float32Array.from(blurred, (v, i) => (wt[i] > 1e-3 ? v / wt[i] : -1)) }, photo.width, photo.height).data;
    });
  };
  return { sky: field((v) => (v > 0.9 ? 1 : 0)), fg: field((v) => (v < 0.1 ? 1 : 0)) };
};

/**
 * A coarse sky mask laid onto the photo at the photo's size, its edge decided
 * by the photo itself.
 *
 * The coarse mask is unsure near every edge: it stops a little short of the
 * trees and rooftops, and scaled up, that would leave a rim of the old sky
 * round everything. So a band either side of its edge is treated as unknown,
 * and each pixel there is placed between the sky colour and the foreground
 * colour found near it: how far along the line from one to the other its own
 * colour lies is how much of it is sky. That follows a sky that pales toward
 * the horizon, and gives an edge pixel that is half leaf, half sky, half. A
 * guided filter then smooths the answer along the photo's own edges.
 */
export const refineMask = (coarse: Gray, photo: Rgba): Gray => {
  const { width: w, height: h, data: px } = photo;
  const n = w * h;
  const up = resizeGray(coarse, w, h);
  const scale = Math.max(1, w / Math.max(1, coarse.width));

  // The unknown band: where the coarse mask, spread by a few of its own pixels, is neither 0 nor 1.
  const spread = blurGray(up, 2.5 * scale).data;
  const p = new Float32Array(up.data);
  const { sky, fg } = colourFields(photo, coarse);
  for (let k = 0; k < n; k += 1) {
    if (spread[k] <= 0.02 || spread[k] >= 0.98 || sky[0][k] < 0 || fg[0][k] < 0) continue;
    let dot = 0;
    let len = 0;
    for (let c = 0; c < 3; c += 1) {
      const sc = sky[c][k];
      const fc = fg[c][k];
      dot += (px[k * 4 + c] / 255 - fc) * (sc - fc);
      len += (sc - fc) * (sc - fc);
    }
    // Sky and foreground too alike here to tell apart by colour: the coarse answer stands.
    if (len < 0.01) continue;
    p[k] = clamp01(dot / len);
  }

  // Guided by brightness and blue together: leaves against sky differ most in blue.
  const guide = new Float32Array(n);
  for (let i = 0; i < n; i += 1) guide[i] = (0.5 * (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) + 0.5 * px[i * 4 + 2]) / 255;
  const r = Math.max(2, Math.round(scale / 2));
  const filtered = guidedFilter(guide, p, w, h, r, 1e-3);
  return { width: w, height: h, data: Float32Array.from(filtered, clamp01) };
};

/**
 * Shift edge (−100…100: less sky … more sky) and Fade edge (0…100: a softer
 * transition), scaled to the mask's size so a preview and the full-size
 * result look the same.
 */
export const shapeEdge = (mask: Gray, shift: number, fade: number): Gray => {
  const { width: w, height: h } = mask;
  const side = Math.max(w, h);
  let data = mask.data;
  if (shift !== 0) {
    const sigma = (Math.abs(shift) / 100) * side * 0.03;
    if (sigma > 0.25) {
      const soft = blurGray(mask, sigma).data;
      data = Float32Array.from(data, (v, i) => (shift > 0 ? Math.max(v, clamp01(soft[i] * 2)) : Math.min(v, clamp01(soft[i] * 2 - 1))));
    }
  }
  if (fade > 0) {
    const sigma = (fade / 100) * side * 0.01;
    if (sigma > 0.25) data = blurGray({ width: w, height: h, data }, sigma).data;
  }
  return data === mask.data ? mask : { width: w, height: h, data };
};

/** Where the sky meets the land, as fractions of the mask's height from its top. */
export interface SkyLine {
  /** The horizon: low in the sky, but not dragged up by a tree or a tower on one side. */
  horizon: number;
  /** The lowest sky anywhere: a new sky has to reach at least this far down. */
  lowest: number;
  /** Share of the picture that is sky, 0–1. */
  coverage: number;
  /**
   * 0–1: how solidly the sky fills each column down to its lowest point.
   * Near 1 for sky over land; low when the "sky" is patches — a picture
   * that is all sky, where cloud edges were taken for a horizon.
   */
  solid: number;
}

export const skyLine = (mask: Gray): SkyLine => {
  const { width: w, height: h, data } = mask;
  const bottoms: number[] = [];
  let sum = 0;
  for (let x = 0; x < w; x += 1) {
    let bottom = -1;
    for (let y = 0; y < h; y += 1) {
      const v = data[y * w + x];
      sum += v;
      if (v > 0.5) bottom = y;
    }
    if (bottom >= 0) bottoms.push(bottom + 1);
  }
  if (!bottoms.length) return { horizon: 0.5, lowest: 0, coverage: 0, solid: 0 };
  const depth = bottoms.reduce((s, b) => s + b, 0);
  bottoms.sort((a, b) => a - b);
  const at = (q: number) => bottoms[Math.min(bottoms.length - 1, Math.floor(q * bottoms.length))];
  return { horizon: at(0.8) / h, lowest: bottoms[bottoms.length - 1] / h, coverage: sum / (w * h), solid: Math.min(1, sum / Math.max(1, depth)) };
};

/** Mirror a plane top–bottom and/or left–right. */
export const flipGray = (src: Gray, fx: boolean, fy: boolean): Gray => {
  if (!fx && !fy) return src;
  const { width: w, height: h } = src;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = fy ? h - 1 - y : y;
    for (let x = 0; x < w; x += 1) out[y * w + x] = src.data[sy * w + (fx ? w - 1 - x : x)];
  }
  return { width: w, height: h, data: out };
};

/** Mirror a picture top–bottom and/or left–right. */
export const flipRgba = (src: Rgba, fx: boolean, fy: boolean): Rgba => {
  if (!fx && !fy) return src;
  const { width: w, height: h } = src;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const sy = fy ? h - 1 - y : y;
    for (let x = 0; x < w; x += 1) {
      const s = (sy * w + (fx ? w - 1 - x : x)) * 4;
      const d = (y * w + x) * 4;
      out[d] = src.data[s];
      out[d + 1] = src.data[s + 1];
      out[d + 2] = src.data[s + 2];
      out[d + 3] = src.data[s + 3];
    }
  }
  return { width: w, height: h, data: out };
};
