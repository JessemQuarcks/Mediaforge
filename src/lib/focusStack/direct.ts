/**
 * Lining two frames up by their pictures themselves rather than by matched
 * features: the similarity that makes one frame look most like the other,
 * found coarse to fine. Frames of a focus stack are sharp in different
 * places, so they share few features — but shrunk small both look alike,
 * blur and all, and a small picture is enough to find a scale, a turn and a
 * shift; each finer level then only has to correct a little.
 *
 * At each level it is Gauss–Newton on the squared difference in brightness
 * (Lucas and Kanade's method, for a four-parameter warp). Pure.
 */
import type { Gray } from "../panorama/features";
import { blurGray, shrinkGray } from "../panorama/features";
import { solve } from "../panorama/geometry";
import type { Similarity } from "./align";
import { invertSimilarity } from "./align";

/** The finest level compared: enough for a tenth of a pixel there, a fraction of one on the frame itself. */
export const DIRECT_PX = 640;
const COARSEST_PX = 40;
const ITERATIONS = 40;

/** Brightness with its mean taken out and its spread made one, so an exposure a little off doesn't count as a difference. */
const evenedOut = (g: Gray): Gray => {
  const n = g.data.length;
  let mean = 0;
  for (let i = 0; i < n; i += 1) mean += g.data[i];
  mean /= n;
  let variance = 0;
  for (let i = 0; i < n; i += 1) variance += (g.data[i] - mean) ** 2;
  const sd = Math.sqrt(variance / n) || 1;
  const data = new Float32Array(n);
  for (let i = 0; i < n; i += 1) data[i] = (g.data[i] - mean) / sd;
  return { width: g.width, height: g.height, data };
};

/** A picture shrunk by `k`, then by half again and again, each level blurred a touch. Finest first. */
const pyramid = (g: Gray, k: number): { level: Gray; scale: number }[] => {
  const out: { level: Gray; scale: number }[] = [];
  let scale = Math.min(1, k);
  for (;;) {
    const w = Math.max(2, Math.round(g.width * scale));
    const h = Math.max(2, Math.round(g.height * scale));
    out.push({ level: evenedOut(blurGray(shrinkGray(g, w, h), 1)), scale });
    if (Math.max(w, h) / 2 < COARSEST_PX) break;
    scale /= 2;
  }
  return out;
};

/** Brightness and its slope across and down at a point, bilinear; null outside the picture. */
const sampleWithSlope = (g: Gray, x: number, y: number, out: Float64Array): boolean => {
  const { width: w, height: h, data } = g;
  if (x < 1 || y < 1 || x > w - 2 || y > h - 2) return false;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const u = x - x0;
  const v = y - y0;
  const i = y0 * w + x0;
  const p00 = data[i];
  const p10 = data[i + 1];
  const p01 = data[i + w];
  const p11 = data[i + w + 1];
  out[0] = (p00 * (1 - u) + p10 * u) * (1 - v) + (p01 * (1 - u) + p11 * u) * v;
  out[1] = (p10 - p00) * (1 - v) + (p11 - p01) * v;
  out[2] = (p01 - p00) * (1 - u) + (p11 - p10) * u;
  return true;
};

/**
 * How alike the two are where they overlap, −1…1 (normalised correlation),
 * with the frame read through `q` (reference px → frame px, at this level).
 */
const likeness = (ref: Gray, frame: Gray, q: Similarity): number => {
  const s = new Float64Array(3);
  let n = 0;
  let sa = 0;
  let sb = 0;
  let saa = 0;
  let sbb = 0;
  let sab = 0;
  const step = Math.max(1, Math.floor(Math.max(ref.width, ref.height) / 320));
  for (let y = 1; y < ref.height - 1; y += step) {
    for (let x = 1; x < ref.width - 1; x += step) {
      if (!sampleWithSlope(frame, q.a * x - q.b * y + q.tx, q.b * x + q.a * y + q.ty, s)) continue;
      const a = ref.data[y * ref.width + x];
      const b = s[0];
      n += 1;
      sa += a;
      sb += b;
      saa += a * a;
      sbb += b * b;
      sab += a * b;
    }
  }
  // Too little in common to say.
  if (n < 0.2 * (ref.width * ref.height) / (step * step)) return -1;
  const cov = sab / n - (sa / n) * (sb / n);
  const va = saa / n - (sa / n) ** 2;
  const vb = sbb / n - (sb / n) ** 2;
  return va > 1e-9 && vb > 1e-9 ? cov / Math.sqrt(va * vb) : -1;
};

export interface DirectFit {
  /** Frame px → reference px. */
  similarity: Similarity;
  /** How alike the frames are once aligned (−1…1), and how alike they were as given. */
  score: number;
  before: number;
}

/**
 * `start` (frame px → reference px) corrected until the frame looks as much
 * like the reference as a similarity can make it. Both are brightness
 * planes of the frames at their own size.
 */
export const refineSimilarity = (ref: Gray, frame: Gray, start: Similarity): DirectFit => {
  const k = DIRECT_PX / Math.max(ref.width, ref.height);
  const refs = pyramid(ref, k);
  const frames = pyramid(frame, k);
  const levels = Math.min(refs.length, frames.length);
  // Reference px → frame px, in full-size pixels; each level works on its own copy with the shift scaled.
  let q = invertSimilarity(start);
  const atLevel = (s: Similarity, scale: number): Similarity => ({ a: s.a, b: s.b, tx: s.tx * scale, ty: s.ty * scale });
  const before = likeness(refs[0].level, frames[0].level, atLevel(q, refs[0].scale));
  const sample = new Float64Array(3);
  for (let l = levels - 1; l >= 0; l -= 1) {
    const r = refs[l].level;
    const f = frames[l].level;
    const scale = refs[l].scale;
    const cx = r.width / 2;
    const cy = r.height / 2;
    // About the middle of the picture, so scale and turn don't fight the shift.
    let p = { a: q.a, b: q.b, tx: q.tx * scale + (q.a * cx - q.b * cy), ty: q.ty * scale + (q.b * cx + q.a * cy) };
    for (let it = 0; it < ITERATIONS; it += 1) {
      const A = new Float64Array(16);
      const g = new Float64Array(4);
      let used = 0;
      for (let y = 1; y < r.height - 1; y += 1) {
        const dy = y - cy;
        for (let x = 1; x < r.width - 1; x += 1) {
          const dx = x - cx;
          if (!sampleWithSlope(f, p.a * dx - p.b * dy + p.tx, p.b * dx + p.a * dy + p.ty, sample)) continue;
          const e = sample[0] - r.data[y * r.width + x];
          const ix = sample[1];
          const iy = sample[2];
          // How the frame's brightness here changes with a, b, tx and ty.
          const j0 = ix * dx + iy * dy;
          const j1 = -ix * dy + iy * dx;
          const j = [j0, j1, ix, iy];
          for (let m = 0; m < 4; m += 1) {
            g[m] -= j[m] * e;
            for (let n = m; n < 4; n += 1) A[m * 4 + n] += j[m] * j[n];
          }
          used += 1;
        }
      }
      if (used < 0.2 * r.width * r.height) break;
      for (let m = 0; m < 4; m += 1) for (let n = 0; n < m; n += 1) A[m * 4 + n] = A[n * 4 + m];
      // A touch of damping: a level with little detail must not send the fit flying.
      for (let m = 0; m < 4; m += 1) A[m * 4 + m] *= 1.001;
      const d = solve(A, g, 4);
      if (!d || !d.every(Number.isFinite)) break;
      p = { a: p.a + d[0], b: p.b + d[1], tx: p.tx + d[2], ty: p.ty + d[3] };
      if (Math.abs(d[2]) + Math.abs(d[3]) < 0.005 && (Math.abs(d[0]) + Math.abs(d[1])) * Math.max(cx, cy) < 0.005) break;
    }
    q = { a: p.a, b: p.b, tx: (p.tx - (p.a * cx - p.b * cy)) / scale, ty: (p.ty - (p.b * cx + p.a * cy)) / scale };
  }
  const score = likeness(refs[0].level, frames[0].level, atLevel(q, refs[0].scale));
  return { similarity: invertSimilarity(q), score, before };
};
