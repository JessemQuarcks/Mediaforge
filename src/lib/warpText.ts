/**
 * Warp for type: a preset style bent, distorted and kept in step with the
 * layer's box, and the mesh that draws it.
 *
 * A warp is a Bézier patch over the layer's box (lib/transform). The type
 * under it stays type — the words, the font and every other setting can be
 * changed at any time — because nothing is baked: the layer is drawn through
 * the patch each time. For type that drawing is a mesh of small triangles,
 * each showing its part of the layer moved to where the patch puts it, so the
 * letters stay sharp at any zoom and print as type.
 */
import type { LabelDesign, LabelElement, Warp, WarpStyle } from "../types";
import type { WarpOptions } from "./transform";
import { presetGrid, warpPoint, warpUsesAspect } from "./transform";

/** The bend a style starts with when it is first chosen, as in Photoshop. */
export const DEFAULT_BEND = 50;

const aspectOf = (box: { width: number; height: number }) => (box.width > 0 && box.height > 0 ? box.width / box.height : 4);

const percent = (v: number | undefined) => Math.round(Math.max(-100, Math.min(100, v ?? 0)));

/** What a warp's settings are, whether or not they are set. */
export const warpSettings = (warp: Warp | undefined | null) => ({
  style: warp?.style ?? null,
  bend: warp?.bend ?? 0,
  horizontal: warp?.horizontal ?? 0,
  vertical: warp?.vertical ?? 0,
  axis: warp?.axis === "vertical" ? ("vertical" as const) : ("horizontal" as const),
});

/** A preset warp for a box: its settings, and the grid they make over it. */
export const makeWarp = (
  box: { width: number; height: number },
  style: Exclude<WarpStyle, "custom">,
  bend: number,
  options: Pick<WarpOptions, "horizontal" | "vertical" | "axis"> = {}
): Warp => {
  const horizontal = percent(options.horizontal);
  const vertical = percent(options.vertical);
  const axis = options.axis === "vertical" ? "vertical" : undefined;
  const aspect = warpUsesAspect(style) ? Math.round(aspectOf(box) * 1e4) / 1e4 : undefined;
  return {
    style,
    bend: percent(bend),
    grid: presetGrid(style, bend, { horizontal, vertical, axis, aspect }),
    ...(horizontal ? { horizontal } : {}),
    ...(vertical ? { vertical } : {}),
    ...(axis ? { axis } : {}),
    ...(aspect ? { aspect } : {}),
  };
};

export interface WarpChange {
  /** null takes the warp off. */
  style?: Exclude<WarpStyle, "custom"> | null;
  bend?: number;
  horizontal?: number;
  vertical?: number;
  axis?: "horizontal" | "vertical";
}

/**
 * A layer's warp with some of its settings changed: what the Warp controls
 * write. Choosing a style on an unwarped (or hand-warped) layer starts it at
 * the default bend; undefined when the warp is taken off.
 */
export const changeWarp = (el: Pick<LabelElement, "width" | "height" | "warp">, change: WarpChange): Warp | undefined => {
  if (change.style === null) return undefined;
  const now = el.warp && el.warp.style !== "custom" ? el.warp : null;
  const style = change.style ?? (now?.style as Exclude<WarpStyle, "custom"> | undefined);
  if (!style) return el.warp;
  const axis = change.axis ?? (now?.axis === "vertical" ? "vertical" : "horizontal");
  return makeWarp(el, style, change.bend ?? now?.bend ?? DEFAULT_BEND, {
    horizontal: change.horizontal ?? now?.horizontal,
    vertical: change.vertical ?? now?.vertical,
    axis: axis === "vertical" ? "vertical" : undefined,
  });
};

/**
 * Keep preset warps true to their boxes after an edit. An arc is part of a
 * circle; when the words get longer the box gets wider, and the same grid
 * stretched over it would be part of an ellipse. So the grid is made again
 * for the new box, from the same settings.
 */
export const refitWarps = (prev: LabelDesign | null, next: LabelDesign): LabelDesign => {
  if (prev && prev.elements === next.elements) return next;
  const before = prev ? new Map(prev.elements.map((e) => [e.id, e])) : null;
  let changed = false;
  const elements = next.elements.map((el) => {
    const warp = el.warp;
    if (!warp || warp.style === "custom" || warp.aspect === undefined) return el;
    if (before?.get(el.id) === el) return el;
    const aspect = aspectOf(el);
    if (Math.abs(aspect / warp.aspect - 1) < 0.002) return el;
    changed = true;
    return { ...el, warp: makeWarp(el, warp.style, warp.bend, warp) } as LabelElement;
  });
  return changed ? { ...next, elements } : next;
};

/* -------------------------------------------------------------------------
 * The mesh
 * ---------------------------------------------------------------------- */

export interface MeshCell {
  /** The part of the unwarped layer this cell shows: a triangle, in the layer's own px. */
  clip: [number, number, number, number, number, number];
  /** Where it goes: a CSS matrix(a, b, c, d, e, f) in the same px. */
  matrix: [number, number, number, number, number, number];
}

/** How far a cell may stray from the true warp, px: a tenth of a millimetre on paper, under what the eye picks out. */
const TOLERANCE = 0.25;
const MAX_COLS = 64;
const MAX_ROWS = 12;
/** The most cells a layer is cut into, however hard it is bent. */
const MAX_CELLS = 420;
/** How far each cell reaches over its neighbours, px, so no hairline shows between them. */
const OVERLAP = 0.6;

/**
 * How finely the box must be cut for flat cells to follow the patch. A flat
 * cell of 1/n by 1/m of the box strays from a surface by about
 * (|f_uu|/n² + 2|f_uv|/(nm) + |f_vv|/m²) / 8: how much the patch curves
 * across, how much it twists (one edge of a cell longer than the other, as
 * in a fan), and how much it curves down. The fewest cells that keep that
 * within the tolerance are used.
 */
export const meshSize = (grid: number[], wPx: number, hPx: number): { cols: number; rows: number } => {
  const NU = 16;
  const NV = 8;
  const pts: { x: number; y: number }[] = [];
  for (let j = 0; j <= NV; j += 1) {
    for (let i = 0; i <= NU; i += 1) {
      const p = warpPoint(grid, i / NU, j / NV);
      pts.push({ x: p.x * wPx, y: p.y * hPx });
    }
  }
  const at = (i: number, j: number) => pts[j * (NU + 1) + i];
  const norm = (ax: number, ay: number) => Math.hypot(ax, ay);
  let uu = 0;
  let vv = 0;
  let uv = 0;
  for (let j = 0; j <= NV; j += 1) {
    for (let i = 0; i <= NU; i += 1) {
      if (i > 0 && i < NU) {
        const [a, b, c] = [at(i - 1, j), at(i, j), at(i + 1, j)];
        uu = Math.max(uu, norm(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y) * NU * NU);
      }
      if (j > 0 && j < NV) {
        const [a, b, c] = [at(i, j - 1), at(i, j), at(i, j + 1)];
        vv = Math.max(vv, norm(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y) * NV * NV);
      }
      if (i < NU && j < NV) {
        const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
        uv = Math.max(uv, norm(a.x - b.x - c.x + d.x, a.y - b.y - c.y + d.y) * NU * NV);
      }
    }
  }
  const budget = 8 * TOLERANCE;
  let best = { cols: MAX_COLS, rows: Math.max(1, Math.floor(MAX_CELLS / MAX_COLS)) };
  let found = false;
  for (let rows = 1; rows <= MAX_ROWS; rows += 1) {
    const left = budget - vv / (rows * rows);
    if (left <= 0) continue;
    // uu/n² + (2uv/rows)/n ≤ left, for the smallest n.
    const k = (2 * uv) / rows;
    const cols = Math.max(2, Math.ceil((k + Math.sqrt(k * k + 4 * left * uu)) / (2 * left)));
    if (cols > MAX_COLS || cols * rows > MAX_CELLS) continue;
    if (!found || cols * rows < best.cols * best.rows) {
      best = { cols, rows };
      found = true;
    }
  }
  return best;
};

/**
 * The cells that draw a box of wPx × hPx through a warp grid: two triangles
 * to each cell of a grid fine enough to follow it. Each carries its part of
 * the flat layer to where the patch puts its three corners; neighbours meet
 * along their edges, so the picture is whole.
 */
export const warpMesh = (grid: number[], wPx: number, hPx: number): MeshCell[] => {
  if (!(wPx > 0 && hPx > 0)) return [];
  const { cols, rows } = meshSize(grid, wPx, hPx);
  const src: { x: number; y: number }[] = [];
  const dst: { x: number; y: number }[] = [];
  for (let j = 0; j <= rows; j += 1) {
    for (let i = 0; i <= cols; i += 1) {
      const u = i / cols;
      const v = j / rows;
      src.push({ x: u * wPx, y: v * hPx });
      const p = warpPoint(grid, u, v);
      dst.push({ x: p.x * wPx, y: p.y * hPx });
    }
  }
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const cells: MeshCell[] = [];
  const add = (i0: number, i1: number, i2: number) => {
    const [p0, p1, p2] = [src[i0], src[i1], src[i2]];
    const [q0, q1, q2] = [dst[i0], dst[i1], dst[i2]];
    const ax = p1.x - p0.x;
    const ay = p1.y - p0.y;
    const bx = p2.x - p0.x;
    const by = p2.y - p0.y;
    const det = ax * by - bx * ay;
    if (Math.abs(det) < 1e-9) return;
    // M · [p1 − p0, p2 − p0] = [q1 − q0, q2 − q0]
    const ux = q1.x - q0.x;
    const uy = q1.y - q0.y;
    const vx = q2.x - q0.x;
    const vy = q2.y - q0.y;
    const a = (ux * by - vx * ay) / det;
    const c = (vx * ax - ux * bx) / det;
    const b = (uy * by - vy * ay) / det;
    const d = (vy * ax - uy * bx) / det;
    const e = q0.x - a * p0.x - c * p0.y;
    const f = q0.y - b * p0.x - d * p0.y;
    // Every side moved out a little, so the cells overlap instead of leaving a hairline between them.
    const tri = [p0, p1, p2];
    const sign = det > 0 ? 1 : -1;
    // The outward normal of the side leaving corner k.
    const normal = (k: number) => {
      const from = tri[k];
      const to = tri[(k + 1) % 3];
      const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
      return { x: (sign * (to.y - from.y)) / len, y: (-sign * (to.x - from.x)) / len };
    };
    const out = (k: number) => {
      const n1 = normal((k + 2) % 3);
      const n2 = normal(k);
      // Where the two moved sides meet; at a sharp corner that is far off, so it is held to a few overlaps away.
      const scale = Math.min(4, 1 / Math.max(1e-6, 1 + n1.x * n2.x + n1.y * n2.y));
      return [r(tri[k].x + OVERLAP * scale * (n1.x + n2.x)), r(tri[k].y + OVERLAP * scale * (n1.y + n2.y))];
    };
    cells.push({
      clip: [...out(0), ...out(1), ...out(2)] as MeshCell["clip"],
      matrix: [a, b, c, d, e, f].map((n) => Math.round(n * 1e5) / 1e5) as MeshCell["matrix"],
    });
  };
  const w = cols + 1;
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      const k = j * w + i;
      add(k, k + 1, k + w + 1);
      add(k, k + w + 1, k + w);
    }
  }
  return cells;
};
