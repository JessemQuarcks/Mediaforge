import { describe, expect, it } from "vitest";
import { NO_BORDER } from "../defaults";
import { layerHit, layersAt } from "../hitTest";
import { MAX_ELEMENTS } from "../storage";
import type { ImageElement, LabelDesign, LabelElement, ShapeElement, VectorPath } from "../../types";
import { applyTrace, canTrace, tracePath, traceShape } from "./apply";
import type { TraceLayer } from "./trace";

/** A closed rectangle in fractions of the picture. */
const rect = (x0: number, y0: number, x1: number, y1: number, op: "combine" | "subtract" = "combine") => ({
  closed: true,
  op,
  points: [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ],
});
const layer = (color: string, path: VectorPath): TraceLayer => ({ color, path, anchors: path.subpaths.reduce((n, sp) => n + sp.points.length, 0), share: 0.5 });

/** Paper over everything; a red frame (a square with a square hole) on the right half. */
const PAPER = layer("#ffffff", { subpaths: [rect(0, 0, 1, 1)] });
const FRAME = layer("#cc0000", { subpaths: [rect(0.5, 0.2, 0.9, 0.8), rect(0.6, 0.4, 0.8, 0.6, "subtract")] });

const image = (over: Partial<ImageElement> = {}): ImageElement => ({ id: "logo", type: "image", name: "Logo", x: 10, y: 20, width: 40, height: 20, rotation: 0, visible: true, src: "data:image/png;base64,AAAA", ...over }) as ImageElement;
const other: LabelElement = { id: "top", type: "shape", name: "Top", x: 0, y: 0, width: 5, height: 5, rotation: 0, visible: true, fill: "#000000", border: { ...NO_BORDER } } as LabelElement;
const design = (el: LabelElement = image(), extra: Partial<LabelDesign> = {}): LabelDesign => ({
  id: "d1",
  name: "D",
  width: 100,
  height: 60,
  unit: "mm",
  background: "#ffffff",
  border: { ...NO_BORDER },
  fonts: [],
  elements: [el, other],
  ...extra,
});
const ids = () => {
  let i = 0;
  return () => `n${(i += 1)}`;
};
const shapes = (d: LabelDesign) => d.elements.filter((e): e is ShapeElement => e.type === "shape" && e.shape === "path");

describe("canTrace", () => {
  it("takes pictures, pixel layers and smart objects — with something in them", () => {
    expect(canTrace(image())).toBe(true);
    expect(canTrace(image({ src: "" }))).toBe(false);
    expect(canTrace({ ...other })).toBe(false);
    expect(canTrace(null)).toBe(false);
    expect(canTrace({ id: "s", type: "smart", name: "S", x: 0, y: 0, width: 1, height: 1, rotation: 0, visible: true, sourceId: "x" } as LabelElement)).toBe(true);
  });
});

describe("a trace as shape layers", () => {
  it("puts one shape layer per colour above the traced layer, in a group, and hides the original", () => {
    const out = applyTrace(design(), "logo", [PAPER, FRAME], { output: "shapes", keepOriginal: true }, ids());
    if (!out.ok) throw new Error(out.reason);
    const d = out.design;
    expect(d.elements.map((e) => e.name)).toEqual(["Logo", "Logo #FFFFFF", "Logo #CC0000", "Top"]);
    expect(d.elements[0].visible).toBe(false);
    expect(d.groups).toEqual([{ id: "n1", name: "Logo trace", visible: true, collapsed: false }]);
    expect(shapes(d).every((s) => s.groupId === "n1")).toBe(true);
    expect(out.select).toEqual(["n1"]);
    expect(out.layers).toBe(2);
    // Real shapes: a fill, no stroke, a path.
    const [paper, frame] = shapes(d);
    expect(paper).toMatchObject({ fill: "#ffffff", shape: "path", x: 10, y: 20, width: 40, height: 20, border: { style: "none" } });
    // Each in a box drawn tightly round it, its outline in fractions of that box.
    expect(frame).toMatchObject({ fill: "#cc0000", x: 30, y: 24, width: 16, height: 12, rotation: 0 });
    expect(frame.path?.subpaths[0].points.map((p) => [p.x, p.y])).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
    expect(frame.path?.subpaths[1]).toMatchObject({ op: "subtract" });
    expect(frame.path?.subpaths[1].points[0]).toMatchObject({ x: 0.25, y: 0.33333 });
  });

  it("replaces the original when it is not kept, and makes no group for a single colour", () => {
    const out = applyTrace(design(), "logo", [FRAME], { output: "shapes", keepOriginal: false }, ids());
    if (!out.ok) throw new Error(out.reason);
    expect(out.design.elements.map((e) => e.name)).toEqual(["Logo trace", "Top"]);
    expect(out.design.groups).toBeUndefined();
    expect(out.select).toEqual([shapes(out.design)[0].id]);
  });

  it("stays in the traced layer's group", () => {
    const grouped = design(image({ groupId: "g" }), { groups: [{ id: "g", name: "Art", visible: true, collapsed: false }] });
    const many = applyTrace(grouped, "logo", [PAPER, FRAME], { output: "shapes", keepOriginal: true }, ids());
    if (!many.ok) throw new Error(many.reason);
    expect(many.design.groups?.find((g) => g.id === "n1")).toMatchObject({ parentId: "g" });
    const one = applyTrace(grouped, "logo", [FRAME], { output: "shapes", keepOriginal: true }, ids());
    if (!one.ok) throw new Error(one.reason);
    expect(shapes(one.design)[0].groupId).toBe("g");
  });

  it("lands exactly on a rotated picture: each shape turns about its own centre", () => {
    // Turned a quarter: the frame, right of centre, is now below it.
    const el = image({ rotation: 90 });
    const s = traceShape(el, FRAME, "s", "S") as ShapeElement;
    expect(s.rotation).toBe(90);
    // Its centre was 8 mm right of the picture's centre (30,30): turned a quarter clockwise, 8 mm below.
    expect(s.x + s.width / 2).toBeCloseTo(30);
    expect(s.y + s.height / 2).toBeCloseTo(38);
    expect([s.width, s.height]).toEqual([16, 12]);
  });

  it("keeps a skewed picture's whole box and transform", () => {
    const skew = [0, 0, 1, 0.2, 1, 1, 0, 0.8];
    const s = traceShape(image({ distort: skew }), FRAME, "s", "S") as ShapeElement;
    expect(s).toMatchObject({ x: 10, y: 20, width: 40, height: 20, distort: skew });
    expect(s.path).toBe(FRAME.path);
  });

  it("refuses rather than overfill a design, and says why", () => {
    const full = design(image(), { elements: [image(), ...Array.from({ length: MAX_ELEMENTS - 1 }, (_, i) => ({ ...other, id: `o${i}` }))] });
    const out = applyTrace(full, "logo", [PAPER, FRAME], { output: "shapes", keepOriginal: true }, ids());
    expect(out).toMatchObject({ ok: false });
    expect(out.ok ? "" : out.reason).toMatch(/holds 200 layers/);
    // Replacing the original frees one place: a single colour fits.
    expect(applyTrace(full, "logo", [FRAME], { output: "shapes", keepOriginal: false }, ids()).ok).toBe(true);
    expect(applyTrace(design(), "gone", [FRAME], { output: "shapes", keepOriginal: true }).ok).toBe(false);
    expect(applyTrace(design(), "logo", [], { output: "shapes", keepOriginal: true }).ok).toBe(false);
  });
});

describe("a trace as paths", () => {
  it("adds one path per colour, in label millimetres, and leaves the layers alone", () => {
    const d = design();
    const out = applyTrace(d, "logo", [PAPER, FRAME], { output: "paths", keepOriginal: false }, ids());
    if (!out.ok) throw new Error(out.reason);
    expect(out.design.elements).toBe(d.elements);
    expect(out.design.paths?.map((p) => p.name)).toEqual(["Logo #FFFFFF", "Logo #CC0000"]);
    expect(out.pathIds).toEqual(["n1", "n2"]);
    expect(out.design.paths?.[1].path.subpaths[0].points.map((p) => [p.x, p.y])).toEqual([[30, 24], [46, 24], [46, 36], [30, 36]]);
    // A second trace of the same layer gets names of its own.
    const again = applyTrace(out.design, "logo", [FRAME], { output: "paths", keepOriginal: false }, ids());
    expect(again.ok && again.design.paths?.map((p) => p.name)).toEqual(["Logo #FFFFFF", "Logo #CC0000", "Logo trace"]);
  });

  it("follows the picture's rotation", () => {
    const p = tracePath(image({ rotation: 180 }), { subpaths: [rect(0, 0, 0.5, 0.5)] });
    // The top-left quarter, turned half round, is the bottom-right one.
    expect(p.subpaths[0].points.map((q) => [q.x, q.y])).toEqual([[50, 40], [30, 40], [30, 30], [50, 30]]);
  });
});

describe("picking traced layers on the canvas", () => {
  const traced = () => {
    const out = applyTrace(design(), "logo", [PAPER, FRAME], { output: "shapes", keepOriginal: true }, ids());
    if (!out.ok) throw new Error(out.reason);
    return out.design;
  };

  it("hits a filled shape by what it paints, not by its box", () => {
    const [, frame] = shapes(traced());
    // On the frame's band; in its hole; in its box's corner is still the band.
    expect(layerHit(frame, { x: 32, y: 30 })).toBe(true);
    expect(layerHit(frame, { x: 38, y: 30 })).toBe(false);
    expect(layerHit(frame, { x: 60, y: 30 })).toBe(false);
  });

  it("so a click picks the layer whose colour is under the pointer", () => {
    const d = traced();
    const names = (x: number, y: number) => layersAt(d, { x, y }).map((e) => e.name);
    expect(names(32, 30)).toEqual(["Logo #CC0000", "Logo #FFFFFF"]);
    // Through the frame's hole: the paper.
    expect(names(38, 30)).toEqual(["Logo #FFFFFF"]);
    expect(names(15, 22)).toEqual(["Logo #FFFFFF"]);
  });

  it("goes by the box again once a shape has a stroke, or no fill", () => {
    const [, frame] = shapes(traced());
    const stroked = { ...frame, border: { ...NO_BORDER, style: "solid" as const, width: 0.5 } };
    expect(layerHit(stroked, { x: 38, y: 30 })).toBe(true);
    expect(layerHit({ ...frame, fill: "none" }, { x: 38, y: 30 })).toBe(true);
  });
});
