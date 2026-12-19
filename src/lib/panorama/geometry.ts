/**
 * The geometry a panorama is put together with: 3 × 3 matrices,
 * homographies fitted to matched points (and RANSAC to fit them through
 * mismatches), a focal length read off a homography, and the cylinder the
 * Cylindrical layout wraps the photos round. Pure, so it is tested as it is.
 */

/** A 3 × 3 matrix, row by row. */
export type Mat3 = readonly number[];

export interface Point {
  x: number;
  y: number;
}

/** A point in one photo matched to a point in another. */
export interface Match {
  a: Point;
  b: Point;
}

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export const mul3 = (A: Mat3, B: Mat3): number[] => {
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) out[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
  }
  return out;
};

export const inv3 = (m: Mat3): number[] | null => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const k = 1 / det;
  return [A * k, -(b * i - c * h) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, -(a * f - c * d) * k, C * k, -(a * h - b * g) * k, (a * e - b * d) * k];
};

/** Scaled so its last entry is 1 (where it can be). */
export const normalizeH = (m: Mat3): number[] => {
  const s = Math.abs(m[8]) > 1e-12 ? 1 / m[8] : 1;
  return m.map((v) => v * s);
};

/** Where a homography takes a point; null where it goes to (or past) infinity. */
export const applyH = (H: Mat3, x: number, y: number): Point | null => {
  const w = H[6] * x + H[7] * y + H[8];
  if (!(w > 1e-9)) return null;
  return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
};

export const translation = (tx: number, ty: number): Mat3 => [1, 0, tx, 0, 1, ty, 0, 0, 1];
export const scaling = (s: number): Mat3 => [s, 0, 0, 0, s, 0, 0, 0, 1];

/**
 * Solve the square system A x = b in place (Gaussian elimination with
 * partial pivoting). Null when it is singular.
 */
export const solve = (A: Float64Array, b: Float64Array, n: number): Float64Array | null => {
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    let best = Math.abs(A[col * n + col]);
    for (let r = col + 1; r < n; r += 1) {
      const v = Math.abs(A[r * n + col]);
      if (v > best) {
        best = v;
        pivot = r;
      }
    }
    if (!(best > 1e-12)) return null;
    if (pivot !== col) {
      for (let c = 0; c < n; c += 1) {
        const t = A[col * n + c];
        A[col * n + c] = A[pivot * n + c];
        A[pivot * n + c] = t;
      }
      const t = b[col];
      b[col] = b[pivot];
      b[pivot] = t;
    }
    const inv = 1 / A[col * n + col];
    for (let r = col + 1; r < n; r += 1) {
      const f = A[r * n + col] * inv;
      if (f === 0) continue;
      for (let c = col; c < n; c += 1) A[r * n + c] -= f * A[col * n + c];
      b[r] -= f * b[col];
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r -= 1) {
    let s = b[r];
    for (let c = r + 1; c < n; c += 1) s -= A[r * n + c] * x[c];
    x[r] = s / A[r * n + r];
  }
  return x;
};

/** Moves the points' centre to the origin and their mean distance from it to √2 (Hartley's normalisation). */
const normalizer = (pts: readonly Point[]): Mat3 => {
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= pts.length;
  my /= pts.length;
  let d = 0;
  for (const p of pts) d += Math.hypot(p.x - mx, p.y - my);
  d /= pts.length;
  const s = d > 1e-9 ? Math.SQRT2 / d : 1;
  return [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1];
};

/**
 * The homography taking each `a` to its `b`, by least squares over all the
 * matches (four make it exact). Null when the points are degenerate (three
 * in a line, say).
 */
export const fitHomography = (matches: readonly Match[]): number[] | null => {
  if (matches.length < 4) return null;
  const Ta = normalizer(matches.map((m) => m.a));
  const Tb = normalizer(matches.map((m) => m.b));
  // Normal equations of the 2n × 8 system with h8 = 1.
  const AtA = new Float64Array(64);
  const Atb = new Float64Array(8);
  const row = new Float64Array(8);
  const add = (rhs: number) => {
    for (let r = 0; r < 8; r += 1) {
      if (row[r] === 0) continue;
      for (let c = 0; c < 8; c += 1) AtA[r * 8 + c] += row[r] * row[c];
      Atb[r] += row[r] * rhs;
    }
  };
  for (const m of matches) {
    const x = Ta[0] * m.a.x + Ta[2];
    const y = Ta[4] * m.a.y + Ta[5];
    const u = Tb[0] * m.b.x + Tb[2];
    const v = Tb[4] * m.b.y + Tb[5];
    row.set([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    add(u);
    row.set([0, 0, 0, x, y, 1, -v * x, -v * y]);
    add(v);
  }
  const h = solve(AtA, Atb, 8);
  if (!h || !h.every(Number.isFinite)) return null;
  const Hn: Mat3 = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  const TbInv = inv3(Tb);
  if (!TbInv) return null;
  const H = normalizeH(mul3(mul3(TbInv, Hn), Ta));
  return H.every(Number.isFinite) ? H : null;
};

/** A small, repeatable random number source: the same photos always align the same way. */
export const seededRandom = (seed = 0x9e3779b9) => {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
};

/** How far a match lands from where the homography puts it, squared. */
const error2 = (H: Mat3, m: Match): number => {
  const p = applyH(H, m.a.x, m.a.y);
  return p ? (p.x - m.b.x) ** 2 + (p.y - m.b.y) ** 2 : Infinity;
};

/** Whether four points' homography would fold the picture over (a quad turned inside out). */
const keepsOrientation = (sample: readonly Match[]): boolean => {
  let sign = 0;
  for (let i = 0; i < sample.length; i += 1) {
    const p0 = sample[i].a;
    const p1 = sample[(i + 1) % sample.length].a;
    const p2 = sample[(i + 2) % sample.length].a;
    const q0 = sample[i].b;
    const q1 = sample[(i + 1) % sample.length].b;
    const q2 = sample[(i + 2) % sample.length].b;
    const a = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
    const b = (q1.x - q0.x) * (q2.y - q0.y) - (q1.y - q0.y) * (q2.x - q0.x);
    const s = Math.sign(a * b);
    if (s === 0) return false;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return sign > 0;
};

export interface RansacResult {
  H: number[];
  /** Indexes into the matches of those the homography explains. */
  inliers: number[];
}

/**
 * The homography most of the matches agree on, found through the ones that
 * are wrong: four matches at a time are tried and the one explaining the
 * most matches (within `threshold` px) is refitted to all it explains.
 */
export const ransacHomography = (
  matches: readonly Match[],
  threshold: number,
  opts: { iterations?: number; confidence?: number; random?: () => number } = {}
): RansacResult | null => {
  const n = matches.length;
  if (n < 4) return null;
  const random = opts.random ?? seededRandom(n * 7919 + 1);
  const t2 = threshold * threshold;
  const confidence = opts.confidence ?? 0.995;
  let maxIterations = opts.iterations ?? 2000;
  let best: number[] = [];
  let bestH: number[] | null = null;
  const idx = [0, 0, 0, 0];
  for (let it = 0; it < maxIterations; it += 1) {
    // Four different matches.
    for (let k = 0; k < 4; k += 1) {
      let j: number;
      do j = Math.floor(random() * n);
      while (idx.slice(0, k).includes(j));
      idx[k] = j;
    }
    const sample = idx.map((i) => matches[i]);
    if (!keepsOrientation(sample)) continue;
    const H = fitHomography(sample);
    if (!H) continue;
    const inliers: number[] = [];
    for (let i = 0; i < n; i += 1) if (error2(H, matches[i]) < t2) inliers.push(i);
    if (inliers.length > best.length) {
      best = inliers;
      bestH = H;
      // Enough found that a better set is unlikely: stop sooner.
      const w = inliers.length / n;
      const p = 1 - w ** 4;
      if (p <= 1e-9) break;
      const need = Math.ceil(Math.log(1 - confidence) / Math.log(p));
      maxIterations = Math.min(maxIterations, Math.max(need, 50));
    }
  }
  if (!bestH || best.length < 4) return null;
  // Refit to everything it explains, then take what the refit explains (twice settles it).
  let H = bestH;
  let inliers = best;
  for (let pass = 0; pass < 2; pass += 1) {
    const refit = fitHomography(inliers.map((i) => matches[i]));
    if (!refit) break;
    const next: number[] = [];
    for (let i = 0; i < n; i += 1) if (error2(refit, matches[i]) < t2) next.push(i);
    if (next.length < inliers.length) break;
    H = refit;
    inliers = next;
  }
  return { H, inliers };
};

/**
 * The focal length (px) a homography between two photos taken from one spot
 * implies, with both photos' points measured from their centres — Szeliski
 * and Shum's estimate, as panorama stitchers use it. Null when this pair
 * says nothing about it (photos that barely turned, say).
 */
export const focalFromHomography = (H: Mat3): number | null => {
  const h = normalizeH(H);
  // Two candidates for f², each from one pair of equations; one may be 0 ÷ 0 (an exact turn about one axis).
  const pick = (d1: number, d2: number, v1: number, v2: number): number | null => {
    const ok1 = Number.isFinite(v1) && v1 > 0;
    const ok2 = Number.isFinite(v2) && v2 > 0;
    if (ok1 && ok2) return Math.sqrt(Math.abs(d1) > Math.abs(d2) ? v1 : v2);
    if (ok1) return Math.sqrt(v1);
    if (ok2) return Math.sqrt(v2);
    return null;
  };
  let d1 = h[6] * h[7];
  let d2 = (h[7] - h[6]) * (h[7] + h[6]);
  const f1 = pick(d1, d2, -(h[0] * h[1] + h[3] * h[4]) / d1, (h[0] * h[0] + h[3] * h[3] - h[1] * h[1] - h[4] * h[4]) / d2);
  d1 = h[0] * h[3] + h[1] * h[4];
  d2 = h[0] * h[0] + h[1] * h[1] - h[3] * h[3] - h[4] * h[4];
  const f0 = pick(d1, d2, (-h[2] * h[5]) / d1, (h[5] * h[5] - h[2] * h[2]) / d2);
  if (f0 === null || f1 === null) return null;
  const f = Math.sqrt(f0 * f1);
  return Number.isFinite(f) && f > 0 ? f : null;
};

/* ------------------------------------------------------------------ the cylinder */

/**
 * A photo's point on the cylinder the Cylindrical layout wraps it round:
 * across is the angle turned, times the focal length; down is the height on
 * a cylinder of that radius. Both in px, measured from the photo's centre.
 */
export const toCylinder = (x: number, y: number, cx: number, cy: number, f: number): Point => {
  const dx = x - cx;
  return { x: f * Math.atan2(dx, f), y: (f * (y - cy)) / Math.hypot(dx, f) };
};

/** Back from the cylinder to the photo; null for a point the photo can't see (90° or more off its axis). */
export const fromCylinder = (u: number, v: number, cx: number, cy: number, f: number): Point | null => {
  const t = u / f;
  if (!(Math.abs(t) < Math.PI / 2 - 1e-3)) return null;
  const c = Math.cos(t);
  return { x: cx + f * Math.tan(t), y: cy + v / c };
};
