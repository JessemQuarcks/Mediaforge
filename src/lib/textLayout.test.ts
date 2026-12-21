import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement, TextElement, Typography, VectorPath } from "../types";
import { DEFAULT_TYPOGRAPHY } from "./defaults";
import { normalizeDesign } from "./storage";
import {
  fitPointText,
  isPathText,
  isPointText,
  MM_PER_PT,
  normalizeTextPath,
  offsetAlong,
  outward,
  pathTextContent,
  pathTextLayout,
  reseam,
  subpathLength,
  textBlocks,
  typographyToCss,
} from "./textLayout";
import { normalizeTypography, patchTypography } from "./typography";
import { elementPatch, readTarget } from "./paths/targets";
import { releaseFromPath, typeOnPathPatch, typePathAt } from "./paths/usePaths";
import { cubicAt, segment, segmentCount } from "./paths/bezier";
import type { Subpath } from "../types";

const type = (patch: Partial<Typography> = {}): Typography => ({ ...DEFAULT_TYPOGRAPHY, ...patch });

const line = (x0: number, y0: number, x1: number, y1: number): VectorPath => ({
  subpaths: [{ points: [{ x: x0, y: y0 }, { x: x1, y: y1 }], closed: false, op: "combine" }],
});

const text = (patch: Partial<TextElement> = {}): TextElement => ({
  id: "t",
  type: "text",
  name: "Title",
  x: 0,
  y: 0,
  width: 40,
  height: 10,
  rotation: 0,
  visible: true,
  text: "Hello",
  typography: type(),
  ...patch,
});

const design = (elements: LabelElement[]): LabelDesign => ({
  id: "d",
  name: "D",
  width: 100,
  height: 60,
  unit: "mm",
  background: "#ffffff",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
  fonts: [],
  elements,
});

describe("typography", () => {
  it("a typography from before the new settings reads back exactly as it was", () => {
    const old = type({ fontSize: 12, letterSpacing: 1.5, lineHeight: 1.4, align: "center" });
    expect(normalizeTypography(old)).toEqual(old);
    expect(Object.keys(normalizeTypography(old))).toEqual(Object.keys(old));
    // And draws with the same CSS.
    expect(typographyToCss(old)).toMatchObject({ textDecoration: "none", letterSpacing: "1.5pt", lineHeight: 1.4, textAlign: "center" });
    expect(typographyToCss(old)).not.toHaveProperty("fontVariantCaps");
    expect(textBlocks("One\nTwo", old)).toEqual([{ text: "One\nTwo", style: undefined }]);
  });

  it("keeps the new settings, clamped, and drops the ones that are off", () => {
    const t = normalizeTypography({
      ...type(),
      strikethrough: true,
      smallCaps: false,
      baselineShift: 9999,
      indentLeft: 6,
      indentFirst: -4,
      spaceAfter: -3,
      spaceBefore: "2",
    });
    expect(t).toMatchObject({ strikethrough: true, baselineShift: 200, indentLeft: 6, indentFirst: -4 });
    for (const key of ["smallCaps", "spaceAfter", "spaceBefore", "indentRight"]) expect(t).not.toHaveProperty(key);
  });

  it("switching a setting back off stores it as unset", () => {
    const on = patchTypography(type(), { strikethrough: true, spaceAfter: 4 });
    expect(on).toMatchObject({ strikethrough: true, spaceAfter: 4 });
    expect(patchTypography(on, { strikethrough: false, spaceAfter: 0 })).toEqual(type());
  });

  it("underline and strikethrough draw together; small caps are a font variant", () => {
    const css = typographyToCss(type({ underline: true, strikethrough: true, smallCaps: true }));
    expect(css.textDecoration).toBe("underline line-through");
    expect(css.fontVariantCaps).toBe("small-caps");
    // The app's root style switches font synthesis off; small caps need it back.
    expect(css.fontSynthesisSmallCaps).toBe("auto");
  });

  it("paragraph settings make each line break a paragraph of its own", () => {
    const blocks = textBlocks("One\n\nThree", type({ indentLeft: 4, indentFirst: 6, spaceAfter: 3, baselineShift: 2 }));
    expect(blocks.map((b) => b.text)).toEqual(["One", "​", "Three"]);
    expect(blocks[0].style).toEqual({
      display: "block",
      position: "relative",
      top: "-2pt",
      marginLeft: "4pt",
      textIndent: "6pt",
      marginBottom: "3pt",
    });
  });
});

describe("type on a path", () => {
  it("a click on a path gives the layer its own copy, in fractions of a box fitted to it", () => {
    const path: VectorPath = { subpaths: [...line(0, 0, 5, 5).subpaths, ...line(10, 20, 50, 40).subpaths] };
    const hit = typePathAt(path, { x: 30, y: 30.2 }, 0.5);
    // Only the component that was clicked, and how far along it the click was.
    expect(hit?.path.subpaths).toHaveLength(1);
    expect(hit?.offset).toBeCloseTo(50, 0);
    expect(typePathAt(path, { x: 30, y: 45 }, 0.5)).toBeNull();

    const el = { ...text({ textMode: "point" }), ...typeOnPathPatch(text({ textMode: "point" }), hit!.path, hit!.offset) } as TextElement;
    expect(el).toMatchObject({ x: 10, y: 20, width: 40, height: 20 });
    expect(el.textPath?.path.subpaths[0].points).toEqual([{ x: 0, y: 0 }, { x: 1, y: 1 }]);
    expect(isPathText(el)).toBe(true);
    // The source path is untouched.
    expect(path.subpaths[1].points[0]).toEqual({ x: 10, y: 20 });
  });

  it("lays the type out in millimetres along the path", () => {
    const el = text({
      x: 10,
      y: 20,
      width: 40,
      height: 20,
      text: "Fresh\npressed",
      typography: type({ fontSize: 12, letterSpacing: 2, align: "center", textTransform: "uppercase", baselineShift: 3, underline: true }),
      textPath: { path: line(0, 0, 1, 1) },
    });
    const layout = pathTextLayout(el as TextElement & { textPath: NonNullable<TextElement["textPath"]> });
    expect(layout).toMatchObject({ d: "M0 0 L40 20", text: "FRESH PRESSED", anchor: "middle", startOffset: 50 });
    expect(layout?.dy).toBeCloseTo(-3 * MM_PER_PT);
    expect(layout?.style).toMatchObject({ fontSize: `${12 * MM_PER_PT}px`, letterSpacing: `${2 * MM_PER_PT}px`, textDecoration: "underline" });
  });

  it("a chosen position stays put when the type is flipped to the other side", () => {
    const base = text({ width: 40, height: 20, textPath: { path: line(0, 0, 1, 1), offset: 25 } });
    const flipped = { ...base, textPath: { ...base.textPath!, flip: true } };
    const as = (el: TextElement) => pathTextLayout(el as TextElement & { textPath: NonNullable<TextElement["textPath"]> });
    expect(as(base)).toMatchObject({ d: "M0 0 L40 20", startOffset: 25 });
    expect(as(flipped)).toMatchObject({ d: "M40 20 L0 0", startOffset: 75 });
    // With no chosen position the type starts at whichever end is now the start.
    expect(as({ ...flipped, textPath: { path: line(0, 0, 1, 1), flip: true } })?.startOffset).toBe(0);
  });

  it("capitalises without CSS, and reads line breaks as spaces", () => {
    expect(pathTextContent("fresh  lime\njuice (cold-pressed)", type({ textTransform: "capitalize" }))).toBe("Fresh  Lime Juice (Cold-Pressed)");
    expect(pathTextContent("Keep FROZEN", type({ textTransform: "lowercase" }))).toBe("keep frozen");
  });

  it("measures how far along a path a point is", () => {
    const sp = { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 30 }], closed: false, op: "combine" as const };
    expect(offsetAlong(sp, 0, 0.5)).toBeCloseTo(12.5, 1);
    expect(offsetAlong(sp, 1, 0.5)).toBeCloseTo(62.5, 1);
  });

  it("editing the path through the path tools refits the box and keeps the type its size", () => {
    const el = { ...text(), ...typeOnPathPatch(text(), line(10, 20, 50, 40), 30) } as TextElement;
    const d = design([el]);
    const target = { kind: "type" as const, id: "t" };
    expect(readTarget(d, target)?.subpaths[0].points).toEqual([{ x: 10, y: 20 }, { x: 50, y: 40 }]);

    // Nudge the end anchor.
    const patch = elementPatch(el, target, line(10, 20, 70, 50));
    const next = { ...el, ...patch } as TextElement;
    expect(next).toMatchObject({ x: 10, y: 20, width: 60, height: 30 });
    expect(next.textPath).toMatchObject({ offset: 30 });
    expect(pathTextLayout(next as TextElement & { textPath: NonNullable<TextElement["textPath"]> })?.d).toBe("M0 0 L60 30");
    // The edit moved the box, but it was the path that changed: the type is not rescaled.
    expect((fitPointText(d, design([next])).elements[0] as TextElement).typography.fontSize).toBe(el.typography.fontSize);
  });

  it("resizing the layer's box scales the type with its path", () => {
    const el = { ...text({ typography: type({ fontSize: 10 }) }), ...typeOnPathPatch(text(), line(10, 20, 50, 40)) } as TextElement;
    const resized = { ...el, width: 80, height: 40 };
    const out = fitPointText(design([el]), design([resized])).elements[0] as TextElement;
    expect(out.typography.fontSize).toBe(20);
    // Moving it does nothing.
    const moved = design([{ ...el, x: 30 }]);
    expect(fitPointText(design([el]), moved)).toBe(moved);
  });

  it("released from its path the layer is point text again", () => {
    const el = { ...text(), ...typeOnPathPatch(text(), line(10, 20, 50, 40)) } as TextElement;
    const free = releaseFromPath(el) as TextElement;
    expect(free.textPath).toBeUndefined();
    expect(isPointText(free)).toBe(true);
    expect(free.text).toBe("Hello");
  });

  it("survives a save and reload, and a broken path falls back to ordinary text", () => {
    const el = { ...text(), ...typeOnPathPatch(text(), line(10, 20, 50, 40), 30), textPath: { path: line(0, 0, 1, 1), offset: 30, flip: true } } as TextElement;
    const back = normalizeDesign(JSON.parse(JSON.stringify(design([el]))))!.elements[0] as TextElement;
    expect(back.textPath).toEqual({ path: line(0, 0, 1, 1), offset: 30, flip: true });
    expect(back.textMode).toBeUndefined();

    expect(normalizeTextPath({ path: "nope" })).toBeUndefined();
    expect(normalizeTextPath({ path: line(0, 0, 1, 1), offset: 400 })?.offset).toBe(100);
    const plain = normalizeDesign(JSON.parse(JSON.stringify(design([{ ...text({ textMode: "point" }), textPath: 3 } as unknown as LabelElement]))))!.elements[0] as TextElement;
    expect(plain.textPath).toBeUndefined();
    expect(plain.textMode).toBe("point");
  });
});

describe("type round a closed path", () => {
  /** A 40 × 20 mm rectangle from (10, 10), drawn the way given. */
  const rect = (clockwise: boolean): Subpath => {
    const points = [{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 30 }, { x: 10, y: 30 }];
    return { points: clockwise ? points : [points[0], points[3], points[2], points[1]], closed: true, op: "combine" };
  };
  /** A circle of radius 10 about (20, 20), as four curves, anticlockwise as it is seen — the way shapes are traced. */
  const circle = (): Subpath => {
    const k = 5.5228;
    return {
      closed: true,
      op: "combine",
      points: [
        { x: 30, y: 20, in: { x: 30, y: 20 + k }, out: { x: 30, y: 20 - k }, smooth: true },
        { x: 20, y: 10, in: { x: 20 + k, y: 10 }, out: { x: 20 - k, y: 10 }, smooth: true },
        { x: 10, y: 20, in: { x: 10, y: 20 - k }, out: { x: 10, y: 20 + k }, smooth: true },
        { x: 20, y: 30, in: { x: 20 - k, y: 30 }, out: { x: 20 + k, y: 30 }, smooth: true },
      ],
    };
  };
  const layoutOf = (el: TextElement) => pathTextLayout(el as TextElement & { textPath: NonNullable<TextElement["textPath"]> });
  /** Points along a component, to compare shapes by. */
  const trace = (sp: Subpath) =>
    Array.from({ length: segmentCount(sp) }, (_, i) => [0, 0.25, 0.5, 0.75].map((t) => cubicAt(segment(sp, i), t))).flat();

  it("moves a closed path's seam without changing its shape or its length", () => {
    const sp = circle();
    const moved = reseam(sp, 30);
    expect(moved.closed).toBe(true);
    expect(subpathLength(moved)).toBeCloseTo(subpathLength(sp), 2);
    // It starts 30% of the way round: 108° on from 3 o'clock, anticlockwise.
    const start = moved.points[0];
    expect(Math.hypot(start.x - 20, start.y - 20)).toBeCloseTo(10, 1);
    expect((Math.atan2(20 - start.y, start.x - 20) * 180) / Math.PI).toBeCloseTo(108, 0);
    // Every point of the new one lies on the old circle.
    for (const p of trace(moved)) expect(Math.hypot(p.x - 20, p.y - 20)).toBeCloseTo(10, 1);
    // On an anchor it only turns the list; nowhere, or on an open path, nothing.
    expect(reseam(sp, 25).points).toHaveLength(4);
    expect(reseam(sp, 25).points[0]).toMatchObject({ x: 20, y: 10 });
    expect(reseam(sp, 0)).toBe(sp);
    const open = line(0, 0, 10, 0).subpaths[0];
    expect(reseam(open, 40)).toBe(open);
  });

  it("turns a closed path clockwise, so type stands outside it; an open path keeps its direction", () => {
    expect(outward(rect(true))).toEqual(rect(true));
    const turned = outward(rect(false));
    expect(turned.points.map((p) => [p.x, p.y])).toEqual([[50, 10], [50, 30], [10, 30], [10, 10]]);
    const open = line(10, 0, 0, 0).subpaths[0];
    expect(outward(open)).toBe(open);
  });

  it("a click on a shape's outline sets the type on its outside, anchored where it was clicked", () => {
    const hit = typePathAt({ subpaths: [circle()] }, { x: 20, y: 10.2 }, 1)!;
    // Turned clockwise; the click was at the top.
    const sp = hit.path.subpaths[0];
    const where = cubicAt(segment(sp, 0), 0.01);
    expect(where.y).toBeLessThan(sp.points[0].y + 0.01);
    const el = { ...text(), ...typeOnPathPatch(text({ typography: type({ align: "center" }) }), hit.path, hit.offset) } as TextElement;
    expect(el).toMatchObject({ x: 10, y: 10, width: 20, height: 20 });
    const layout = layoutOf({ ...el, typography: type({ align: "center" }) })!;
    // Centred on the click: the seam is at the bottom, half the circle away.
    expect(layout).toMatchObject({ anchor: "middle", startOffset: 50 });
    const start = /^M([\d.]+) ([\d.]+)/.exec(layout.d)!;
    expect(Number(start[1])).toBeCloseTo(10, 0);
    expect(Number(start[2])).toBeCloseTo(20, 0);
    // The same path given straight to the layer (Set Type on Path) is turned too.
    const direct = typeOnPathPatch(text(), { subpaths: [circle()] });
    expect(outward(direct.textPath!.path.subpaths[0])).toEqual(direct.textPath!.path.subpaths[0]);
  });

  it("runs on past where the path began: left from its anchor all the way round, right up to it", () => {
    const box = { x: 10, y: 10, width: 40, height: 20 };
    const path = { subpaths: [{ ...rect(true), points: rect(true).points.map((p) => ({ x: (p.x - 10) / 40, y: (p.y - 10) / 20 })) }] };
    // A quarter of the way round a 120 mm rectangle is 30 mm: on the top edge.
    const left = layoutOf(text({ ...box, textPath: { path, offset: 25 } }))!;
    expect(left).toMatchObject({ anchor: "start", startOffset: 0 });
    expect(left.d.startsWith("M30 0 ")).toBe(true);
    const right = layoutOf(text({ ...box, typography: type({ align: "right" }), textPath: { path, offset: 25 } }))!;
    expect(right).toMatchObject({ anchor: "end", startOffset: 100 });
    expect(right.d.startsWith("M30 0 ")).toBe(true);
    // With no position chosen the path is as it was drawn.
    expect(layoutOf(text({ ...box, textPath: { path } }))!.d).toBe("M0 0 L40 0 L40 20 L0 20 L0 0 Z");
  });

  it("flipped to the other side the type keeps its place on a closed path", () => {
    const box = { x: 10, y: 10, width: 40, height: 20 };
    const path = { subpaths: [{ ...rect(true), points: rect(true).points.map((p) => ({ x: (p.x - 10) / 40, y: (p.y - 10) / 20 })) }] };
    const flipped = layoutOf(text({ ...box, textPath: { path, offset: 25, flip: true } }))!;
    // Still from the point 30 mm along the top edge, now running back towards the corner.
    expect(flipped.d.startsWith("M30 0 L0 0 ")).toBe(true);
    expect(flipped).toMatchObject({ anchor: "start", startOffset: 0 });
  });
});

