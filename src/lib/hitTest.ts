/**
 * Which layers are under a point of the label, topmost first — for the Move
 * tool's right-click layer picker and for click-to-select.
 */
import type { LabelDesign, LabelElement, PathOp, VectorPath } from "../types";
import { flattenSubpath, insidePolygon } from "./paths/bezier";
import { isEffectivelyVisible } from "./layers";
import { isAdjustmentLayer } from "./adjustments";
import { isRasterDecoded, rasterHit } from "./raster";
import type { Pt } from "./transform";
import { apply, containsPoint, hasWarp, labelToBox } from "./transform";

interface Outline {
  points: Pt[];
  op: PathOp;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A path's components as polygons (box fractions), worked out once per path — paths are never changed in place. */
const outlines = new WeakMap<VectorPath, Outline[]>();
const outlinesOf = (path: VectorPath): Outline[] => {
  let list = outlines.get(path);
  if (!list) {
    list = path.subpaths
      .filter((sp) => sp.points.length >= 3)
      .map((sp) => {
        const points = flattenSubpath({ ...sp, closed: true }, 0.002);
        const xs = points.map((q) => q.x);
        const ys = points.map((q) => q.y);
        return { points, op: sp.op, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
      });
    outlines.set(path, list);
  }
  return list;
};

/** Whether a point (box fractions) is in the area a path encloses: its components applied in order, as it is drawn. */
export const insideRegion = (path: VectorPath, p: Pt): boolean => {
  let inside = false;
  for (const o of outlinesOf(path)) {
    const hit = p.x >= o.x0 && p.x <= o.x1 && p.y >= o.y0 && p.y <= o.y1 && insidePolygon(p, o.points);
    if (o.op === "combine") inside = inside || hit;
    else if (o.op === "subtract") inside = inside && !hit;
    else if (o.op === "intersect") inside = inside && hit;
    else inside = inside !== hit;
  }
  return inside;
};

/** How near (mm) a press may land to a filled shape and still count: small shapes stay easy to pick. */
const SHAPE_SLACK_MM = 0.4;

/**
 * A filled vector shape with no stroke is hit by what it paints, not by its
 * box: the layers of a traced logo overlap box on box, and a click should
 * pick the one whose colour is under the pointer. Null when the layer is not
 * such a shape (its box decides).
 */
const filledShapeHit = (el: LabelElement, p: Pt): boolean | null => {
  if (el.type !== "shape" || el.shape !== "path" || !el.path || el.fill === "none") return null;
  if ((el.border.style !== "none" && el.border.width > 0) || hasWarp(el)) return null;
  if (!el.path.subpaths.some((sp) => sp.closed && sp.points.length >= 3)) return null;
  const inv = labelToBox(el);
  if (!inv) return null;
  const w = Math.max(el.width, 1e-6);
  const h = Math.max(el.height, 1e-6);
  const path = el.path;
  const at = (dx: number, dy: number) => {
    const b = apply(inv, { x: p.x + dx, y: p.y + dy });
    return insideRegion(path, { x: (b.x - el.x) / w, y: (b.y - el.y) / h });
  };
  const s = SHAPE_SLACK_MM;
  return at(0, 0) || at(s, 0) || at(-s, 0) || at(0, s) || at(0, -s);
};

/** Whether a layer shows anything at `p` (label mm). */
export const layerHit = (el: LabelElement, p: Pt): boolean => {
  // Adjustment layers paint nothing of their own.
  if (isAdjustmentLayer(el)) return false;
  const shape = filledShapeHit(el, p);
  if (shape !== null) return shape;
  if (el.type === "raster") {
    if (!el.src) return false;
    // Painted pixels decide, once the bitmap is decoded; until then, its box.
    return isRasterDecoded(el) ? rasterHit(el, p.x, p.y) : containsPoint(el, p);
  }
  return containsPoint(el, p);
};

/** Visible layers under `p`, topmost first. */
export const layersAt = (design: LabelDesign, p: Pt): LabelElement[] => {
  const out: LabelElement[] = [];
  for (let i = design.elements.length - 1; i >= 0; i -= 1) {
    const el = design.elements[i];
    if (isEffectivelyVisible(el, design.groups) && layerHit(el, p)) out.push(el);
  }
  return out;
};
