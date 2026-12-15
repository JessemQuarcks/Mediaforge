import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement, PathOp, ShapeElement, ShapeKind } from "../../types";
import { lineBox, shapeToolFor } from "../shapes";
import { combinableShapes, combineShapeLayers, hasComponentsToMerge, mergeShapeComponents, mergeWouldChange } from "./combineShapes";
import { combinePaths, sameArea } from "./boolean";
import { pathBounds } from "./bezier";
import { readTarget } from "./targets";

/**
 * Combining shape layers on a design: which layer stays, what it keeps,
 * what goes — and that the layer left draws the area the operation says,
 * wherever the shapes were turned or flipped.
 */

const shape = (id: string, kind: ShapeKind, x: number, y: number, w: number, h: number, extra: Partial<ShapeElement> = {}): ShapeElement => ({
  id,
  type: "shape",
  name: id,
  shape: kind,
  x,
  y,
  width: w,
  height: h,
  rotation: 0,
  visible: true,
  fill: "#ff0000",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
  ...extra,
});

const design = (elements: LabelElement[], extra: Partial<LabelDesign> = {}): LabelDesign => ({
  id: "d1",
  name: "Test",
  width: 100,
  height: 60,
  unit: "mm",
  background: "#ffffff",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
  elements,
  ...extra,
});

const outlineOf = (d: LabelDesign, id: string) => readTarget(d, { kind: "shape", id })!;
const shapeOf = (d: LabelDesign, id: string) => d.elements.find((e) => e.id === id) as ShapeElement;
const done = (outcome: ReturnType<typeof combineShapeLayers>) => {
  if (!outcome.ok) throw new Error(outcome.reason);
  return outcome;
};

describe("combining shape layers", () => {
  const card = shape("card", "rectangle", 10, 10, 40, 30, { fill: "#fde68a", border: { style: "solid", width: 0.8, color: "#111827", radius: 0 }, opacity: 80 });
  const disc = shape("disc", "ellipse", 35, 25, 30, 30, { fill: "#93c5fd" });
  const text = { id: "t", type: "text", name: "Caption", x: 0, y: 0, width: 10, height: 5, rotation: 0, visible: true } as unknown as LabelElement;

  it("leaves one layer: the backmost shape, with its own fill, stroke and place in the stack", () => {
    const before = design([text, card, disc]);
    const out = done(combineShapeLayers(before, ["disc", "card"], "combine"));
    expect(out.design.elements.map((e) => e.id)).toEqual(["t", "card"]);
    expect(out).toMatchObject({ id: "card", merged: 1, exact: true });
    const result = shapeOf(out.design, "card");
    expect(result).toMatchObject({ shape: "path", fill: "#fde68a", opacity: 80, name: "card" });
    expect(result.border).toMatchObject({ style: "solid", width: 0.8, color: "#111827" });
    // Its box is the box of the outline: both shapes' extent.
    expect(result).toMatchObject({ x: 10, y: 10, width: 55, height: 45 });
    // The design that went in is untouched.
    expect(before.elements).toHaveLength(3);
  });

  it.each<[PathOp, number]>([
    ["combine", 1],
    ["subtract", 1],
    ["intersect", 1],
    ["exclude", 2],
  ])("%s: the layer left draws exactly that area, as one outline", (op, components) => {
    const before = design([card, disc]);
    const out = done(combineShapeLayers(before, ["card", "disc"], op));
    const outline = outlineOf(out.design, "card");
    expect(outline.subpaths).toHaveLength(components);
    expect(sameArea([outlineOf(before, "card"), outlineOf(before, "disc")], op, outline)).toBe(true);
  });

  it("subtracts whatever is in front from the shape at the back, whichever was clicked first", () => {
    const before = design([card, disc]);
    const out = done(combineShapeLayers(before, ["disc", "card"], "subtract"));
    expect(out.id).toBe("card");
    expect(pathBounds(outlineOf(out.design, "card"))).toMatchObject({ x: 10, y: 10, width: 40, height: 30 });
  });

  it("works where shapes are turned and flipped: the outline is where each was drawn", () => {
    const turned = shape("bar", "rectangle", 20, 20, 40, 10, { rotation: 35 });
    const flipped = shape("tri", "triangle", 30, 10, 30, 30, { flipY: true, rotation: -20 });
    const before = design([turned, flipped]);
    for (const op of ["combine", "subtract", "intersect", "exclude"] as PathOp[]) {
      const out = done(combineShapeLayers(before, ["bar", "tri"], op));
      // The base keeps its rotation; its new outline, read back through it, covers the right area.
      expect(shapeOf(out.design, "bar").rotation).toBe(35);
      expect(sameArea([outlineOf(before, "bar"), outlineOf(before, "tri")], op, outlineOf(out.design, "bar")), op).toBe(true);
    }
  });

  it("takes any number of shapes, and shapes that were themselves combined", () => {
    const hole = shape("hole", "ellipse", 20, 15, 12, 12);
    const tab = shape("tab", "rectangle", 45, 25, 25, 12);
    const before = design([card, hole, tab]);
    const cut = done(combineShapeLayers(before, ["card", "hole"], "subtract"));
    expect(outlineOf(cut.design, "card").subpaths.map((sp) => sp.op)).toEqual(["combine", "subtract"]);
    const joined = done(combineShapeLayers(cut.design, ["card", "tab"], "combine"));
    const outline = outlineOf(joined.design, "card");
    expect(joined.design.elements).toHaveLength(1);
    expect(outline.subpaths.map((sp) => sp.op)).toEqual(["combine", "subtract"]);
    const wanted = combinePaths([combinePaths([outlineOf(before, "card"), outlineOf(before, "hole")], "subtract")!, outlineOf(before, "tab")], "combine")!;
    expect(sameArea([wanted], "combine", outline)).toBe(true);
    // All three at once is the same as one after the other, for uniting.
    const all = done(combineShapeLayers(before, ["card", "hole", "tab"], "combine"));
    expect(all.merged).toBe(2);
  });

  it("gives a stock-named layer a name that still fits", () => {
    const before = design([shape("a", "rectangle", 0, 0, 20, 20, { name: "Shape" }), shape("b", "ellipse", 10, 10, 20, 20, { name: "Ellipse" })]);
    expect(shapeOf(done(combineShapeLayers(before, ["a", "b"], "combine")).design, "a").name).toBe("Shape 1");
    const named = design([shape("a", "rectangle", 0, 0, 20, 20, { name: "Badge" }), shape("b", "ellipse", 10, 10, 20, 20)]);
    expect(shapeOf(done(combineShapeLayers(named, ["a", "b"], "combine")).design, "a").name).toBe("Badge");
  });

  it("drops what only a built-in shape has", () => {
    const star = shape("star", "star", 0, 0, 30, 30, { sides: 7, innerRadius: 40 });
    const out = done(combineShapeLayers(design([star, shape("b", "ellipse", 10, 10, 30, 30)]), ["star", "b"], "combine"));
    const result = shapeOf(out.design, "star");
    expect(result.sides).toBeUndefined();
    expect(result.innerRadius).toBeUndefined();
    expect(result.path?.subpaths.length).toBeGreaterThan(0);
  });

  it("removes the shapes folded in from their groups, and takes a group as its shapes", () => {
    const grouped = design([{ ...card, groupId: "g" }, { ...disc, groupId: "g" }], { groups: [{ id: "g", name: "Badge", visible: true, collapsed: false }] });
    expect(combinableShapes(grouped, ["g"]).map((s) => s.id)).toEqual(["card", "disc"]);
    const out = done(combineShapeLayers(grouped, ["g"], "combine"));
    expect(out.design.elements.map((e) => [e.id, e.groupId])).toEqual([["card", "g"]]);
  });

  it("says why, and changes nothing, when it can't", () => {
    const line = shape("line", "line", 0, 0, 30, 2);
    expect(combineShapeLayers(design([card]), ["card"], "combine")).toMatchObject({ ok: false });
    // A line has no area: it doesn't count as a second shape.
    expect(combineShapeLayers(design([card, line]), ["card", "line"], "combine")).toMatchObject({ ok: false, reason: expect.stringMatching(/two or more/) });
    expect(combineShapeLayers(design([card, text]), ["card", "t"], "combine")).toMatchObject({ ok: false });
    const apart = design([card, shape("far", "ellipse", 70, 40, 10, 10)]);
    expect(combineShapeLayers(apart, ["card", "far"], "intersect")).toMatchObject({ ok: false, reason: expect.stringMatching(/nothing would be left/) });
    const covered = design([shape("small", "ellipse", 20, 20, 5, 5), shape("big", "rectangle", 0, 0, 60, 60)]);
    expect(combineShapeLayers(covered, ["small", "big"], "subtract")).toMatchObject({ ok: false, reason: expect.stringMatching(/nothing would be left/) });
    // A warp's grid is sixteen points; any that isn't the flat one bends the layer.
    const warp: ShapeElement["warp"] = { style: "custom", bend: 0, grid: Array.from({ length: 32 }, (_, i) => (i % 2 === 0 ? ((i / 2) % 4) / 3 : Math.floor(i / 8) / 3 + (i === 1 ? 0.2 : 0))) };
    expect(combineShapeLayers(design([{ ...card, warp }, disc]), ["card", "disc"], "combine")).toMatchObject({ ok: false, reason: expect.stringMatching(/warped/) });
  });
});

describe("merging one layer's components", () => {
  const withComponents = (): LabelDesign => {
    // A layer drawn with the Pen in Shape mode: a square, another overlapping it, and a third subtracting from both.
    const sq = (x: number, y: number, s: number, op: PathOp) => ({ closed: true, op, points: [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }] });
    const el = shape("pen", "path", 10, 10, 40, 40, { path: { subpaths: [sq(0, 0, 0.6, "combine"), sq(0.4, 0.4, 0.6, "combine"), sq(0.3, 0.3, 0.2, "subtract")] } });
    return design([el]);
  };

  it("gives one outline covering the same area, in the same layer", () => {
    const before = withComponents();
    expect(hasComponentsToMerge(shapeOf(before, "pen"))).toBe(true);
    expect(mergeWouldChange(shapeOf(before, "pen"))).toBe(true);
    const out = done(mergeShapeComponents(before, "pen"));
    const outline = outlineOf(out.design, "pen");
    expect(sameArea([outlineOf(before, "pen")], "combine", outline)).toBe(true);
    expect(outline.subpaths.map((sp) => sp.op)).toEqual(["combine", "subtract"]);
    // Merged once, there is nothing more to merge.
    expect(mergeWouldChange(shapeOf(out.design, "pen"))).toBe(false);
  });

  it("is not offered for a plain shape, or one whose components are already apart", () => {
    expect(mergeWouldChange(shape("r", "rectangle", 0, 0, 10, 10))).toBe(false);
    const sq = (x: number) => ({ closed: true, op: "combine" as const, points: [{ x, y: 0 }, { x: x + 0.2, y: 0 }, { x: x + 0.2, y: 1 }, { x, y: 1 }] });
    expect(mergeWouldChange(shape("two", "path", 0, 0, 50, 10, { path: { subpaths: [sq(0), sq(0.6)] } }))).toBe(false);
    expect(mergeShapeComponents(design([shape("r", "rectangle", 0, 0, 10, 10)]), "r")).toMatchObject({ ok: false });
  });
});

describe("the shape tools", () => {
  it("are the Shape tool set to one shape; a rectangle with a corner radius is the rounded one", () => {
    expect(shapeToolFor("rectangle", 0)).toBe("rectangle");
    expect(shapeToolFor("rectangle", 2.5)).toBe("rounded");
    expect(shapeToolFor("ellipse", 3)).toBe("ellipse");
    expect(shapeToolFor("line", 0)).toBe("line");
    expect(shapeToolFor("polygon", 0)).toBe("polygon");
    // Everything else belongs to the custom slot.
    expect(shapeToolFor("star", 0)).toBeNull();
    expect(shapeToolFor("heart", 0)).toBeNull();
  });

  it("a line's box is as long as the drag and turned to its angle, centred on it", () => {
    expect(lineBox({ x: 10, y: 20 }, { x: 40, y: 20 })).toEqual({ x: 10, y: 19, width: 30, height: 2, rotation: 0 });
    // Straight down: 90°, the box turned about the line's middle.
    expect(lineBox({ x: 10, y: 10 }, { x: 10, y: 50 })).toEqual({ x: -10, y: 29, width: 40, height: 2, rotation: 90 });
    const diagonal = lineBox({ x: 0, y: 0 }, { x: 30, y: 40 });
    expect(diagonal).toMatchObject({ width: 50, rotation: 53.13 });
    expect([diagonal.x + diagonal.width / 2, diagonal.y + diagonal.height / 2]).toEqual([15, 20]);
    // Drawn right to left it points the other way.
    expect(lineBox({ x: 40, y: 20 }, { x: 10, y: 20 }).rotation).toBe(180);
  });
});
