/**
 * Combining shape layers: two or more become one, its outline the union,
 * difference, intersection or exclusion of theirs — still a shape layer,
 * with a fill and stroke, whose anchors the path tools edit.
 *
 * The layer lowest in the stack is the one that stays: it keeps its place,
 * fill, stroke, styles and name, and the others go. So *Subtract* takes the
 * shapes in front out of the one at the back.
 *
 * The outline is worked out exactly (boolean.ts) and checked against the
 * same operations painted as pixels. Where the exact geometry can't be
 * resolved, the components are kept one over another with their operations
 * instead — the same picture, editable the same way, just not yet one
 * outline.
 */
import type { LabelDesign, PathOp, ShapeElement, VectorPath } from "../../types";
import { deleteItems, expandSelection } from "../layers";
import { isOpenShape, SHAPE_TOOLS, shapeDef } from "../shapes";
import { hasWarp } from "../transform";
import { combinePaths, mergeComponents, sameArea, stackComponents } from "./boolean";
import { nextShapeName, readTarget, shapePatch } from "./targets";

export const COMBINE_OPS: { op: PathOp; label: string; verb: string; hint: string }[] = [
  { op: "combine", label: "Unite", verb: "Unite Shapes", hint: "One shape covering everything the selected shapes cover" },
  { op: "subtract", label: "Subtract front", verb: "Subtract Front Shapes", hint: "The shape at the back, with the ones in front of it cut out" },
  { op: "intersect", label: "Intersect", verb: "Intersect Shapes", hint: "Only where every selected shape overlaps" },
  { op: "exclude", label: "Exclude overlap", verb: "Exclude Overlapping Shapes", hint: "Everything the shapes cover, except where they overlap" },
];

export const combineLabel = (op: PathOp) => COMBINE_OPS.find((o) => o.op === op)?.verb ?? "Combine Shapes";

const drawnComponents = (path: VectorPath | undefined) => (path?.subpaths ?? []).filter((sp) => sp.points.length >= 2).length;

/** The selected shape layers that enclose an area, from the back of the stack to the front. */
export const combinableShapes = (design: LabelDesign, ids: string[]): ShapeElement[] => {
  const picked = new Set(expandSelection(ids, { elements: design.elements, groups: design.groups ?? [] }));
  return design.elements.filter((e): e is ShapeElement => e.type === "shape" && picked.has(e.id) && !isOpenShape(e.shape));
};

/** Whether a shape layer is several components that could be merged into one outline. */
export const hasComponentsToMerge = (el: ShapeElement | null | undefined): boolean => !!el && el.shape === "path" && drawnComponents(el.path) > 1;

/** A path's make-up, for telling whether merging changed it: each component's operation and anchor count, in no order. */
const makeUp = (path: VectorPath) =>
  path.subpaths
    .filter((sp) => sp.points.length >= 2)
    .map((sp) => `${sp.op}:${sp.points.length}`)
    .sort()
    .join(",");

/**
 * Whether merging a shape layer's components would give a different
 * outline: false for a shape that is already one outline (a result of
 * combining, or components that neither overlap nor cut into each other).
 */
export const mergeWouldChange = (el: ShapeElement | null | undefined): boolean => {
  if (!el || !hasComponentsToMerge(el) || !el.path) return false;
  const merged = mergeComponents(el.path);
  return !!merged && makeUp(merged) !== makeUp(el.path);
};

export type CombineOutcome =
  | {
      ok: true;
      design: LabelDesign;
      /** The layer that holds the result. */
      id: string;
      /** Layers folded into it. */
      merged: number;
      /** One worked-out outline; false when the components were kept with their operations instead. */
      exact: boolean;
    }
  | { ok: false; reason: string };

const NOTHING_LEFT: Record<PathOp, string> = {
  combine: "These shapes enclose no area, so there is nothing to unite.",
  subtract: "The shapes in front cover the back one completely: nothing would be left.",
  intersect: "These shapes don't all overlap anywhere: nothing would be left.",
  exclude: "These shapes cover exactly the same area: nothing would be left.",
};

/** The base layer redrawn as `outline` (label mm): a path shape, with what only a built-in shape has taken off. */
const withOutline = (design: LabelDesign, base: ShapeElement, outline: VectorPath): ShapeElement => {
  const { sides: _sides, innerRadius: _inner, ...rest } = base;
  void _sides;
  void _inner;
  // "Rectangle" is no name for what it has become.
  const stock = base.name === "Shape" || base.name === shapeDef(base.shape).label || SHAPE_TOOLS.some((t) => t.label === base.name);
  const name = stock ? nextShapeName(design) : base.name;
  return { ...rest, name, border: { ...base.border, radius: 0 }, ...shapePatch(base, outline) };
};

/**
 * Combine the selected shape layers under `op`. The design comes back with
 * the result in the backmost shape's layer and the other shapes gone, or a
 * reason nothing was done.
 */
export const combineShapeLayers = (design: LabelDesign, ids: string[], op: PathOp): CombineOutcome => {
  const shapes = combinableShapes(design, ids);
  if (shapes.length < 2) return { ok: false, reason: "Select two or more shape layers to combine. (Lines have no area, so they don't count.)" };
  const warped = shapes.find((s) => hasWarp(s));
  if (warped) return { ok: false, reason: `“${warped.name}” is warped, and a warp bends the outline after it is drawn. Remove the warp (or rasterize the layer) to combine it.` };
  const paths: VectorPath[] = [];
  for (const s of shapes) {
    const path = readTarget(design, { kind: "shape", id: s.id });
    if (!path || drawnComponents(path) === 0) return { ok: false, reason: `“${s.name}” has no outline to combine yet.` };
    paths.push(path);
  }
  let outline = combinePaths(paths, op);
  let exact = !!outline && sameArea(paths, op, outline);
  if (!exact) {
    outline = stackComponents(paths, op);
    exact = false;
    if (!outline) return { ok: false, reason: "These outlines meet in a way that couldn't be worked out exactly. Nudge one of them slightly and try again." };
  }
  if (!outline || drawnComponents(outline) === 0) return { ok: false, reason: NOTHING_LEFT[op] };

  const [base, ...rest] = shapes;
  const next = withOutline(design, base, outline);
  const gone = rest.map((s) => s.id);
  const layers = deleteItems({ elements: design.elements.map((e) => (e.id === base.id ? next : e)), groups: design.groups ?? [] }, gone);
  const { groups: _old, ...plain } = design;
  void _old;
  return {
    ok: true,
    design: { ...plain, elements: layers.elements, ...(layers.groups.length ? { groups: layers.groups } : {}) },
    id: base.id,
    merged: rest.length,
    exact,
  };
};

/**
 * Merge one shape layer's components — drawn over one another with their
 * own operations — into a single outline covering the same area.
 */
export const mergeShapeComponents = (design: LabelDesign, id: string): CombineOutcome => {
  const el = design.elements.find((e) => e.id === id);
  if (!el || el.type !== "shape" || !hasComponentsToMerge(el)) return { ok: false, reason: "Select a shape layer made of several components to merge them." };
  if (hasWarp(el)) return { ok: false, reason: `“${el.name}” is warped. Remove the warp to merge its components.` };
  const path = readTarget(design, { kind: "shape", id });
  if (!path) return { ok: false, reason: "That shape has no outline." };
  const outline = mergeComponents(path);
  if (!outline || !sameArea([path], "combine", outline)) {
    return { ok: false, reason: "These components meet in a way that couldn't be worked out exactly. Nudge one of them slightly and try again." };
  }
  if (drawnComponents(outline) === 0) return { ok: false, reason: "The components cancel each other out: nothing would be left." };
  const next = withOutline(design, el, outline);
  return { ok: true, design: { ...design, elements: design.elements.map((e) => (e.id === id ? next : e)) }, id, merged: 0, exact: true };
};
