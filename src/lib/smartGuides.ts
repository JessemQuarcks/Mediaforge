/**
 * Smart guides: while layers are dragged, their edges and centre line up
 * with other layers, the label's edges and centre, and the manual guides —
 * and they can drop into place at an equal gap from their neighbours. All in
 * label millimetres; nothing here touches the DOM.
 */

export interface SnapBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Axis = "x" | "y";

/**
 * An alignment line to draw. `axis: "x"` is a vertical line at x = `at`
 * running from y = `from` to `to`; `axis: "y"` is the horizontal equivalent.
 */
export interface SmartLine {
  axis: Axis;
  at: number;
  from: number;
  to: number;
}

/**
 * One gap in a run of equally spaced layers. `axis: "x"` spans x = `from`
 * to `to`, drawn at y = `at`; `size` is `to - from`.
 */
export interface GapHint {
  axis: Axis;
  from: number;
  to: number;
  at: number;
  size: number;
}

export interface SmartHints {
  lines: SmartLine[];
  gaps: GapHint[];
}

/** What a drag can snap to. */
export interface SnapScene {
  /** The label's size, mm. */
  canvas: { width: number; height: number };
  /** The other layers (not the ones being moved), as their on-screen bounds. */
  boxes: SnapBox[];
  /** Manual guide positions, when Snap to guides is on; null otherwise. */
  guides: { xs: number[]; ys: number[] } | null;
  /** Smart guides on: snap to layers, the label and equal spacing, and show hints. */
  smart: boolean;
}

/* ---------- one axis at a time ---------- */

interface Span {
  lo: number;
  hi: number;
}

const along = (b: SnapBox, axis: Axis): Span =>
  axis === "x" ? { lo: b.x, hi: b.x + b.width } : { lo: b.y, hi: b.y + b.height };
const across = (b: SnapBox, axis: Axis): Span => along(b, axis === "x" ? "y" : "x");
const mid = (s: Span) => (s.lo + s.hi) / 2;
const stops = (s: Span) => [s.lo, mid(s), s.hi];

/** Overlapping (or touching, within `slack`) on the cross axis: in the same row or column. */
const sameRow = (a: SnapBox, b: SnapBox, axis: Axis, slack = 0) => {
  const p = across(a, axis);
  const q = across(b, axis);
  return p.lo < q.hi + slack && q.lo < p.hi + slack;
};

/**
 * Gaps between neighbours in `row`: for each box, the gap to the nearest box
 * starting at or after its far edge. Overlapping boxes have no gap.
 */
const rowGaps = (row: SnapBox[], axis: Axis): { a: SnapBox; b: SnapBox; size: number }[] => {
  const out: { a: SnapBox; b: SnapBox; size: number }[] = [];
  for (const a of row) {
    const end = along(a, axis).hi;
    let next: SnapBox | null = null;
    for (const b of row) {
      if (b === a) continue;
      const lo = along(b, axis).lo;
      if (lo >= end && (!next || lo < along(next, axis).lo)) next = b;
    }
    if (next) {
      const size = along(next, axis).lo - end;
      if (size > 0) out.push({ a, b: next, size });
    }
  }
  return out;
};

/** The other layers in the moving box's row, split into those before it and those after it. */
const neighbours = (box: SnapBox, scene: SnapScene, axis: Axis) => {
  const m = along(box, axis);
  const centre = mid(m);
  const row = scene.boxes.filter((b) => sameRow(b, box, axis));
  // Before: wholly on the near side of the moving box's centre, and starting before it.
  const before = row.filter((b) => along(b, axis).hi < centre && along(b, axis).lo < m.lo);
  const after = row.filter((b) => along(b, axis).lo > centre && along(b, axis).hi > m.hi);
  const prev = before.reduce<SnapBox | null>((p, b) => (!p || along(b, axis).hi > along(p, axis).hi ? b : p), null);
  const next = after.reduce<SnapBox | null>((p, b) => (!p || along(b, axis).lo < along(p, axis).lo ? b : p), null);
  // Gaps between the other layers — not the one the moving box sits in.
  const gaps = rowGaps(row, axis).filter((g) => !(along(g.a, axis).hi < m.hi && along(g.b, axis).lo > m.lo));
  return { row, prev, next, gaps };
};

/** Where the moving box's near edge (`lo`) could go to sit at an equal gap. */
const spacingTargets = (box: SnapBox, scene: SnapScene, axis: Axis): number[] => {
  const size = along(box, axis).hi - along(box, axis).lo;
  const { prev, next, gaps } = neighbours(box, scene, axis);
  const out: number[] = [];
  // Centred between the two neighbours.
  if (prev && next) {
    const room = along(next, axis).lo - along(prev, axis).hi;
    if (room > size) out.push((along(prev, axis).hi + along(next, axis).lo - size) / 2);
  }
  // Carrying on a gap that already exists in the row.
  for (const g of gaps) {
    if (prev) out.push(along(prev, axis).hi + g.size);
    if (next) out.push(along(next, axis).lo - g.size - size);
  }
  return out;
};

/** The smallest shift (within `tol`) that lines the box up on one axis, or null. */
const snapAxis = (box: SnapBox, scene: SnapScene, axis: Axis, tol: number): number | null => {
  const m = along(box, axis);
  const edges = stops(m);
  const lines: number[] = [];
  if (scene.guides) lines.push(...(axis === "x" ? scene.guides.xs : scene.guides.ys));
  if (scene.smart) {
    const size = axis === "x" ? scene.canvas.width : scene.canvas.height;
    lines.push(0, size / 2, size);
    for (const b of scene.boxes) lines.push(...stops(along(b, axis)));
  }
  let best: number | null = null;
  const consider = (d: number) => {
    if (Math.abs(d) <= tol && (best === null || Math.abs(d) < Math.abs(best))) best = d;
  };
  for (const e of edges) for (const l of lines) consider(l - e);
  if (scene.smart) for (const lo of spacingTargets(box, scene, axis)) consider(lo - m.lo);
  return best;
};

/**
 * How far to shift `box` (where the drag has put it) so it clicks into place:
 * per axis, the nearest alignment or equal gap within `tol` mm, or null for
 * none. Axes not in `free` never snap.
 */
export const snapMove = (
  box: SnapBox,
  scene: SnapScene,
  tol: number,
  free: { x: boolean; y: boolean } = { x: true, y: true }
): { dx: number | null; dy: number | null } => ({
  dx: free.x ? snapAxis(box, scene, "x", tol) : null,
  dy: free.y ? snapAxis(box, scene, "y", tol) : null,
});

/* ---------- what to draw ---------- */

const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;

const alignLines = (box: SnapBox, scene: SnapScene, axis: Axis, eps: number): SmartLine[] => {
  const cross = across(box, axis);
  const crossSize = axis === "x" ? scene.canvas.height : scene.canvas.width;
  const size = axis === "x" ? scene.canvas.width : scene.canvas.height;
  // One line per position, stretched to cover everything lined up on it.
  const byAt = new Map<number, Span>();
  const add = (at: number, span: Span) => {
    const key = Math.round(at * 1000) / 1000;
    const cur = byAt.get(key);
    const lo = Math.min(span.lo, cross.lo, cur?.lo ?? Infinity);
    const hi = Math.max(span.hi, cross.hi, cur?.hi ?? -Infinity);
    byAt.set(key, { lo, hi });
  };
  const guideLines = scene.guides ? (axis === "x" ? scene.guides.xs : scene.guides.ys) : [];
  for (const e of stops(along(box, axis))) {
    for (const l of [0, size / 2, size, ...guideLines]) if (near(e, l, eps)) add(l, { lo: 0, hi: crossSize });
    for (const b of scene.boxes) {
      for (const s of stops(along(b, axis))) if (near(e, s, eps)) add(s, across(b, axis));
    }
  }
  return [...byAt].map(([at, s]) => ({ axis, at, from: s.lo, to: s.hi }));
};

/** Where on the cross axis to draw a gap between `a` and `b`: the middle of what they share. */
const gapAt = (a: SnapBox, b: SnapBox, axis: Axis) => {
  const p = across(a, axis);
  const q = across(b, axis);
  const lo = Math.max(p.lo, q.lo);
  const hi = Math.min(p.hi, q.hi);
  return hi >= lo ? (lo + hi) / 2 : (mid(p) + mid(q)) / 2;
};

const spacingGaps = (box: SnapBox, scene: SnapScene, axis: Axis, eps: number): GapHint[] => {
  const { prev, next, gaps } = neighbours(box, scene, axis);
  const m = along(box, axis);
  const out: GapHint[] = [];
  const push = (a: SnapBox, b: SnapBox) => {
    const from = along(a, axis).hi;
    const to = along(b, axis).lo;
    if (out.some((g) => near(g.from, from, eps) && near(g.to, to, eps))) return;
    out.push({ axis, from, to, at: gapAt(a, b, axis), size: to - from });
  };
  const left = prev ? m.lo - along(prev, axis).hi : 0;
  const right = next ? along(next, axis).lo - m.hi : 0;
  for (const [side, size] of [["prev", left], ["next", right]] as const) {
    if (!(size > eps)) continue;
    const same = gaps.filter((g) => near(g.size, size, eps));
    const other = side === "prev" ? right : left;
    const balanced = other > eps && near(other, size, eps);
    if (same.length === 0 && !balanced) continue;
    if (side === "prev" && prev) push(prev, box);
    if (side === "next" && next) push(box, next);
    if (balanced && prev && next) {
      push(prev, box);
      push(box, next);
    }
    for (const g of same) push(g.a, g.b);
  }
  return out;
};

/**
 * The smart guides to show for `box` where it now sits: lines through every
 * edge or centre it shares (within `eps` mm) with another layer, the label or
 * a manual guide, and every gap in a run of equal spacing it is part of.
 */
export const smartHints = (box: SnapBox, scene: SnapScene, eps: number): SmartHints => {
  if (!scene.smart) return { lines: [], gaps: [] };
  return {
    lines: [...alignLines(box, scene, "x", eps), ...alignLines(box, scene, "y", eps)],
    gaps: [...spacingGaps(box, scene, "x", eps), ...spacingGaps(box, scene, "y", eps)],
  };
};

/** The axis-aligned box around a set of points. */
export const boundsOfPoints = (pts: { x: number; y: number }[]): SnapBox | null => {
  if (pts.length === 0) return null;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
};
