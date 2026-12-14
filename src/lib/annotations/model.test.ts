import { describe, expect, it } from "vitest";
import type { Annotations } from "../../types";
import {
  angleBetween,
  annotationMarks,
  clearAnnotations,
  constrainAngle,
  formatAngle,
  formatLength,
  lineAngle,
  measureReadout,
  normalizeAnnotations,
  removeAnnotation,
  snapPoint,
  sweepOf,
  wrapNote,
} from "./model";
import { drawAnnotations } from "./draw";
import { DEFAULT_EXPORT, drawsAnnotations } from "../export/plan";

const some: Annotations = {
  measures: [{ id: "m", a: { x: 10, y: 10 }, b: { x: 40, y: 10 } }],
  counts: [
    { id: "c1", x: 5, y: 5 },
    { id: "c2", x: 15, y: 5 },
    { id: "c3", x: 25, y: 5 },
  ],
  notes: [{ id: "n", x: 50, y: 20, text: "Check the bleed" }],
};

describe("measuring", () => {
  it("reads angles from the horizontal, anticlockwise positive", () => {
    expect(lineAngle({ x: 0, y: 0 }, { x: 10, y: 0 })).toBe(0);
    // Up the screen is +90, as on a protractor.
    expect(lineAngle({ x: 0, y: 0 }, { x: 0, y: -10 })).toBe(90);
    expect(lineAngle({ x: 0, y: 0 }, { x: 0, y: 10 })).toBe(-90);
    expect(lineAngle({ x: 0, y: 0 }, { x: -10, y: 0 })).toBe(180);
    expect(lineAngle({ x: 0, y: 0 }, { x: 10, y: -10 })).toBeCloseTo(45);
    expect(lineAngle({ x: 3, y: 3 }, { x: 3, y: 3 })).toBe(0);
  });

  it("reads the angle between two lines from a shared point", () => {
    expect(angleBetween({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 })).toBeCloseTo(90);
    expect(angleBetween({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: -5, y: 0 })).toBeCloseTo(180);
    expect(angleBetween({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 })).toBeCloseTo(45);
    expect(angleBetween({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 10 })).toBe(0);
  });

  it("gives a line's length, angle and extent, and a second segment's angle", () => {
    expect(measureReadout({ id: "m", a: { x: 0, y: 0 }, b: { x: 30, y: -40 } })).toMatchObject({ length: 50, width: 30, height: 40 });
    const two = measureReadout({ id: "m", a: { x: 0, y: 0 }, b: { x: 30, y: 0 }, c: { x: 0, y: 20 } });
    expect(two.length2).toBe(20);
    expect(two.between).toBeCloseTo(90);
  });

  it("writes lengths in the design's unit", () => {
    expect(formatLength(42.5, "mm")).toBe("42.5 mm");
    expect(formatLength(42.5, "cm")).toBe("4.25 cm");
    expect(formatAngle(-0.01)).toBe("0°");
    expect(formatAngle(33.333)).toBe("33.3°");
  });

  it("Shift keeps a line on 45° steps", () => {
    expect(constrainAngle({ x: 0, y: 0 }, { x: 10, y: 1 })).toEqual({ x: 10, y: 0 });
    expect(constrainAngle({ x: 0, y: 0 }, { x: 1, y: -10 })).toEqual({ x: 0, y: -10 });
    const diagonal = constrainAngle({ x: 0, y: 0 }, { x: 10, y: 8 });
    expect(diagonal.x).toBeCloseTo(diagonal.y);
  });

  it("snaps a point to guides first, then the grid", () => {
    const snap = { xs: [20], ys: [0, 50], tol: 1, grid: 1 };
    expect(snapPoint({ x: 20.6, y: 12.4 }, snap)).toEqual({ x: 20, y: 12 });
    expect(snapPoint({ x: 22.6, y: 49.2 }, snap)).toEqual({ x: 23, y: 50 });
    expect(snapPoint({ x: 22.6, y: 12.44 }, { ...snap, grid: 0 })).toEqual({ x: 22.6, y: 12.44 });
    expect(snapPoint({ x: 20.61234, y: 12.4 }, null)).toEqual({ x: 20.612, y: 12.4 });
  });
});

describe("stored annotations", () => {
  it("keeps what is usable and drops the rest", () => {
    expect(normalizeAnnotations(undefined)).toBeNull();
    expect(normalizeAnnotations({ measures: [], counts: [], notes: [] })).toBeNull();
    const read = normalizeAnnotations({
      measures: [{ id: "m", a: { x: 1, y: 2 }, b: { x: 3, y: 4 }, c: { x: "no", y: 1 } }, { id: "bad", a: { x: 1 } }, 7],
      counts: [{ id: "c", x: 1, y: 2 }, { x: Number.NaN, y: 2 }],
      notes: [{ id: "n", x: 1e9, y: 2, text: 5 }],
    });
    expect(read?.measures).toEqual([{ id: "m", a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }]);
    expect(read?.counts).toEqual([{ id: "c", x: 1, y: 2 }]);
    expect(read?.notes).toEqual([{ id: "n", x: 10000, y: 2, text: "" }]);
  });

  it("removes one annotation, or clears a kind", () => {
    expect(removeAnnotation(some, { kind: "count", id: "c2" }).counts.map((c) => c.id)).toEqual(["c1", "c3"]);
    expect(removeAnnotation(some, { kind: "note", id: "n" }).notes).toEqual([]);
    expect(clearAnnotations(some, "count")).toMatchObject({ counts: [], measures: some.measures, notes: some.notes });
    expect(clearAnnotations(some, "all")).toEqual({ measures: [], counts: [], notes: [] });
  });
});

describe("marks", () => {
  it("numbers count markers by their place, so removing one renumbers the rest", () => {
    const numbers = (a: Annotations) => annotationMarks(a, "mm").flatMap((m) => (m.kind === "count" ? [m.text] : []));
    expect(numbers(some)).toEqual(["1", "2", "3"]);
    expect(numbers(removeAnnotation(some, { kind: "count", id: "c1" }))).toEqual(["1", "2"]);
  });

  it("labels a line with its length and angle, and two lines with the angle between", () => {
    const labels = (a: Annotations, unit: "mm" | "cm" = "mm") => annotationMarks(a, unit).flatMap((m) => (m.kind === "label" ? [m.text] : []));
    expect(labels(some)).toEqual(["30 mm · 0°"]);
    expect(labels(some, "cm")).toEqual(["3 cm · 0°"]);
    const angled = { ...some, measures: [{ ...some.measures[0], c: { x: 10, y: 30 } }] };
    expect(labels(angled)).toEqual(["30 mm", "20 mm", "90°"]);
    expect(annotationMarks(angled, "mm").some((m) => m.kind === "arc")).toBe(true);
  });

  it("writes note text out only when asked (paper and exports)", () => {
    const lines = (noteText: boolean) => annotationMarks(some, "mm", { noteText }).flatMap((m) => (m.kind === "note" ? m.lines : []));
    expect(lines(false)).toEqual([]);
    expect(lines(true)).toEqual(["Check the bleed"]);
  });

  it("wraps long notes and cuts very long ones short", () => {
    expect(wrapNote("one two three four", 9)).toEqual(["one two", "three", "four"]);
    expect(wrapNote("a\n\nb")).toEqual(["a", "b"]);
    expect(wrapNote("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
    const long = wrapNote(Array.from({ length: 40 }, (_, i) => `word${i}`).join(" "), 10, 3);
    expect(long).toHaveLength(3);
    expect(long[2].endsWith("…")).toBe(true);
  });

  it("takes the short way round an arc", () => {
    expect(sweepOf(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    expect(sweepOf(0, (3 * Math.PI) / 2)).toBeCloseTo(-Math.PI / 2);
    expect(sweepOf(3, -3)).toBeCloseTo(2 * Math.PI - 6);
  });

  it("draws on a canvas: lines, numbered markers and the note with its text", () => {
    const calls: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, key: string) =>
        key in target ? target[key] : (...args: unknown[]) => void calls.push(`${key}(${args.map((a) => (typeof a === "number" ? Math.round(a) : a)).join(",")})`),
      set: (target, key: string, value) => ((target[key] = value), true),
    }) as unknown as CanvasRenderingContext2D;
    // 96 DPI: one output px per mark px.
    drawAnnotations(ctx, some, "mm", 96 / 25.4);
    expect(calls).toContain("moveTo(38,38)");
    expect(calls).toContain("lineTo(151,38)");
    expect(calls.filter((c) => /^fillText\([123],/.test(c))).toHaveLength(3);
    expect(calls.some((c) => c.startsWith("fillText(Check the bleed,"))).toBe(true);
    expect(calls.some((c) => c.startsWith("fillText(30 mm · 0°,"))).toBe(true);
  });
});

describe("exporting", () => {
  const design = { annotations: some };
  it("leaves annotations out unless asked, and always out of a cut-out selection", () => {
    expect(DEFAULT_EXPORT.annotations).toBe(false);
    expect(drawsAnnotations({ design: design as never }, DEFAULT_EXPORT)).toBe(false);
    expect(drawsAnnotations({ design: design as never }, { annotations: true, source: "composite" })).toBe(true);
    expect(drawsAnnotations({ design: design as never }, { annotations: true, source: "sheet" })).toBe(true);
    expect(drawsAnnotations({ design: design as never }, { annotations: true, source: "selection" })).toBe(false);
    expect(drawsAnnotations({ design: {} as never }, { annotations: true, source: "composite" })).toBe(false);
  });
});
