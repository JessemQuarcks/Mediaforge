/**
 * Lining the photos up: every pair is matched and checked, the pairs that
 * really overlap join the photos into one panorama, and each photo is given
 * the warp that takes it into place — one of three layouts:
 *
 * - **Perspective**: one photo (the most central) stays as it is and the
 *   others are drawn onto its plane, as a wider shot from the same spot
 *   would show them. Straight lines stay straight; the photos at the ends
 *   stretch, so it suits panoramas up to about 100° across.
 * - **Cylindrical**: the photos are wrapped round a cylinder and unrolled,
 *   so any width works; lines across the picture bow.
 * - **Reposition**: the photos are only moved, never turned or stretched —
 *   for scans of a large flat original, or shots that barely turned.
 *
 * Pure: tested on photos made in the test.
 */
import type { Features } from "./features";
import { matchFeatures } from "./features";
import type { Mat3, Match, Point } from "./geometry";
import { IDENTITY, applyH, focalFromHomography, fromCylinder, inv3, mul3, normalizeH, ransacHomography, solve, toCylinder, translation } from "./geometry";
import { reportProgress } from "../jobs/progress";

export type Layout = "auto" | "perspective" | "cylindrical" | "reposition";
export const LAYOUTS: readonly Layout[] = ["auto", "perspective", "cylindrical", "reposition"];
/** A layout the photos were actually put in ("auto" decides between the first two). */
export type ResolvedLayout = Exclude<Layout, "auto">;

export interface Size {
  width: number;
  height: number;
}

/** Two photos that overlap, and the matches that show it. */
export interface PairMatch {
  i: number;
  j: number;
  /** Takes photo i's pixels to photo j's. */
  H: number[];
  /** The matches the homography explains: `a` in photo i, `b` in photo j. */
  inliers: Match[];
}

/** How a photo's pixel goes into the panorama, before it is scaled to its final size. */
export type Warp =
  | { kind: "homography"; H: number[] }
  /** Wrapped round a cylinder of radius `f` about the photo's centre, then moved, turned and scaled by `s` = [a, b, tx, ty]. */
  | { kind: "cylinder"; f: number; cx: number; cy: number; s: [number, number, number, number] }
  | { kind: "translate"; tx: number; ty: number };

export const forward = (warp: Warp, x: number, y: number): Point | null => {
  if (warp.kind === "homography") return applyH(warp.H, x, y);
  if (warp.kind === "translate") return { x: x + warp.tx, y: y + warp.ty };
  const p = toCylinder(x, y, warp.cx, warp.cy, warp.f);
  const [a, b, tx, ty] = warp.s;
  return { x: a * p.x - b * p.y + tx, y: b * p.x + a * p.y + ty };
};

/** Back from the panorama to the photo's own pixels. `inverse` is the homography's inverse, worked out once. */
export const backward = (warp: Warp, X: number, Y: number, inverse?: Mat3 | null): Point | null => {
  if (warp.kind === "homography") return inverse ? applyH(inverse, X, Y) : null;
  if (warp.kind === "translate") return { x: X - warp.tx, y: Y - warp.ty };
  const [a, b, tx, ty] = warp.s;
  const k = 1 / (a * a + b * b);
  const dx = X - tx;
  const dy = Y - ty;
  return fromCylinder(k * (a * dx + b * dy), k * (-b * dx + a * dy), warp.cx, warp.cy, warp.f);
};

/* ------------------------------------------------------------------ matching pairs */

/** The fewest matches a homography must explain for two photos to count as overlapping. */
const MIN_INLIERS = 12;

/**
 * Whether a pair's homography is one a camera could produce: the photo's
 * outline stays in front of the camera, unfolded, and neither shrinks nor
 * grows past what a turn of the camera does.
 */
const plausible = (H: Mat3, a: Size): boolean => {
  const quad = [applyH(H, 0, 0), applyH(H, a.width, 0), applyH(H, a.width, a.height), applyH(H, 0, a.height)];
  if (quad.some((p) => !p)) return false;
  const q = quad as Point[];
  let area = 0;
  let sign = 0;
  for (let k = 0; k < 4; k += 1) {
    const p0 = q[k];
    const p1 = q[(k + 1) % 4];
    const p2 = q[(k + 2) % 4];
    area += p0.x * p1.y - p1.x * p0.y;
    const turn = Math.sign((p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x));
    if (turn === 0 || (sign !== 0 && turn !== sign)) return false;
    sign = turn;
  }
  const ratio = Math.abs(area / 2) / (a.width * a.height);
  return sign > 0 && ratio > 0.1 && ratio < 10;
};

/**
 * Every pair of photos matched, and kept where the matches agree on one
 * homography — enough of them, and enough of all the matches (Brown and
 * Lowe's test), that it is no coincidence.
 */
export const matchPairs = (features: readonly Features[], sizes: readonly Size[]): PairMatch[] => {
  const n = features.length;
  const pairs: PairMatch[] = [];
  const total = (n * (n - 1)) / 2;
  let done = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      done += 1;
      const matches = matchFeatures(features[i], features[j]);
      reportProgress(done / total);
      if (matches.length < MIN_INLIERS) continue;
      // About three working pixels, in the photo's own.
      const threshold = Math.max(2, (3 * Math.max(sizes[i].width, sizes[i].height)) / 800);
      const fit = ransacHomography(matches, threshold);
      if (!fit) continue;
      const count = fit.inliers.length;
      if (count < Math.max(MIN_INLIERS, 8 + 0.3 * matches.length)) continue;
      if (!plausible(fit.H, sizes[i])) continue;
      pairs.push({ i, j, H: fit.H, inliers: fit.inliers.map((k) => matches[k]) });
    }
  }
  return pairs;
};

/* ------------------------------------------------------------------ joining the photos */

/** The largest set of photos the overlapping pairs join, and the photo in the middle of it. */
export const largestGroup = (n: number, pairs: readonly PairMatch[]): { members: number[]; reference: number } => {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const p of pairs) parent[find(p.i)] = find(p.j);
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i += 1) groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
  // The largest; of two the same size, the one with the earlier photo.
  const members = [...groups.values()].sort((a, b) => b.length - a.length || a[0] - b[0])[0] ?? [];
  // The middle: the photo overlapping the others most.
  const weight = new Map<number, number>(members.map((m) => [m, 0]));
  for (const p of pairs) {
    if (!weight.has(p.i) || !weight.has(p.j)) continue;
    weight.set(p.i, (weight.get(p.i) ?? 0) + p.inliers.length);
    weight.set(p.j, (weight.get(p.j) ?? 0) + p.inliers.length);
  }
  let reference = members[0] ?? 0;
  for (const m of members) if ((weight.get(m) ?? 0) > (weight.get(reference) ?? 0)) reference = m;
  return { members, reference };
};

/**
 * The tree of strongest overlaps joining the group, walked out from the
 * reference: each photo with the photo it is placed from, and the
 * homography from it to that one.
 */
const spanningTree = (members: readonly number[], reference: number, pairs: readonly PairMatch[]) => {
  const inGroup = new Set(members);
  const edges = pairs.filter((p) => inGroup.has(p.i) && inGroup.has(p.j)).sort((a, b) => b.inliers.length - a.inliers.length);
  const parent = new Map<number, number>(members.map((m) => [m, m]));
  const find = (i: number): number => (parent.get(i) === i ? i : find(parent.get(i) as number));
  const adjacency = new Map<number, { to: number; H: Mat3 }[]>(members.map((m) => [m, []]));
  for (const e of edges) {
    const a = find(e.i);
    const b = find(e.j);
    if (a === b) continue;
    parent.set(a, b);
    const back = inv3(e.H);
    if (!back) continue;
    // From each end, the homography taking that end's pixels to the other's.
    adjacency.get(e.i)?.push({ to: e.j, H: e.H });
    adjacency.get(e.j)?.push({ to: e.i, H: back });
  }
  const order: { node: number; from: number; H: Mat3 }[] = [];
  const seen = new Set([reference]);
  const queue = [reference];
  while (queue.length) {
    const node = queue.shift() as number;
    for (const { to, H } of adjacency.get(node) ?? []) {
      if (seen.has(to)) continue;
      seen.add(to);
      // H takes `node` to `to`: placing `to` from `node` wants its inverse.
      const toNode = inv3(H);
      if (!toNode) continue;
      order.push({ node: to, from: node, H: toNode });
      queue.push(to);
    }
  }
  return order;
};

/** At most this many matches per pair go into the joint solutions: plenty, and quick. */
const SOLVE_MATCHES = 80;
const thin = (list: readonly Match[]): Match[] => {
  if (list.length <= SOLVE_MATCHES) return [...list];
  const step = list.length / SOLVE_MATCHES;
  return Array.from({ length: SOLVE_MATCHES }, (_, k) => list[Math.floor(k * step)]);
};

/* ------------------------------------------------------------------ perspective */

/**
 * The homographies refined together (Levenberg–Marquardt), so that every
 * overlap lines up at once rather than only the ones the tree used: matched
 * points from both photos of a pair should land on the same spot of the
 * reference's plane.
 */
const refineHomographies = (H: Map<number, number[]>, reference: number, pairs: readonly PairMatch[], sizes: readonly Size[]): Map<number, number[]> => {
  const others = [...H.keys()].filter((k) => k !== reference);
  if (others.length === 0) return H;
  // Worked in units of a typical photo, each measured from its centre: the numbers stay well scaled.
  const S = Math.max(...[...H.keys()].map((k) => Math.max(sizes[k].width, sizes[k].height)));
  const T = (k: number): Mat3 => [1 / S, 0, -sizes[k].width / 2 / S, 0, 1 / S, -sizes[k].height / 2 / S, 0, 0, 1];
  const Tinv = (k: number): Mat3 => [S, 0, sizes[k].width / 2, 0, S, sizes[k].height / 2, 0, 0, 1];
  const index = new Map(others.map((k, i) => [k, i]));
  const P = others.length * 8;
  const params = new Float64Array(P);
  others.forEach((k, i) => {
    const Hn = normalizeH(mul3(mul3(T(reference), H.get(k) as Mat3), Tinv(k)));
    for (let p = 0; p < 8; p += 1) params[i * 8 + p] = Hn[p];
  });
  const data = pairs
    .filter((p) => H.has(p.i) && H.has(p.j))
    .map((p) => {
      const Ti = T(p.i);
      const Tj = T(p.j);
      return {
        i: p.i,
        j: p.j,
        pts: thin(p.inliers).map((m) => ({
          a: { x: Ti[0] * m.a.x + Ti[2], y: Ti[4] * m.a.y + Ti[5] },
          b: { x: Tj[0] * m.b.x + Tj[2], y: Tj[4] * m.b.y + Tj[5] },
        })),
      };
    });

  const at = (k: number, x: number, y: number, v: Float64Array) => {
    if (k === reference) return { u: x, v: y, w: 1, base: -1 };
    const b = (index.get(k) as number) * 8;
    const w = v[b + 6] * x + v[b + 7] * y + 1;
    return { u: (v[b] * x + v[b + 1] * y + v[b + 2]) / w, v: (v[b + 3] * x + v[b + 4] * y + v[b + 5]) / w, w, base: b };
  };
  const cost = (v: Float64Array) => {
    let c = 0;
    for (const d of data) {
      for (const { a, b } of d.pts) {
        const p = at(d.i, a.x, a.y, v);
        const q = at(d.j, b.x, b.y, v);
        if (!(p.w > 1e-6 && q.w > 1e-6)) return Infinity;
        c += (p.u - q.u) ** 2 + (p.v - q.v) ** 2;
      }
    }
    return c;
  };

  let current = params;
  let currentCost = cost(current);
  if (!Number.isFinite(currentCost)) return H;
  let lambda = 1e-3;
  const JtJ = new Float64Array(P * P);
  const Jtr = new Float64Array(P);
  // One residual's derivatives: up to 16 non-zero entries.
  const cols = new Int32Array(16);
  const ju = new Float64Array(16);
  const jv = new Float64Array(16);
  for (let iteration = 0; iteration < 20; iteration += 1) {
    JtJ.fill(0);
    Jtr.fill(0);
    for (const d of data) {
      for (const { a, b } of d.pts) {
        const p = at(d.i, a.x, a.y, current);
        const q = at(d.j, b.x, b.y, current);
        const ru = p.u - q.u;
        const rv = p.v - q.v;
        let m = 0;
        const derive = (e: { u: number; v: number; w: number; base: number }, x: number, y: number, sign: number) => {
          if (e.base < 0) return;
          const iw = sign / e.w;
          const entries: [number, number, number][] = [
            [0, x * iw, 0],
            [1, y * iw, 0],
            [2, iw, 0],
            [3, 0, x * iw],
            [4, 0, y * iw],
            [5, 0, iw],
            [6, -e.u * x * iw, -e.v * x * iw],
            [7, -e.u * y * iw, -e.v * y * iw],
          ];
          for (const [k, du, dv] of entries) {
            cols[m] = e.base + k;
            ju[m] = du;
            jv[m] = dv;
            m += 1;
          }
        };
        derive(p, a.x, a.y, 1);
        derive(q, b.x, b.y, -1);
        for (let r = 0; r < m; r += 1) {
          Jtr[cols[r]] += ju[r] * ru + jv[r] * rv;
          for (let c = 0; c < m; c += 1) JtJ[cols[r] * P + cols[c]] += ju[r] * ju[c] + jv[r] * jv[c];
        }
      }
    }
    let improved = false;
    for (let attempt = 0; attempt < 6 && !improved; attempt += 1) {
      const A = new Float64Array(JtJ);
      for (let k = 0; k < P; k += 1) A[k * P + k] += lambda * (JtJ[k * P + k] + 1e-9);
      const step = solve(A, Jtr.map((g) => -g), P);
      if (!step) {
        lambda *= 10;
        continue;
      }
      const next = current.map((v, k) => v + step[k]);
      const nextCost = cost(next);
      if (nextCost < currentCost) {
        const gain = (currentCost - nextCost) / Math.max(currentCost, 1e-30);
        current = next;
        currentCost = nextCost;
        lambda = Math.max(lambda / 3, 1e-9);
        improved = true;
        if (gain < 1e-7) iteration = Infinity;
      } else lambda *= 4;
    }
    if (!improved) break;
  }
  const out = new Map<number, number[]>([[reference, [...IDENTITY]]]);
  for (const k of others) {
    const b = (index.get(k) as number) * 8;
    const Hn: Mat3 = [current[b], current[b + 1], current[b + 2], current[b + 3], current[b + 4], current[b + 5], current[b + 6], current[b + 7], 1];
    out.set(k, normalizeH(mul3(mul3(Tinv(reference), Hn), T(k))));
  }
  return out;
};

/** The photos on the reference's plane: chained along the tree, then refined together. */
const perspectiveWarps = (members: readonly number[], reference: number, pairs: readonly PairMatch[], sizes: readonly Size[]): Map<number, number[]> => {
  const H = new Map<number, number[]>([[reference, [...IDENTITY]]]);
  for (const step of spanningTree(members, reference, pairs)) {
    const base = H.get(step.from);
    if (base) H.set(step.node, normalizeH(mul3(base, step.H)));
  }
  return refineHomographies(H, reference, pairs, sizes);
};

/**
 * Whether the perspective layout is one worth showing: no photo folded over
 * or behind the camera, none stretched past a few times its size.
 */
export const perspectiveSane = (H: ReadonlyMap<number, Mat3>, sizes: readonly Size[]): boolean => {
  for (const [k, m] of H) {
    const { width: w, height: h } = sizes[k];
    const quad = [applyH(m, 0, 0), applyH(m, w, 0), applyH(m, w, h), applyH(m, 0, h)];
    if (quad.some((p) => !p)) return false;
    const q = quad as Point[];
    let area = 0;
    let sign = 0;
    for (let i = 0; i < 4; i += 1) {
      const p0 = q[i];
      const p1 = q[(i + 1) % 4];
      const p2 = q[(i + 2) % 4];
      area += p0.x * p1.y - p1.x * p0.y;
      const cross = Math.sign((p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x));
      if (sign === 0) sign = cross;
      else if (cross !== sign) return false;
    }
    const ratio = Math.abs(area / 2) / (w * h);
    if (!(ratio > 0.15 && ratio < 4)) return false;
  }
  return true;
};

/* ------------------------------------------------------------------ cylindrical and reposition */

/**
 * Each photo's move (and, with `similarity`, turn and change of size) solved
 * for all the photos at once by least squares, the reference held still:
 * matched points, mapped by `toPlane`, should meet.
 */
const solvePlacements = (
  members: readonly number[],
  reference: number,
  pairs: readonly PairMatch[],
  toPlane: (k: number, p: Point) => Point,
  similarity: boolean
): { s: Map<number, [number, number, number, number]>; rms: number } | null => {
  const others = members.filter((m) => m !== reference);
  const index = new Map(others.map((k, i) => [k, i]));
  const per = similarity ? 4 : 2;
  const P = others.length * per;
  const fixed = (k: number) => k === reference;
  if (P === 0) return { s: new Map([[reference, [1, 0, 0, 0]]]), rms: 0 };
  const A = new Float64Array(P * P);
  const rhs = new Float64Array(P);
  const inGroup = new Set(members);
  const used = pairs.filter((p) => inGroup.has(p.i) && inGroup.has(p.j));
  const mapped = used.map((p) => ({ i: p.i, j: p.j, pts: thin(p.inliers).map((m) => ({ a: toPlane(p.i, m.a), b: toPlane(p.j, m.b) })) }));
  // A residual row: coefficients over the unknowns, and the constant part (residual = row · x + c).
  const cols: number[] = [];
  const vals: number[] = [];
  const addRow = (c: number) => {
    for (let r = 0; r < cols.length; r += 1) {
      rhs[cols[r]] -= vals[r] * c;
      for (let q = 0; q < cols.length; q += 1) A[cols[r] * P + cols[q]] += vals[r] * vals[q];
    }
    cols.length = 0;
    vals.length = 0;
  };
  for (const d of mapped) {
    for (const { a, b } of d.pts) {
      // x: (a_i·ax − b_i·ay + tx_i) − (a_j·bx − b_j·by + tx_j); y likewise.
      for (const axis of [0, 1]) {
        let c = 0;
        for (const [k, p, sign] of [
          [d.i, a, 1],
          [d.j, b, -1],
        ] as [number, Point, number][]) {
          if (fixed(k)) {
            c += sign * (axis === 0 ? p.x : p.y);
            continue;
          }
          const base = (index.get(k) as number) * per;
          if (similarity) {
            // [a, b, tx, ty]
            cols.push(base, base + 1, base + 2 + axis);
            vals.push(sign * (axis === 0 ? p.x : p.y), sign * (axis === 0 ? -p.y : p.x), sign);
          } else {
            cols.push(base + axis);
            vals.push(sign);
            c += sign * (axis === 0 ? p.x : p.y);
          }
        }
        addRow(c);
      }
    }
  }
  // A whisper of a pull towards "unchanged", so a weakly tied photo can't drift off.
  for (let k = 0; k < P; k += 1) {
    A[k * P + k] += 1e-6;
    if (similarity && k % 4 === 0) {
      A[k * P + k] += 1e-3;
      rhs[k] += 1e-3;
    }
  }
  const x = solve(A, rhs, P);
  if (!x || !x.every(Number.isFinite)) return null;
  const s = new Map<number, [number, number, number, number]>([[reference, [1, 0, 0, 0]]]);
  for (const k of others) {
    const b = (index.get(k) as number) * per;
    s.set(k, similarity ? [x[b], x[b + 1], x[b + 2], x[b + 3]] : [1, 0, x[b], x[b + 1]]);
  }
  let sum = 0;
  let count = 0;
  const place = (k: number, p: Point) => {
    const [a, b, tx, ty] = s.get(k) as [number, number, number, number];
    return { x: a * p.x - b * p.y + tx, y: b * p.x + a * p.y + ty };
  };
  for (const d of mapped) {
    for (const { a, b } of d.pts) {
      const p = place(d.i, a);
      const q = place(d.j, b);
      sum += (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
      count += 1;
    }
  }
  return { s, rms: count ? Math.sqrt(sum / count) : 0 };
};

/**
 * The focal length the photos were taken at, in px: what their homographies
 * say, where they say it, and otherwise whatever lines them up best on the
 * cylinder.
 */
const cylindricalWarps = (members: readonly number[], reference: number, pairs: readonly PairMatch[], sizes: readonly Size[]) => {
  const inGroup = new Set(members);
  const estimates: number[] = [];
  for (const p of pairs) {
    if (!inGroup.has(p.i) || !inGroup.has(p.j)) continue;
    // Measured from each photo's centre, as the estimate wants.
    const Hc = mul3(mul3(translation(-sizes[p.j].width / 2, -sizes[p.j].height / 2), p.H), translation(sizes[p.i].width / 2, sizes[p.i].height / 2));
    const f = focalFromHomography(Hc);
    if (f) estimates.push(f);
  }
  const D = members.reduce((m, k) => Math.max(m, sizes[k].width, sizes[k].height), 0);
  estimates.sort((a, b) => a - b);
  const median = estimates.length ? estimates[Math.floor(estimates.length / 2)] : null;
  const candidates = [0.5, 0.6, 0.72, 0.85, 1, 1.2, 1.45, 1.8, 2.3, 3].map((k) => k * D);
  if (median && median > 0.3 * D && median < 6 * D) candidates.push(median);
  let best: { f: number; s: Map<number, [number, number, number, number]>; rms: number } | null = null;
  for (const f of candidates) {
    const placed = solvePlacements(members, reference, pairs, (k, p) => toCylinder(p.x, p.y, sizes[k].width / 2, sizes[k].height / 2, f), true);
    if (!placed) continue;
    // A focal length the photos' own homographies agree with is preferred, other things nearly equal.
    const score = placed.rms * (f === median ? 0.97 : 1);
    if (!best || score < best.rms) best = { f, s: placed.s, rms: score };
  }
  return best;
};

/* ------------------------------------------------------------------ all of it */

export interface Alignment {
  layout: ResolvedLayout;
  /** The photos in the panorama, in the order given. */
  members: number[];
  /** Photos that overlap none of the others and were left out. */
  dropped: number[];
  /** Each member's warp, in the order of `members`. */
  warps: Warp[];
  /** Px, for the cylindrical layout. */
  focal?: number;
  /** Things the photographer should know: a layout that could not be used, say. */
  notes: ("perspectiveTooWide" | "perspectiveFailed")[];
}

/** How wide (radians) a panorama can be before Auto chooses the cylinder over the plane. */
const AUTO_MAX_SPAN = 1.75;

/** Puts the photos in place, or says why it can't (fewer than two overlap). */
export const align = (features: readonly Features[], sizes: readonly Size[], layout: Layout, pairs?: readonly PairMatch[]): Alignment | null => {
  const matched = pairs ?? matchPairs(features, sizes);
  const { members, reference } = largestGroup(features.length, matched);
  if (members.length < 2) return null;
  const dropped = features.map((_, i) => i).filter((i) => !members.includes(i));
  const notes: Alignment["notes"] = [];
  const result = (resolved: ResolvedLayout, warps: Map<number, Warp>, focal?: number): Alignment => ({
    layout: resolved,
    members,
    dropped,
    warps: members.map((m) => warps.get(m) as Warp),
    ...(focal ? { focal } : {}),
    notes,
  });

  if (layout === "reposition") {
    const placed = solvePlacements(members, reference, matched, (k, p) => ({ x: p.x - sizes[k].width / 2, y: p.y - sizes[k].height / 2 }), false);
    if (!placed) return null;
    const warps = new Map<number, Warp>();
    for (const m of members) {
      const [, , tx, ty] = placed.s.get(m) as [number, number, number, number];
      warps.set(m, { kind: "translate", tx: tx - sizes[m].width / 2, ty: ty - sizes[m].height / 2 });
    }
    return result("reposition", warps);
  }

  const cylinder = () => {
    const c = cylindricalWarps(members, reference, matched, sizes);
    if (!c) return null;
    const warps = new Map<number, Warp>();
    for (const m of members) warps.set(m, { kind: "cylinder", f: c.f, cx: sizes[m].width / 2, cy: sizes[m].height / 2, s: c.s.get(m) as [number, number, number, number] });
    return { warps, f: c.f };
  };

  if (layout === "cylindrical") {
    const c = cylinder();
    return c ? result("cylindrical", c.warps, c.f) : null;
  }

  const H = perspectiveWarps(members, reference, matched, sizes);
  const complete = members.every((m) => H.has(m));
  const sane = complete && perspectiveSane(H, sizes);
  if (layout === "perspective" && sane) {
    return result("perspective", new Map([...H].map(([k, m]) => [k, { kind: "homography", H: m } as Warp])));
  }
  const c = cylinder();
  if (!c) {
    if (!sane) return null;
    return result("perspective", new Map([...H].map(([k, m]) => [k, { kind: "homography", H: m } as Warp])));
  }
  if (layout === "perspective") {
    notes.push(complete ? "perspectiveTooWide" : "perspectiveFailed");
    return result("cylindrical", c.warps, c.f);
  }
  // Auto: the plane while the panorama is narrow enough to keep it undistorted, else the cylinder.
  let left = Infinity;
  let right = -Infinity;
  for (const m of members) {
    const w = c.warps.get(m) as Warp;
    for (const [x, y] of [
      [0, sizes[m].height / 2],
      [sizes[m].width, sizes[m].height / 2],
    ]) {
      const p = forward(w, x, y);
      if (!p) continue;
      left = Math.min(left, p.x);
      right = Math.max(right, p.x);
    }
  }
  const span = (right - left) / c.f;
  if (sane && span < AUTO_MAX_SPAN) return result("perspective", new Map([...H].map(([k, m]) => [k, { kind: "homography", H: m } as Warp])));
  return result("cylindrical", c.warps, c.f);
};
