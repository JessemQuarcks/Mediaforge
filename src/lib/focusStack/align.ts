/**
 * Lining up the frames of a focus stack. Refocusing a lens changes its
 * magnification a little ("focus breathing"), and a camera nudged between
 * frames shifts or turns the picture: each frame differs from the others by
 * a scale, a turn and a shift — a similarity — and that is what is fitted,
 * rather than the panorama's full perspective, which blurred frames give
 * too little to pin down.
 *
 * Each frame is matched to the reference (the middle one) by the features
 * they share; a frame focused so differently that it shares too few is
 * matched to its neighbour instead, which already is aligned. That gives a
 * first placing, which is then corrected by comparing the pictures
 * themselves (`direct.ts`) — the step that still works when two frames are
 * sharp in quite different places, and that settles the last fraction of a
 * pixel. Pure: tested on frames made in the test.
 */
import type { Features, Rgba } from "../panorama/features";
import { detectFeatures, matchFeatures, toGray } from "../panorama/features";
import { refineSimilarity } from "./direct";
import type { Match } from "../panorama/geometry";
import { seededRandom } from "../panorama/geometry";

/**
 * A similarity: x′ = a·x − b·y + tx, y′ = b·x + a·y + ty
 * (a = s·cos θ, b = s·sin θ).
 */
export interface Similarity {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

export const IDENTITY: Similarity = { a: 1, b: 0, tx: 0, ty: 0 };

export const applySimilarity = (s: Similarity, x: number, y: number) => ({ x: s.a * x - s.b * y + s.tx, y: s.b * x + s.a * y + s.ty });

/** `outer` after `inner`. */
export const composeSimilarity = (outer: Similarity, inner: Similarity): Similarity => ({
  a: outer.a * inner.a - outer.b * inner.b,
  b: outer.b * inner.a + outer.a * inner.b,
  tx: outer.a * inner.tx - outer.b * inner.ty + outer.tx,
  ty: outer.b * inner.tx + outer.a * inner.ty + outer.ty,
});

export const invertSimilarity = (s: Similarity): Similarity => {
  const d = s.a * s.a + s.b * s.b || 1;
  const a = s.a / d;
  const b = -s.b / d;
  return { a, b, tx: -(a * s.tx - b * s.ty), ty: -(b * s.tx + a * s.ty) };
};

export const scaleOf = (s: Similarity) => Math.hypot(s.a, s.b);

/** The similarity that best takes each match's `a` to its `b` (least squares); null for fewer than two, or all in one spot. */
export const fitSimilarity = (matches: readonly Match[]): Similarity | null => {
  const n = matches.length;
  if (n < 2) return null;
  let ax = 0;
  let ay = 0;
  let bx = 0;
  let by = 0;
  for (const m of matches) {
    ax += m.a.x;
    ay += m.a.y;
    bx += m.b.x;
    by += m.b.y;
  }
  ax /= n;
  ay /= n;
  bx /= n;
  by /= n;
  let dot = 0;
  let cross = 0;
  let spread = 0;
  for (const m of matches) {
    const px = m.a.x - ax;
    const py = m.a.y - ay;
    const qx = m.b.x - bx;
    const qy = m.b.y - by;
    dot += px * qx + py * qy;
    cross += px * qy - py * qx;
    spread += px * px + py * py;
  }
  if (spread < 1e-9) return null;
  const a = dot / spread;
  const b = cross / spread;
  return { a, b, tx: bx - (a * ax - b * ay), ty: by - (b * ax + a * ay) };
};

const error2 = (s: Similarity, m: Match) => {
  const p = applySimilarity(s, m.a.x, m.a.y);
  return (p.x - m.b.x) ** 2 + (p.y - m.b.y) ** 2;
};

/** Frames of one stack differ by little: a fit that says otherwise is a wrong one. */
const plausible = (s: Similarity) => {
  const k = scaleOf(s);
  return k > 0.7 && k < 1.43 && Math.abs(Math.atan2(s.b, s.a)) < 0.35;
};

export interface SimilarityFit {
  similarity: Similarity;
  inliers: number;
}

/**
 * The similarity most of the matches agree on: two matches at a time are
 * tried, and the one that explains the most (within `threshold` px) is
 * refitted to all it explains.
 */
export const ransacSimilarity = (matches: readonly Match[], threshold: number, iterations = 400): SimilarityFit | null => {
  const n = matches.length;
  if (n < 3) return null;
  const random = seededRandom(n * 7919 + 3);
  const t2 = threshold * threshold;
  let best: number[] = [];
  for (let it = 0; it < iterations; it += 1) {
    const i = Math.floor(random() * n);
    let j = Math.floor(random() * n);
    if (j === i) j = (j + 1) % n;
    const s = fitSimilarity([matches[i], matches[j]]);
    if (!s || !plausible(s)) continue;
    const inliers: number[] = [];
    for (let k = 0; k < n; k += 1) if (error2(s, matches[k]) < t2) inliers.push(k);
    if (inliers.length > best.length) best = inliers;
  }
  if (best.length < 3) return null;
  let fit = fitSimilarity(best.map((k) => matches[k]));
  // Refitted to what it explains, twice: that settles it.
  for (let pass = 0; pass < 2 && fit; pass += 1) {
    const s = fit;
    const next: number[] = [];
    for (let k = 0; k < n; k += 1) if (error2(s, matches[k]) < t2) next.push(k);
    if (next.length < 3) break;
    best = next;
    fit = fitSimilarity(next.map((k) => matches[k]));
  }
  return fit && plausible(fit) ? { similarity: fit, inliers: best.length } : null;
};

/** A fit is believed with at least this many matches behind it. */
export const MIN_INLIERS = 10;

export interface StackAlignment {
  /** Which frame the others are brought to. */
  reference: number;
  /** For each frame, the similarity that takes its pixels to the reference's. */
  transforms: Similarity[];
  /** Frames (by index) that could not be matched and were left where they are. */
  unaligned: number[];
}

/**
 * Every frame's place on the reference frame. `longSide` is the frames'
 * longer side, px: a match counts when it lands within a 400th of it.
 */
export const alignStack = (features: readonly Features[], longSide: number): StackAlignment => {
  const n = features.length;
  const reference = Math.floor((n - 1) / 2);
  const threshold = Math.max(1.5, longSide / 400);
  const transforms: (Similarity | null)[] = features.map(() => null);
  transforms[reference] = IDENTITY;
  const pair = (from: number, to: number): SimilarityFit | null => {
    const fit = ransacSimilarity(matchFeatures(features[from], features[to]), threshold);
    return fit && fit.inliers >= MIN_INLIERS ? fit : null;
  };
  const unaligned: number[] = [];
  // Outwards from the reference, so a frame's neighbour on the way in is settled before it.
  const order = Array.from({ length: n }, (_, i) => i)
    .filter((i) => i !== reference)
    .sort((p, q) => Math.abs(p - reference) - Math.abs(q - reference));
  for (const i of order) {
    const direct = pair(i, reference);
    const neighbour = i < reference ? i + 1 : i - 1;
    const through = transforms[neighbour];
    // The neighbour is focused nearly alike, so shares more: taken when it explains clearly more of the frame.
    const stepped = neighbour !== reference && through ? pair(i, neighbour) : null;
    if (direct && (!stepped || direct.inliers * 2 >= stepped.inliers)) transforms[i] = direct.similarity;
    else if (stepped && through) transforms[i] = composeSimilarity(through, stepped.similarity);
    else unaligned.push(i);
  }
  return { reference, transforms: transforms.map((t) => t ?? IDENTITY), unaligned: unaligned.sort((p, q) => p - q) };
};

/** Frames as alike as this (normalised correlation, at the size they are compared at) are the same picture; less, and a frame is not taken to belong. */
const SAME_PICTURE = 0.5;

/**
 * The whole alignment of a stack: features for a first placing, then each
 * frame corrected against the reference directly. `step` is called as each
 * frame is done (to report progress, and to let the job be cancelled).
 */
export const alignFrames = async (photos: readonly Rgba[], step: (done: number, of: number) => Promise<void> = async () => {}): Promise<StackAlignment> => {
  const count = photos.length;
  const total = count * 2;
  const features: Features[] = [];
  for (let i = 0; i < count; i += 1) {
    features.push(detectFeatures(photos[i]));
    await step(i + 1, total);
  }
  const longSide = Math.max(...photos.map((p) => Math.max(p.width, p.height)));
  const first = alignStack(features, longSide);
  const lost = new Set(first.unaligned);
  const reference = toGray(photos[first.reference]);
  const transforms = [...first.transforms];
  const unaligned: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (i !== first.reference) {
      const fit = refineSimilarity(reference, toGray(photos[i]), transforms[i]);
      const better = fit.score > fit.before && plausible(fit.similarity);
      const score = better ? fit.score : fit.before;
      if (better) transforms[i] = fit.similarity;
      // A frame no features placed is taken on the pictures' own word, when they are clearly one picture.
      if (lost.has(i) && score < SAME_PICTURE) {
        transforms[i] = IDENTITY;
        unaligned.push(i);
      }
    }
    await step(count + i + 1, total);
  }
  return { reference: first.reference, transforms, unaligned };
};
