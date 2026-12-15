/**
 * Boolean operations on vector paths: unite, subtract, intersect and exclude,
 * giving one outline that is still an ordinary, editable path.
 *
 * The result is made of the operands' own curves. Every segment is cut where
 * it meets another, each piece is kept or dropped by what lies on its two
 * sides, and the pieces kept are joined into loops — so a circle's arc stays
 * that exact arc, and the only new anchors are where outlines cross.
 *
 * A piece is on the result's edge when the result is filled on one side of
 * it and empty on the other. That one rule covers every operation, shared
 * edges (two rectangles side by side unite without a seam between them) and
 * outlines that cross themselves.
 *
 * Geometry this fine is easy to get wrong in corners nobody thought of, so
 * `sameArea` checks a result against the pixels the operations give when
 * simply painted (region.ts); callers fall back to keeping the components
 * with their operations — which always draws right — when the check fails.
 *
 * Pure: no document, no canvas.
 */
import type { PathOp, PathPoint, Subpath, VectorPath } from "../../types";
import type { Cubic, Pt } from "./bezier";
import { cubicAt, cubicTangent, isCollinear, isStraight, nearestOnCubic, segment, segmentCount, splitCubic } from "./bezier";
import type { Selection } from "../selection/mask";
import { applyOp, pathToSelection } from "./region";
import { tr } from "../../i18n";

/** A closed outline as a chain of cubics. */
type Loop = Cubic[];

/** A set of outlines filled by the even-odd rule. `clean` ones don't cross themselves or each other. */
interface Area {
  loops: Loop[];
  clean: boolean;
}

/** Thrown inside the engine when the geometry can't be resolved; callers see null. */
class Unresolved extends Error {}

/* ---------------------------------------------------------------------------
 * Small geometry
 * ------------------------------------------------------------------------ */

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x;
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const len = (a: Pt) => Math.hypot(a.x, a.y);
const distance = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** The part of a cubic from t0 to t1 (t0 < t1). */
const subCubic = (c: Cubic, t0: number, t1: number): Cubic => {
  const right = t0 > 0 ? splitCubic(c, t0)[1] : c;
  return t1 < 1 ? splitCubic(right, (t1 - t0) / (1 - t0))[0] : right;
};

const reverseCubic = (c: Cubic): Cubic => [c[3], c[2], c[1], c[0]];

/** How far the control points stray from the chord: the curve strays no further. */
const flatness = ([p0, c1, c2, p3]: Cubic) => {
  const d = sub(p3, p0);
  const l = len(d);
  const off = (c: Pt) => {
    if (l < 1e-12) return distance(c, p0);
    const t = dot(sub(c, p0), d) / (l * l);
    if (t <= 0) return distance(c, p0);
    if (t >= 1) return distance(c, p3);
    return Math.abs(cross(d, sub(c, p0))) / l;
  };
  return Math.max(off(c1), off(c2));
};

/** A cubic as a polyline within `tolerance` of it, without its first point. */
const flatten = (c: Cubic, tolerance: number, out: Pt[]) => {
  if (isStraight(c)) {
    out.push(c[3]);
    return;
  }
  const control = distance(c[0], c[1]) + distance(c[1], c[2]) + distance(c[2], c[3]);
  const n = Math.min(2048, Math.max(2, Math.ceil(Math.sqrt((0.75 * control) / tolerance))));
  for (let i = 1; i <= n; i += 1) out.push(cubicAt(c, i / n));
};

const loopPolygon = (loop: Loop, tolerance: number): Pt[] => {
  const out: Pt[] = [];
  for (const c of loop) flatten(c, tolerance, out);
  return out;
};

/** Crossings of a ray from `p` to the right with a polygon: odd is inside. */
const crossings = (p: Pt, poly: Pt[]) => {
  let n = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) n += 1;
  }
  return n;
};

const polygonArea = (poly: Pt[]) => {
  let area = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) area += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
  return area / 2;
};

const result = (op: PathOp, a: boolean, b: boolean) => {
  switch (op) {
    case "combine":
      return a || b;
    case "subtract":
      return a && !b;
    case "intersect":
      return a && b;
    case "exclude":
      return a !== b;
  }
};

/* ---------------------------------------------------------------------------
 * Where segments meet
 * ------------------------------------------------------------------------ */

interface Tolerances {
  /** Points closer than this are one point. */
  point: number;
  /** A curve this close to its chord is treated as the chord, when looking for crossings. */
  flat: number;
  /** How far off a piece its two sides are sampled. */
  side: number;
  /** How closely outlines are followed when asking what a sample is inside. */
  polygon: number;
}

interface Meeting {
  ta: number;
  tb: number;
}

const boxesApart = (a: Cubic, b: Cubic, pad: number) => {
  let ax0 = Infinity;
  let ay0 = Infinity;
  let ax1 = -Infinity;
  let ay1 = -Infinity;
  for (const p of a) {
    if (p.x < ax0) ax0 = p.x;
    if (p.x > ax1) ax1 = p.x;
    if (p.y < ay0) ay0 = p.y;
    if (p.y > ay1) ay1 = p.y;
  }
  let bx0 = Infinity;
  let by0 = Infinity;
  let bx1 = -Infinity;
  let by1 = -Infinity;
  for (const p of b) {
    if (p.x < bx0) bx0 = p.x;
    if (p.x > bx1) bx1 = p.x;
    if (p.y < by0) by0 = p.y;
    if (p.y > by1) by1 = p.y;
  }
  return ax0 > bx1 + pad || bx0 > ax1 + pad || ay0 > by1 + pad || by0 > ay1 + pad;
};

/** Where two straight pieces meet, as fractions along each: a crossing, or the ends of a stretch they share. */
const meetLines = (a0: Pt, a1: Pt, b0: Pt, b1: Pt, tol: Tolerances, out: { s: number; u: number }[]) => {
  const da = sub(a1, a0);
  const db = sub(b1, b0);
  const la = len(da);
  const lb = len(db);
  if (la < 1e-14 || lb < 1e-14) return;
  const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const along = (p: Pt, o: Pt, d: Pt, l: number) => dot(sub(p, o), d) / (l * l);
  // Lying along each other: both ends of b within a point's width of a's line.
  const off0 = Math.abs(cross(da, sub(b0, a0))) / la;
  const off1 = Math.abs(cross(da, sub(b1, a0))) / la;
  if (off0 <= tol.point && off1 <= tol.point) {
    const s0 = along(b0, a0, da, la);
    const s1 = along(b1, a0, da, la);
    const pad = tol.point / la;
    const lo = Math.max(0, Math.min(s0, s1));
    const hi = Math.min(1, Math.max(s0, s1));
    if (hi < lo - pad) return;
    const at = (s: number) => {
      const p = { x: a0.x + da.x * s, y: a0.y + da.y * s };
      out.push({ s, u: clamp(along(p, b0, db, lb)) });
    };
    if (hi - lo <= pad) at(clamp((lo + hi) / 2));
    else {
      at(lo);
      at(hi);
    }
    return;
  }
  const denom = cross(da, db);
  if (Math.abs(denom) < 1e-14 * la * lb) return;
  const w = sub(b0, a0);
  const s = cross(w, db) / denom;
  const u = cross(w, da) / denom;
  const ps = tol.point / la;
  const pu = tol.point / lb;
  if (s < -ps || s > 1 + ps || u < -pu || u > 1 + pu) return;
  out.push({ s: clamp(s), u: clamp(u) });
};

/**
 * The parameter at which a nearly straight cubic is the fraction `s` of the
 * way along its chord. Not `s` itself: a straight segment whose handles sit
 * on its anchors (as every corner-to-corner line has them) moves slowly at
 * its ends and quickly in the middle.
 */
const paramAlong = (c: Cubic, s: number): number => {
  if (s <= 0) return 0;
  if (s >= 1) return 1;
  const d = sub(c[3], c[0]);
  const l2 = dot(d, d);
  if (l2 < 1e-28) return s;
  const a = dot(sub(c[1], c[0]), d) / l2;
  const b = dot(sub(c[2], c[0]), d) / l2;
  // Handles a third and two thirds along: the parameter is the fraction.
  if (Math.abs(a - 1 / 3) < 1e-12 && Math.abs(b - 2 / 3) < 1e-12) return s;
  const along = (t: number) => {
    const u = 1 - t;
    return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t;
  };
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (along(mid) < s) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
};

/** Most pairs of sub-curves looked at for one pair of segments before giving up. */
const PAIR_LIMIT = 60_000;

/** Every place two cubics meet, as parameters on each. */
const meetCubics = (a: Cubic, b: Cubic, tol: Tolerances): Meeting[] => {
  const out: Meeting[] = [];
  if (boxesApart(a, b, tol.point)) return out;
  const stack: { a: Cubic; a0: number; a1: number; b: Cubic; b0: number; b1: number }[] = [{ a, a0: 0, a1: 1, b, b0: 0, b1: 1 }];
  const lines: { s: number; u: number }[] = [];
  let looked = 0;
  while (stack.length) {
    const it = stack.pop()!;
    if (boxesApart(it.a, it.b, tol.point)) continue;
    looked += 1;
    if (looked > PAIR_LIMIT) throw new Unresolved("too many crossings");
    const fa = flatness(it.a) <= tol.flat || it.a1 - it.a0 < 1e-9;
    const fb = flatness(it.b) <= tol.flat || it.b1 - it.b0 < 1e-9;
    if (fa && fb) {
      lines.length = 0;
      meetLines(it.a[0], it.a[3], it.b[0], it.b[3], tol, lines);
      for (const m of lines) out.push({ ta: it.a0 + paramAlong(it.a, m.s) * (it.a1 - it.a0), tb: it.b0 + paramAlong(it.b, m.u) * (it.b1 - it.b0) });
      continue;
    }
    if (!fa && (fb || it.a1 - it.a0 >= it.b1 - it.b0)) {
      const [l, r] = splitCubic(it.a, 0.5);
      const mid = (it.a0 + it.a1) / 2;
      stack.push({ ...it, a: l, a1: mid }, { ...it, a: r, a0: mid });
    } else {
      const [l, r] = splitCubic(it.b, 0.5);
      const mid = (it.b0 + it.b1) / 2;
      stack.push({ ...it, b: l, b1: mid }, { ...it, b: r, b0: mid });
    }
  }
  return out;
};

/* ---------------------------------------------------------------------------
 * Points that are one point
 * ------------------------------------------------------------------------ */

class Vertices {
  readonly at: Pt[] = [];
  private parent: number[] = [];
  private cells = new Map<string, number[]>();
  constructor(private tolerance: number) {}

  /** The vertex `v` stands for, once vertices found to be the same place have been joined. */
  find(v: number): number {
    let root = v;
    while (this.parent[root] !== root) root = this.parent[root];
    while (this.parent[v] !== root) {
      const next = this.parent[v];
      this.parent[v] = root;
      v = next;
    }
    return root;
  }

  /** `a` and `b` are one place: where two outlines meet, as each of them has it. */
  join(a: number, b: number): number {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
    return Math.min(ra, rb);
  }

  /** The vertex at `p`: an existing one within the tolerance, else a new one. */
  id(p: Pt): number {
    const size = this.tolerance * 2;
    const cx = Math.floor(p.x / size);
    const cy = Math.floor(p.y / size);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const v of this.cells.get(`${cx + dx}:${cy + dy}`) ?? []) {
          if (distance(this.at[v], p) <= this.tolerance) return v;
        }
      }
    }
    const v = this.at.length;
    this.at.push({ x: p.x, y: p.y });
    this.parent.push(v);
    const key = `${cx}:${cy}`;
    const cell = this.cells.get(key);
    if (cell) cell.push(v);
    else this.cells.set(key, [v]);
    return v;
  }
}

/* ---------------------------------------------------------------------------
 * One operation
 * ------------------------------------------------------------------------ */

interface Seg {
  cubic: Cubic;
  /** 0: the area so far. 1: the area being applied. */
  side: 0 | 1;
  v0: number;
  v1: number;
  /** Places it is cut: parameter and the vertex there. */
  cuts: { t: number; v: number }[];
}

/** A piece of a segment, in the direction it is to be followed. */
interface Piece {
  seg: number;
  /** From parameter `from` to `to` (backwards when from > to). */
  from: number;
  to: number;
  v0: number;
  v1: number;
  cubic: Cubic;
}

const startDirection = (c: Cubic): Pt => {
  for (const p of [c[1], c[2], c[3]]) {
    const d = sub(p, c[0]);
    if (len(d) > 1e-12) return d;
  }
  return { x: 1, y: 0 };
};
const endDirection = (c: Cubic): Pt => {
  for (const p of [c[2], c[1], c[0]]) {
    const d = sub(c[3], p);
    if (len(d) > 1e-12) return d;
  }
  return { x: 1, y: 0 };
};

const tolerancesFor = (areas: Area[]): Tolerances | null => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const area of areas) {
    for (const loop of area.loops) {
      for (const c of loop) {
        for (const p of c) {
          if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
          if (p.x < x0) x0 = p.x;
          if (p.x > x1) x1 = p.x;
          if (p.y < y0) y0 = p.y;
          if (p.y > y1) y1 = p.y;
        }
      }
    }
  }
  const size = Math.hypot(x1 - x0, y1 - y0);
  if (!(size > 0)) return null;
  return { point: size * 1e-5, flat: size * 1e-6, side: size * 2e-5, polygon: size * 1e-6 };
};

/** `a` op `b`, as clean outlines. */
const operate = (a: Area, b: Area, op: PathOp): Area => {
  const tol = tolerancesFor([a, b]);
  if (!tol) return { loops: [], clean: true };
  const vertices = new Vertices(tol.point);

  const segs: Seg[] = [];
  const add = (area: Area, side: 0 | 1) => {
    for (const loop of area.loops) {
      for (const cubic of loop) {
        // An anchor placed twice makes a segment of no length: nothing to follow.
        if (cubic.every((p) => distance(p, cubic[0]) <= tol.point)) continue;
        segs.push({ cubic, side, v0: vertices.id(cubic[0]), v1: vertices.id(cubic[3]), cuts: [] });
      }
    }
  };
  add(a, 0);
  add(b, 1);

  // Cut every segment where it meets another. Outlines already clean have no crossings among themselves.
  const cleanSide = [a.clean, b.clean];
  for (let i = 0; i < segs.length; i += 1) {
    for (let j = i + 1; j < segs.length; j += 1) {
      const p = segs[i];
      const q = segs[j];
      if (p.side === q.side && cleanSide[p.side]) continue;
      for (const m of meetCubics(p.cubic, q.cubic, tol)) {
        const v = vertices.join(vertices.id(cubicAt(p.cubic, m.ta)), vertices.id(cubicAt(q.cubic, m.tb)));
        p.cuts.push({ t: m.ta, v });
        q.cuts.push({ t: m.tb, v });
      }
    }
  }
  // Joining may have made one place of several: everything is named by the place it stands for from here on.
  for (const s of segs) {
    s.v0 = vertices.find(s.v0);
    s.v1 = vertices.find(s.v1);
    for (const cut of s.cuts) cut.v = vertices.find(cut.v);
  }

  // What a point is inside, by the even-odd rule over each side's outlines.
  const polygons: Pt[][][] = [[], []];
  for (const [side, area] of [a, b].entries()) for (const loop of area.loops) polygons[side].push(loopPolygon(loop, tol.polygon));
  const inside = (p: Pt, side: number) => {
    let n = 0;
    for (const poly of polygons[side]) n += crossings(p, poly);
    return n % 2 === 1;
  };
  const filled = (p: Pt) => result(op, inside(p, 0), inside(p, 1));

  // The pieces on the result's edge, each turned so the result is on its left.
  const pieces: Piece[] = [];
  const twins = new Map<string, Cubic[]>();
  for (const [index, s] of segs.entries()) {
    s.cuts.sort((p, q) => p.t - q.t);
    const stops: { t: number; v: number }[] = [{ t: 0, v: s.v0 }];
    for (const cut of s.cuts) {
      if (cut.v === stops[stops.length - 1].v || cut.t <= stops[stops.length - 1].t) continue;
      stops.push(cut);
    }
    // The end is the end, whatever was found beside it.
    while (stops.length > 1 && stops[stops.length - 1].v === s.v1) stops.pop();
    stops.push({ t: 1, v: s.v1 });
    for (let k = 0; k + 1 < stops.length; k += 1) {
      const from = stops[k];
      const to = stops[k + 1];
      const cubic = subCubic(s.cubic, from.t, to.t);
      const reach = distance(cubic[0], cubic[1]) + distance(cubic[1], cubic[2]) + distance(cubic[2], cubic[3]);
      if (from.v === to.v && reach <= tol.point * 4) continue;
      const mid = cubicAt(cubic, 0.5);
      let tangent = cubicTangent(cubic, 0.5);
      if (len(tangent) < 1e-12) tangent = sub(cubic[3], cubic[0]);
      const l = len(tangent);
      if (l < 1e-12) continue;
      const step = Math.min(tol.side, reach / 4);
      const n = { x: (-tangent.y / l) * step, y: (tangent.x / l) * step };
      const left = filled({ x: mid.x + n.x, y: mid.y + n.y });
      const right = filled({ x: mid.x - n.x, y: mid.y - n.y });
      if (left === right) continue;
      // The same stretch from both outlines (a shared edge) is followed once.
      const key = from.v < to.v ? `${from.v}:${to.v}` : `${to.v}:${from.v}`;
      const seen = twins.get(key);
      if (seen?.some((other) => nearestOnCubic(other, mid).distance <= tol.side * 1.5)) continue;
      if (seen) seen.push(cubic);
      else twins.set(key, [cubic]);
      pieces.push(
        left
          ? { seg: index, from: from.t, to: to.t, v0: from.v, v1: to.v, cubic }
          : { seg: index, from: to.t, to: from.t, v0: to.v, v1: from.v, cubic: reverseCubic(cubic) }
      );
    }
  }

  // Join the pieces into loops, each vertex left by a piece that starts there.
  const leaving = new Map<number, number[]>();
  for (const [i, p] of pieces.entries()) {
    const list = leaving.get(p.v0);
    if (list) list.push(i);
    else leaving.set(p.v0, [i]);
  }
  const used = new Uint8Array(pieces.length);
  const chains: Piece[][] = [];
  for (let first = 0; first < pieces.length; first += 1) {
    if (used[first]) continue;
    const chain: Piece[] = [];
    let at = first;
    for (;;) {
      used[at] = 1;
      const piece = pieces[at];
      chain.push(piece);
      if (piece.v1 === pieces[first].v0) break;
      const options = (leaving.get(piece.v1) ?? []).filter((i) => !used[i]);
      if (options.length === 0) throw new Unresolved(tr("paths.boolean.anOutlineThatDoesntClose"));
      if (options.length === 1) at = options[0];
      else {
        // Where outlines touch at a point, turn as far left as there is a way: the loops then never cross.
        const come = endDirection(piece.cubic);
        let best = options[0];
        let bestTurn = -Infinity;
        for (const i of options) {
          const go = startDirection(pieces[i].cubic);
          const turn = Math.atan2(cross(come, go), dot(come, go));
          if (turn > bestTurn) {
            bestTurn = turn;
            best = i;
          }
        }
        at = best;
      }
    }
    chains.push(chain);
  }

  // Pieces cut from one segment and followed one after the other are that segment again.
  const loops: Loop[] = [];
  for (const chain of chains) {
    const runs: { seg: number; from: number; to: number; v0: number; v1: number }[] = [];
    for (const p of chain) {
      const last = runs[runs.length - 1];
      if (last && last.seg === p.seg && last.to === p.from && last.to > last.from === p.to > p.from) {
        last.to = p.to;
        last.v1 = p.v1;
      } else runs.push({ seg: p.seg, from: p.from, to: p.to, v0: p.v0, v1: p.v1 });
    }
    if (runs.length > 1) {
      const head = runs[0];
      const tail = runs[runs.length - 1];
      if (tail.seg === head.seg && tail.to === head.from && tail.to > tail.from === head.to > head.from) {
        head.from = tail.from;
        head.v0 = tail.v0;
        runs.pop();
      }
    }
    const drawn = runs.map((r) => {
      const c = r.from < r.to ? subCubic(segs[r.seg].cubic, r.from, r.to) : reverseCubic(subCubic(segs[r.seg].cubic, r.to, r.from));
      // Ends sit exactly on their vertices, so the loop closes without a gap.
      const cubic: Cubic = [vertices.at[r.v0], c[1], c[2], vertices.at[r.v1]];
      return { cubic, side: segs[r.seg].side, straight: isStraight(cubic) };
    });
    // Two straight edges, one from each shape, that carry on in one line are one edge: no anchor where they met.
    const loop: Loop = [];
    const sides: number[] = [];
    const inLine = (p: Cubic, q: Cubic) => {
      const d = sub(p[3], p[0]);
      const e = sub(q[3], q[0]);
      const l = len(d);
      return l > 0 && dot(d, e) > 0 && Math.abs(cross(d, sub(q[3], p[0]))) / l <= tol.flat;
    };
    for (const piece of drawn) {
      const last = loop[loop.length - 1];
      if (last && piece.straight && isStraight(last) && sides[sides.length - 1] !== piece.side && inLine(last, piece.cubic)) {
        loop[loop.length - 1] = [last[0], last[0], piece.cubic[3], piece.cubic[3]];
        sides[sides.length - 1] = -1;
      } else {
        loop.push(piece.straight ? [piece.cubic[0], piece.cubic[0], piece.cubic[3], piece.cubic[3]] : piece.cubic);
        sides.push(piece.side);
      }
    }
    if (loop.length > 2) {
      const head = loop[0];
      const tail = loop[loop.length - 1];
      if (isStraight(head) && isStraight(tail) && sides[0] !== sides[sides.length - 1] && inLine(tail, head)) {
        loop[0] = [tail[0], tail[0], head[3], head[3]];
        loop.pop();
      }
    }
    loops.push(loop);
  }
  return { loops, clean: true };
};

/* ---------------------------------------------------------------------------
 * Paths in, paths out
 * ------------------------------------------------------------------------ */

/** A component as a closed outline (an open one closes with a straight line, as it fills). */
const loopOf = (sp: Subpath): Loop | null => {
  if (sp.points.length < 2) return null;
  const loop: Loop = [];
  const n = segmentCount(sp);
  for (let i = 0; i < n; i += 1) loop.push(segment(sp, i));
  const first = sp.points[0];
  const last = sp.points[sp.points.length - 1];
  if (!sp.closed && distance(first, last) > 1e-12) {
    const a = { x: last.x, y: last.y };
    const b = { x: first.x, y: first.y };
    loop.push([a, a, b, b]);
  }
  return loop;
};

const EMPTY: Area = { loops: [], clean: true };

/** A path's own area: its components folded together by their operations. */
const areaOf = (path: VectorPath): Area => {
  let area = EMPTY;
  for (const sp of path.subpaths) {
    const loop = loopOf(sp);
    if (!loop) continue;
    area = operate(area, { loops: [loop], clean: false }, sp.op);
  }
  return area;
};

const round = (n: number) => {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
};
const rounded = (p: Pt): Pt => ({ x: round(p.x), y: round(p.y) });

/** Clean outlines as a path: outer edges combine, holes subtract, largest first so each comes after what holds it. */
const pathOf = (area: Area): VectorPath => {
  const tol = tolerancesFor([area]);
  if (!tol) return { subpaths: [] };
  const drawn = area.loops
    .map((loop) => {
      const polygon = loopPolygon(loop, tol.polygon);
      return { loop, polygon, size: Math.abs(polygonArea(polygon)) };
    })
    // A sliver thinner than a point's width is nothing.
    .filter((l) => l.size > tol.point * tol.point);
  drawn.sort((p, q) => q.size - p.size);
  const subpaths: Subpath[] = drawn.map((entry, i) => {
    // Inside an odd number of the others, it is a hole.
    const probe = cubicAt(entry.loop[0], 0.5);
    let depth = 0;
    for (const [j, other] of drawn.entries()) if (j !== i && crossings(probe, other.polygon) % 2 === 1) depth += 1;
    const points: PathPoint[] = entry.loop.map((c, k) => {
      const before = entry.loop[(k + entry.loop.length - 1) % entry.loop.length];
      const point: PathPoint = rounded(c[0]);
      if (!isStraight(before)) point.in = rounded(before[2]);
      if (!isStraight(c)) point.out = rounded(c[1]);
      if (point.in && point.out && isCollinear(point)) point.smooth = true;
      return point;
    });
    return { points, closed: true, op: depth % 2 === 1 ? "subtract" : "combine" };
  });
  return { subpaths };
};

/**
 * A path's components merged into one outline: the same area, drawn by
 * loops that neither cross nor overlap (holes as components that subtract).
 * Null when the geometry couldn't be resolved.
 */
export const mergeComponents = (path: VectorPath): VectorPath | null => {
  try {
    return pathOf(areaOf(path));
  } catch (error) {
    if (error instanceof Unresolved) return null;
    throw error;
  }
};

/**
 * Several paths as one: the first, with each of the others applied to it in
 * turn — united with it, subtracted from it, intersected with it, or
 * excluded where they overlap. Null when the geometry couldn't be resolved.
 */
export const combinePaths = (paths: VectorPath[], op: PathOp): VectorPath | null => {
  try {
    let area = EMPTY;
    for (const [i, path] of paths.entries()) {
      const next = areaOf(path);
      area = i === 0 ? next : operate(area, next, op);
    }
    return pathOf(area);
  } catch (error) {
    if (error instanceof Unresolved) return null;
    throw error;
  }
};

/**
 * The same thing without the geometry: every component kept, with the
 * operation that gives the same area when they are painted in order. Only
 * possible where each path after the first is a single plain component —
 * null otherwise.
 */
export const stackComponents = (paths: VectorPath[], op: PathOp): VectorPath | null => {
  const drawn = (p: VectorPath) => p.subpaths.filter((sp) => sp.points.length >= 2);
  if (paths.length === 0) return null;
  const rest = paths.slice(1).map(drawn);
  if (!rest.every((list) => list.length === 1 && list[0].op === "combine")) return null;
  return { subpaths: [...drawn(paths[0]), ...rest.map((list) => ({ ...list[0], op }))] };
};

/* ---------------------------------------------------------------------------
 * Checking a result
 * ------------------------------------------------------------------------ */

/** Longest side, in pixels, of the pictures a result is checked on. */
const CHECK_PX = 320;

/**
 * Whether `outline` covers the area the `paths` give under `op`, compared
 * as pixels (the operations painted one over another, as region.ts does it).
 */
export const sameArea = (paths: VectorPath[], op: PathOp, outline: VectorPath): boolean => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const path of [...paths, outline]) {
    for (const sp of path.subpaths) {
      for (const p of sp.points) {
        for (const q of [p, p.in, p.out]) {
          if (!q) continue;
          if (q.x < x0) x0 = q.x;
          if (q.x > x1) x1 = q.x;
          if (q.y < y0) y0 = q.y;
          if (q.y > y1) y1 = q.y;
        }
      }
    }
  }
  const span = Math.max(x1 - x0, y1 - y0);
  if (!(span > 0)) return outline.subpaths.length === 0;
  const pxPerMm = CHECK_PX / span;
  const size = { width: Math.max(1, Math.ceil((x1 - x0) * pxPerMm) + 2), height: Math.max(1, Math.ceil((y1 - y0) * pxPerMm) + 2), pxPerMm };
  const toPx = (p: Pt) => ({ x: (p.x - x0) * pxPerMm + 1, y: (p.y - y0) * pxPerMm + 1 });
  const paint = (path: VectorPath) => pathToSelection(path, size, { antiAlias: false, toPx });
  let wanted: Selection | null = null;
  for (const [i, path] of paths.entries()) wanted = i === 0 ? paint(path) : applyOp(wanted, paint(path), op);
  if (!wanted) return outline.subpaths.length === 0;
  const got = paint(outline);
  let differ = 0;
  let edge = 0;
  const { width, height } = size;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const on = wanted.data[i] > 127;
      if (on !== got.data[i] > 127) differ += 1;
      // Pixels on the wanted area's edge: where a hair's difference in the outline may show.
      if (x + 1 < width && on !== wanted.data[i + 1] > 127) edge += 1;
      if (y + 1 < height && on !== wanted.data[i + width] > 127) edge += 1;
    }
  }
  return differ <= 4 + edge * 0.04;
};
