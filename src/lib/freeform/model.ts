/**
 * Freeform gradients: a fill layer whose colour comes from points dropped
 * anywhere on it, or from a lattice of colour nodes pulled into shape.
 *
 * - **Points.** Each point has a colour and a spread. The colour anywhere is
 *   every point's colour, weighted by how near the point is measured in its
 *   own spread: w = 1 / (d² / r²)^1.5. A point's own colour is exact where
 *   it sits, its surroundings flatten out around it, and a wider spread lets
 *   it reach further into its neighbours.
 * - **Mesh.** (columns + 1) × (rows + 1) nodes, each a position and a colour.
 *   Positions and colours run through the lattice as a Catmull-Rom surface,
 *   so pulling one node bends the cells around it smoothly — a liquid look,
 *   not a patchwork of quads. What the pulled mesh doesn't cover is clear.
 *
 * Colours blend in OKLab, so a blend between two saturated colours stays
 * bright rather than passing through grey. Positions are fractions of the
 * layer's box: the gradient moves, scales and turns with its layer.
 *
 * Everything here is pure: editing returns a new fill, rendering returns
 * pixels. The editor draws a fill layer as a picture (`freeformImage`).
 */
import type { Adjustment, FreeformMesh, FreeformMode, FreeformNode, FreeformPoint } from "../../types";
import type { Rgba } from "../selection/wand";
import { encodeRgbaPng } from "../selection/pixels";
import { newId } from "../units";

export type FreeformFill = Extract<Adjustment, { kind: "freeformGradient" }>;

/* -------------------------------------------------------------------------
 * Limits and defaults
 * ---------------------------------------------------------------------- */

export const MAX_POINTS = 64;
export const MIN_SPREAD = 0.02;
export const MAX_SPREAD = 2;
export const DEFAULT_SPREAD = 0.35;
export const MAX_MESH_LINES = 12;
/** How far past its box a point or node may be pulled, in box fractions. */
const REACH = 1;

/** A palette that reads as a gradient at once; every colour is meant to be changed. */
const SEED = ["#ff5f6d", "#ffc371", "#3ec6c1", "#6a5acd"];

const HEX6 = /^#[0-9a-f]{6}$/i;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** A fresh freeform gradient: four points in a loose ring, and a 3 × 3 mesh that looks the same. */
export const defaultFreeform = (mode: FreeformMode = "points", size: { width: number; height: number } = { width: 1, height: 1 }, makeId: () => string = newId): FreeformFill => {
  const at: [number, number][] = [
    [0.2, 0.25],
    [0.8, 0.2],
    [0.25, 0.8],
    [0.78, 0.78],
  ];
  const points = at.map(([x, y], i) => ({ id: makeId(), x, y, color: SEED[i], spread: DEFAULT_SPREAD }));
  return { kind: "freeformGradient", mode, points, mesh: meshFromPoints(points, 3, 3, size) };
};

/* -------------------------------------------------------------------------
 * Colour: sRGB ⇄ OKLab
 * ---------------------------------------------------------------------- */

export type Lab = [number, number, number];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export const hexToLab = (hex: string): Lab => {
  const n = HEX6.test(hex) ? parseInt(hex.slice(1), 16) : 0;
  const r = toLinear((n >> 16) / 255);
  const g = toLinear(((n >> 8) & 255) / 255);
  const b = toLinear((n & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

/** Linear light → sRGB 0–255 (as a fraction of a level, for dithering), looked up. */
const GAMMA_STEPS = 4096;
const GAMMA = (() => {
  const out = new Float32Array(GAMMA_STEPS + 1);
  for (let i = 0; i <= GAMMA_STEPS; i += 1) {
    const c = i / GAMMA_STEPS;
    out[i] = 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  }
  return out;
})();
const encode = (c: number) => GAMMA[Math.round(clamp(c, 0, 1) * GAMMA_STEPS)];

/** OKLab → sRGB, 0–255 each, unrounded. */
const labToRgb = (L: number, A: number, B: number, out: number[]) => {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  out[0] = encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  out[1] = encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  out[2] = encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
};

export const labToHex = (lab: Lab): string => {
  const out = [0, 0, 0];
  labToRgb(lab[0], lab[1], lab[2], out);
  return `#${out.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
};

/* -------------------------------------------------------------------------
 * Points
 * ---------------------------------------------------------------------- */

interface PreparedPoint {
  x: number;
  y: number;
  /** 1 / r², mm. */
  k: number;
  lab: Lab;
}

const prepare = (points: readonly FreeformPoint[], size: { width: number; height: number }): PreparedPoint[] => {
  const diag = Math.max(Math.hypot(size.width, size.height), 1e-9);
  return points.map((p) => {
    const r = Math.max(p.spread, MIN_SPREAD) * diag;
    return { x: p.x * size.width, y: p.y * size.height, k: 1 / (r * r), lab: hexToLab(p.color) };
  });
};

/** The blend of the points at (x, y), mm on the box, into `out`. False where there are no points. */
const blendAt = (pts: readonly PreparedPoint[], x: number, y: number, out: number[]): boolean => {
  if (pts.length === 0) return false;
  let sw = 0;
  let L = 0;
  let A = 0;
  let B = 0;
  for (const p of pts) {
    const dx = x - p.x;
    const dy = y - p.y;
    const q = (dx * dx + dy * dy) * p.k + 1e-9;
    const w = 1 / (q * Math.sqrt(q));
    sw += w;
    L += w * p.lab[0];
    A += w * p.lab[1];
    B += w * p.lab[2];
  }
  out[0] = L / sw;
  out[1] = A / sw;
  out[2] = B / sw;
  return true;
};

/** The colour the points blend to at (x, y), in box fractions. */
export const pointsColorAt = (points: readonly FreeformPoint[], x: number, y: number, size: { width: number; height: number }): string | null => {
  const out = [0, 0, 0];
  return blendAt(prepare(points, size), x * size.width, y * size.height, out) ? labToHex(out as Lab) : null;
};

/* -------------------------------------------------------------------------
 * Mesh: a Catmull-Rom surface through the nodes
 * ---------------------------------------------------------------------- */

/** x, y (box fractions) and L, a, b at a node. */
type Vec = [number, number, number, number, number];

const nodeIndex = (mesh: Pick<FreeformMesh, "columns">, column: number, row: number) => row * (mesh.columns + 1) + column;

/** The lattice as vectors, with a phantom ring around it (extrapolated), so the surface runs to the edges without bulging. */
const lattice = (mesh: FreeformMesh): ((column: number, row: number) => Vec) => {
  const vecs: Vec[] = mesh.nodes.map((n) => {
    const lab = hexToLab(n.color);
    return [n.x, n.y, lab[0], lab[1], lab[2]];
  });
  const C = mesh.columns;
  const R = mesh.rows;
  const at = (i: number, j: number) => vecs[nodeIndex(mesh, i, j)];
  const inRow = (i: number, j: number): Vec => {
    if (i < 0) return at(0, j).map((v, k) => 2 * v - at(Math.min(1, C), j)[k]) as Vec;
    if (i > C) return at(C, j).map((v, k) => 2 * v - at(Math.max(C - 1, 0), j)[k]) as Vec;
    return at(i, j);
  };
  return (i, j) => {
    if (j < 0) return inRow(i, 0).map((v, k) => 2 * v - inRow(i, Math.min(1, R))[k]) as Vec;
    if (j > R) return inRow(i, R).map((v, k) => 2 * v - inRow(i, Math.max(R - 1, 0))[k]) as Vec;
    return inRow(i, j);
  };
};

const catmull = (p0: number, p1: number, p2: number, p3: number, t: number) =>
  0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);

/** The surface at (u, v): u runs 0…columns across, v 0…rows down. */
const surface = (mesh: FreeformMesh) => {
  const node = lattice(mesh);
  return (u: number, v: number): Vec => {
    const c = clamp(Math.floor(u), 0, mesh.columns - 1);
    const r = clamp(Math.floor(v), 0, mesh.rows - 1);
    const t = u - c;
    const s = v - r;
    const rows: Vec[] = [];
    for (let j = r - 1; j <= r + 2; j += 1) {
      const a = node(c - 1, j);
      const b = node(c, j);
      const d = node(c + 1, j);
      const e = node(c + 2, j);
      rows.push([0, 1, 2, 3, 4].map((k) => catmull(a[k], b[k], d[k], e[k], t)) as Vec);
    }
    return [0, 1, 2, 3, 4].map((k) => catmull(rows[0][k], rows[1][k], rows[2][k], rows[3][k], s)) as Vec;
  };
};

/** Sub-steps per cell, so a pulled mesh stays smooth without the whole lattice costing too much. */
const subdivisions = (mesh: Pick<FreeformMesh, "columns" | "rows">) => clamp(Math.floor(64 / Math.max(mesh.columns, mesh.rows)), 4, 20);

interface Tessellation {
  /** Samples per row of the grid: columns × steps + 1. */
  across: number;
  down: number;
  steps: number;
  samples: Vec[];
}

const tessellate = (mesh: FreeformMesh): Tessellation => {
  const f = surface(mesh);
  const steps = subdivisions(mesh);
  const across = mesh.columns * steps + 1;
  const down = mesh.rows * steps + 1;
  const samples: Vec[] = [];
  for (let j = 0; j < down; j += 1) for (let i = 0; i < across; i += 1) samples.push(f(i / steps, j / steps));
  return { across, down, steps, samples };
};

/** Each sub-cell of the tessellation as two triangles of sample indices. */
const triangles = function* (t: Tessellation): Generator<[number, number, number]> {
  for (let j = 0; j < t.down - 1; j += 1) {
    for (let i = 0; i < t.across - 1; i += 1) {
      const a = j * t.across + i;
      yield [a, a + 1, a + t.across + 1];
      yield [a, a + t.across + 1, a + t.across];
    }
  }
};

/** A regular lattice of `columns` × `rows` cells over the box, coloured by `colorAt` (box fractions). */
export const gridMesh = (columns: number, rows: number, colorAt: (x: number, y: number) => string): FreeformMesh => {
  const C = clamp(Math.round(columns), 1, MAX_MESH_LINES);
  const R = clamp(Math.round(rows), 1, MAX_MESH_LINES);
  const nodes: FreeformNode[] = [];
  for (let j = 0; j <= R; j += 1) for (let i = 0; i <= C; i += 1) nodes.push({ x: r5(i / C), y: r5(j / R), color: colorAt(i / C, j / R) });
  return { columns: C, rows: R, nodes };
};

/** A lattice whose nodes take the colours the points blend to where they sit: switching to the mesh keeps the look. */
export const meshFromPoints = (points: readonly FreeformPoint[], columns: number, rows: number, size: { width: number; height: number }): FreeformMesh =>
  gridMesh(columns, rows, (x, y) => pointsColorAt(points, x, y, size) ?? "#ffffff");

/** The mesh with a different number of cells, sampled from the surface it has now. */
export const resizeMesh = (mesh: FreeformMesh, columns: number, rows: number): FreeformMesh => {
  const C = clamp(Math.round(columns), 1, MAX_MESH_LINES);
  const R = clamp(Math.round(rows), 1, MAX_MESH_LINES);
  if (C === mesh.columns && R === mesh.rows) return mesh;
  const f = surface(mesh);
  const nodes: FreeformNode[] = [];
  for (let j = 0; j <= R; j += 1) {
    for (let i = 0; i <= C; i += 1) {
      const v = f((i / C) * mesh.columns, (j / R) * mesh.rows);
      nodes.push({ x: r5(v[0]), y: r5(v[1]), color: labToHex([v[2], v[3], v[4]]) });
    }
  }
  return { columns: C, rows: R, nodes };
};

/** Where (u, v) on the lattice a point of the box (fractions) lies, or null where the mesh doesn't cover it. */
export const meshParamAt = (mesh: FreeformMesh, x: number, y: number): { u: number; v: number } | null => {
  const t = tessellate(mesh);
  const uv = (index: number) => ({ u: (index % t.across) / t.steps, v: Math.floor(index / t.across) / t.steps });
  for (const [i0, i1, i2] of triangles(t)) {
    const a = t.samples[i0];
    const b = t.samples[i1];
    const c = t.samples[i2];
    const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(det) < 1e-14) continue;
    const l0 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / det;
    const l1 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / det;
    const l2 = 1 - l0 - l1;
    if (l0 < -1e-9 || l1 < -1e-9 || l2 < -1e-9) continue;
    const [p, q, r] = [uv(i0), uv(i1), uv(i2)];
    return { u: l0 * p.u + l1 * q.u + l2 * r.u, v: l0 * p.v + l1 * q.v + l2 * r.v };
  }
  return null;
};

/**
 * A row and a column of nodes added through (u, v), the surface keeping its
 * shape and colours; the node where they cross is returned, so it can be
 * coloured and dragged at once. Null when the lattice is as fine as it goes
 * or (u, v) is on a line already both ways.
 */
export const insertMeshLines = (mesh: FreeformMesh, u: number, v: number): { mesh: FreeformMesh; index: number } | null => {
  const f = surface(mesh);
  const onLine = (w: number) => Math.abs(w - Math.round(w)) < 0.05;
  const addColumn = !onLine(u) && mesh.columns < MAX_MESH_LINES;
  const addRow = !onLine(v) && mesh.rows < MAX_MESH_LINES;
  if (!addColumn && !addRow) return null;
  const us = Array.from({ length: mesh.columns + 1 }, (_, i) => i);
  const vs = Array.from({ length: mesh.rows + 1 }, (_, j) => j);
  if (addColumn) us.splice(Math.floor(u) + 1, 0, u);
  if (addRow) vs.splice(Math.floor(v) + 1, 0, v);
  const old = (i: number, j: number) => (Number.isInteger(i) && Number.isInteger(j) ? mesh.nodes[nodeIndex(mesh, i, j)] : null);
  const nodes: FreeformNode[] = [];
  for (const vj of vs) {
    for (const ui of us) {
      // Nodes that were there stay exactly as they were.
      const kept = old(ui, vj);
      if (kept) nodes.push({ ...kept });
      else {
        const s = f(ui, vj);
        nodes.push({ x: r5(s[0]), y: r5(s[1]), color: labToHex([s[2], s[3], s[4]]) });
      }
    }
  }
  const next: FreeformMesh = { columns: us.length - 1, rows: vs.length - 1, nodes };
  const column = us.indexOf(addColumn ? u : Math.round(u));
  const row = vs.indexOf(addRow ? v : Math.round(v));
  return { mesh: next, index: nodeIndex(next, clamp(column, 0, next.columns), clamp(row, 0, next.rows)) };
};

/**
 * The row and the column through a node taken out — only lines inside the
 * lattice: its edges keep it covering the box. Null when there is nothing
 * to take out (a corner, or a lattice of one cell).
 */
export const removeMeshLines = (mesh: FreeformMesh, index: number): FreeformMesh | null => {
  const column = index % (mesh.columns + 1);
  const row = Math.floor(index / (mesh.columns + 1));
  const dropColumn = column > 0 && column < mesh.columns;
  const dropRow = row > 0 && row < mesh.rows;
  if (!dropColumn && !dropRow) return null;
  const nodes = mesh.nodes.filter((_, k) => {
    const i = k % (mesh.columns + 1);
    const j = Math.floor(k / (mesh.columns + 1));
    return !(dropColumn && i === column) && !(dropRow && j === row);
  });
  return { columns: mesh.columns - (dropColumn ? 1 : 0), rows: mesh.rows - (dropRow ? 1 : 0), nodes };
};

/** The lattice's lines as the surface bends them: polylines in box fractions, rows first. */
export const meshLines = (mesh: FreeformMesh, perCell = 8): { x: number; y: number }[][] => {
  const f = surface(mesh);
  const line = (fixed: number, along: "u" | "v", length: number) =>
    Array.from({ length: length * perCell + 1 }, (_, k) => {
      const s = along === "u" ? f(k / perCell, fixed) : f(fixed, k / perCell);
      return { x: s[0], y: s[1] };
    });
  return [
    ...Array.from({ length: mesh.rows + 1 }, (_, j) => line(j, "u", mesh.columns)),
    ...Array.from({ length: mesh.columns + 1 }, (_, i) => line(i, "v", mesh.rows)),
  ];
};

/* -------------------------------------------------------------------------
 * Editing
 * ---------------------------------------------------------------------- */

const at = (v: number) => r5(clamp(v, -REACH, 1 + REACH));

export const withMode = (fill: FreeformFill, mode: FreeformMode): FreeformFill => (fill.mode === mode ? fill : { ...fill, mode });

export const addPoint = (fill: FreeformFill, point: Omit<FreeformPoint, "id"> & { id?: string }): FreeformFill =>
  fill.points.length >= MAX_POINTS
    ? fill
    : { ...fill, points: [...fill.points, { id: point.id ?? newId(), x: at(point.x), y: at(point.y), color: point.color, spread: clamp(point.spread, MIN_SPREAD, MAX_SPREAD) }] };

export const updatePoint = (fill: FreeformFill, id: string, patch: Partial<Omit<FreeformPoint, "id">>): FreeformFill => ({
  ...fill,
  points: fill.points.map((p) =>
    p.id !== id
      ? p
      : {
          ...p,
          ...(patch.x !== undefined ? { x: at(patch.x) } : {}),
          ...(patch.y !== undefined ? { y: at(patch.y) } : {}),
          ...(patch.color && HEX6.test(patch.color) ? { color: patch.color.toLowerCase() } : {}),
          ...(patch.spread !== undefined ? { spread: r5(clamp(patch.spread, MIN_SPREAD, MAX_SPREAD)) } : {}),
        }
  ),
});

export const removePoint = (fill: FreeformFill, id: string): FreeformFill => ({ ...fill, points: fill.points.filter((p) => p.id !== id) });

export const updateNode = (fill: FreeformFill, index: number, patch: Partial<FreeformNode>): FreeformFill => {
  if (!fill.mesh.nodes[index]) return fill;
  const nodes = fill.mesh.nodes.map((n, k) =>
    k !== index
      ? n
      : {
          ...n,
          ...(patch.x !== undefined ? { x: at(patch.x) } : {}),
          ...(patch.y !== undefined ? { y: at(patch.y) } : {}),
          ...(patch.color && HEX6.test(patch.color) ? { color: patch.color.toLowerCase() } : {}),
        }
  );
  return { ...fill, mesh: { ...fill.mesh, nodes } };
};

/* -------------------------------------------------------------------------
 * Rendering
 * ---------------------------------------------------------------------- */

/** 4 × 4 ordered dither, ±½ a level: no banding in a long, slow blend. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16 - 0.5);

const put = (data: Uint8ClampedArray, o: number, rgb: number[], px: number, py: number, alpha: number) => {
  const d = BAYER[(py & 3) * 4 + (px & 3)];
  data[o] = rgb[0] + d;
  data[o + 1] = rgb[1] + d;
  data[o + 2] = rgb[2] + d;
  data[o + 3] = alpha;
};

/**
 * The fill as `width` × `height` pixels over a box of `size` mm (distances
 * are measured in mm, so a point's spread is round on a long, thin box).
 */
export const renderFreeform = (fill: FreeformFill, width: number, height: number, size: { width: number; height: number }): Rgba => {
  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  const data = new Uint8ClampedArray(W * H * 4);
  const rgb = [0, 0, 0];
  if (fill.mode === "points") {
    const pts = prepare(fill.points, size);
    const lab = [0, 0, 0];
    const sx = size.width / W;
    const sy = size.height / H;
    for (let py = 0; py < H; py += 1) {
      for (let px = 0; px < W; px += 1) {
        if (!blendAt(pts, (px + 0.5) * sx, (py + 0.5) * sy, lab)) continue;
        labToRgb(lab[0], lab[1], lab[2], rgb);
        put(data, (py * W + px) * 4, rgb, px, py, 255);
      }
    }
    return { width: W, height: H, data };
  }
  // Mesh: every sub-cell's two triangles, shaded across in OKLab; the later ones lie over the earlier where a pulled mesh folds.
  const t = tessellate(fill.mesh);
  const L = new Float32Array(W * H);
  const A = new Float32Array(W * H);
  const B = new Float32Array(W * H);
  const covered = new Uint8Array(W * H);
  const pos = t.samples.map((s) => [s[0] * W, s[1] * H]);
  for (const [i0, i1, i2] of triangles(t)) {
    const [ax, ay] = pos[i0];
    const [bx, by] = pos[i1];
    const [cx, cy] = pos[i2];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 0.5));
    const x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx) - 0.5));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy) - 0.5));
    const y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy) - 0.5));
    const sa = t.samples[i0];
    const sb = t.samples[i1];
    const sc = t.samples[i2];
    for (let py = y0; py <= y1; py += 1) {
      const y = py + 0.5;
      for (let px = x0; px <= x1; px += 1) {
        const x = px + 0.5;
        const l0 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
        const l1 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
        const l2 = 1 - l0 - l1;
        // A hair of slack: neighbouring triangles share their edges without a seam between them.
        if (l0 < -1e-6 || l1 < -1e-6 || l2 < -1e-6) continue;
        const k = py * W + px;
        L[k] = l0 * sa[2] + l1 * sb[2] + l2 * sc[2];
        A[k] = l0 * sa[3] + l1 * sb[3] + l2 * sc[3];
        B[k] = l0 * sa[4] + l1 * sb[4] + l2 * sc[4];
        covered[k] = 1;
      }
    }
  }
  for (let k = 0; k < W * H; k += 1) {
    if (!covered[k]) continue;
    labToRgb(L[k], A[k], B[k], rgb);
    put(data, k * 4, rgb, k % W, Math.floor(k / W), 255);
  }
  return { width: W, height: H, data };
};

/* -------------------------------------------------------------------------
 * As a picture
 * ---------------------------------------------------------------------- */

/** Fills being dragged: drawn smaller, so the canvas keeps up. Never saved (a WeakSet isn't). */
const drafts = new WeakSet<object>();
export const asDraft = <T extends FreeformFill>(fill: T): T => {
  drafts.add(fill);
  return fill;
};
export const isDraft = (fill: object) => drafts.has(fill);

/** Pixels per mm the picture is drawn at, and the most it ever is on its long side. A gradient this smooth looks the same scaled up. */
const DENSITY = { final: 6, draft: 2.5 };
const LONGEST = { final: 960, draft: 300 };

/** The picture's size in pixels for a box of this size. */
export const imageSize = (size: { width: number; height: number }, draft: boolean): { width: number; height: number } => {
  const q = draft ? "draft" : "final";
  const long = Math.max(size.width, size.height, 1e-6);
  const k = clamp(long * DENSITY[q], 48, LONGEST[q]) / long;
  return { width: Math.max(1, Math.round(size.width * k)), height: Math.max(1, Math.round(size.height * k)) };
};

const cache = new Map<string, string>();
const CACHE_SIZE = 40;

/** The fill over a box of `size` mm as a PNG data URL, drawn once for each look and size. */
export const freeformImage = (fill: FreeformFill, size: { width: number; height: number }, draft = isDraft(fill)): string => {
  const px = imageSize(size, draft);
  const key = `${px.width}x${px.height}|${Math.round(size.width * 100)}x${Math.round(size.height * 100)}|${JSON.stringify([fill.mode, fill.mode === "points" ? fill.points : fill.mesh])}`;
  let hit = cache.get(key);
  if (hit === undefined) {
    hit = encodeRgbaPng(renderFreeform(fill, px.width, px.height, size));
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value as string);
    cache.set(key, hit);
  } else {
    // Most recently used last.
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
};

/* -------------------------------------------------------------------------
 * Reading saves
 * ---------------------------------------------------------------------- */

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : fallback);
const hex = (v: unknown, fallback: string) => (typeof v === "string" && HEX6.test(v) ? v.toLowerCase() : fallback);

/** A freeform gradient read from a save: anything unusable put right, a mesh that doesn't add up started afresh. */
export const normalizeFreeform = (value: unknown): FreeformFill => {
  const d = defaultFreeform();
  if (!isRecord(value)) return d;
  const seen = new Set<string>();
  const points: FreeformPoint[] = [];
  for (const raw of Array.isArray(value.points) ? value.points.slice(0, MAX_POINTS) : []) {
    if (!isRecord(raw)) continue;
    let id = typeof raw.id === "string" && raw.id ? raw.id.slice(0, 64) : newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    points.push({
      id,
      x: num(raw.x, 0.5, -REACH, 1 + REACH),
      y: num(raw.y, 0.5, -REACH, 1 + REACH),
      color: hex(raw.color, "#808080"),
      spread: num(raw.spread, DEFAULT_SPREAD, MIN_SPREAD, MAX_SPREAD),
    });
  }
  const m = isRecord(value.mesh) ? value.mesh : null;
  const columns = m ? Math.round(num(m.columns, 0, 0, MAX_MESH_LINES)) : 0;
  const rows = m ? Math.round(num(m.rows, 0, 0, MAX_MESH_LINES)) : 0;
  const rawNodes = m && Array.isArray(m.nodes) ? m.nodes : [];
  const mesh: FreeformMesh =
    columns >= 1 && rows >= 1 && rawNodes.length === (columns + 1) * (rows + 1) && rawNodes.every(isRecord)
      ? {
          columns,
          rows,
          nodes: rawNodes.map((n, k) => {
            const r = n as Record<string, unknown>;
            return {
              x: num(r.x, (k % (columns + 1)) / columns, -REACH, 1 + REACH),
              y: num(r.y, Math.floor(k / (columns + 1)) / rows, -REACH, 1 + REACH),
              color: hex(r.color, "#808080"),
            };
          }),
        }
      : d.mesh;
  return { kind: "freeformGradient", mode: value.mode === "mesh" ? "mesh" : "points", points, mesh };
};
