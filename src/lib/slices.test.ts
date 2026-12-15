import { describe, expect, it } from "vitest";
import type { LabelDesign, Slice } from "../types";
import {
  clampToLabel,
  cleanSliceName,
  cropSlices,
  divideRect,
  divideSlices,
  MAX_SLICES,
  normalizeSlices,
  readingOrder,
  sliceLabel,
  slicesFromGuides,
  withSlices,
} from "./slices";
import { exportNames, slicePieces } from "./export/plan";

const design = (extra: Partial<LabelDesign> = {}): LabelDesign => ({
  id: "d1",
  name: "Carousel",
  width: 300,
  height: 100,
  unit: "mm",
  background: "#ffffff",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
  elements: [],
  ...extra,
});

const slice = (id: string, x: number, y: number, width: number, height: number, name?: string): Slice => ({ id, x, y, width, height, ...(name ? { name } : {}) });
const boxes = (list: Slice[]) => list.map((s) => [s.x, s.y, s.width, s.height]);

describe("dividing", () => {
  it("cuts a rectangle into equal pieces that tile it exactly, in reading order", () => {
    const pieces = divideRect({ x: 0, y: 0, width: 100, height: 30 }, 3, 2);
    expect(boxes(pieces)).toEqual([
      [0, 0, 33.333, 15],
      [33.333, 0, 33.334, 15],
      [66.667, 0, 33.333, 15],
      [0, 15, 33.333, 15],
      [33.333, 15, 33.334, 15],
      [66.667, 15, 33.333, 15],
    ]);
    // Each starts where the one before it ends: no gap, no overlap.
    for (let i = 1; i < 3; i += 1) expect(pieces[i].x).toBeCloseTo(pieces[i - 1].x + pieces[i - 1].width, 9);
    expect(new Set(pieces.map((p) => p.id)).size).toBe(6);
  });

  it("divides the whole label when no slice is picked, replacing the slices there were", () => {
    const d = design({ slices: [slice("old", 5, 5, 10, 10)] });
    expect(boxes(divideSlices(d, null, 3, 1))).toEqual([
      [0, 0, 100, 100],
      [100, 0, 100, 100],
      [200, 0, 100, 100],
    ]);
  });

  it("divides one slice in its place, carrying its name on", () => {
    const d = design({ slices: [slice("a", 0, 0, 100, 100), slice("b", 100, 0, 200, 100, "story"), slice("c", 0, 0, 1, 1)] });
    const next = divideSlices(d, "b", 2, 1);
    expect(next.map((s) => s.id).filter((id) => id === "a" || id === "c")).toEqual(["a", "c"]);
    expect(next.slice(1, 3).map((s) => [s.x, s.width, s.name])).toEqual([
      [100, 100, "story 1"],
      [200, 100, "story 2"],
    ]);
  });

  it("keeps to sane counts", () => {
    expect(divideRect({ x: 0, y: 0, width: 10, height: 10 }, 0, -3)).toHaveLength(1);
    expect(divideRect({ x: 0, y: 0, width: 10, height: 10 }, 2.6, 1)).toHaveLength(3);
    expect(divideSlices(design(), null, 50, 50)).toHaveLength(MAX_SLICES);
  });
});

describe("reading order", () => {
  it("numbers slices top to bottom, left to right — wherever they were drawn first", () => {
    const list = [slice("c", 200, 0, 100, 50), slice("d", 0, 50, 100, 50), slice("a", 0, 0, 100, 50), slice("b", 100, 0, 100, 50)];
    expect(readingOrder(list).map((s) => s.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("keeps a row a row when it was drawn a little out of line", () => {
    const list = [slice("b", 100, 2, 100, 40), slice("a", 0, 0, 100, 40), slice("c", 200, 4, 100, 40), slice("below", 0, 60, 300, 40)];
    expect(readingOrder(list).map((s) => s.id)).toEqual(["a", "b", "c", "below"]);
  });

  it("calls a slice by its name, else by its number", () => {
    expect(sliceLabel(slice("a", 0, 0, 1, 1), 0, 3)).toBe("01");
    expect(sliceLabel(slice("a", 0, 0, 1, 1, "hero"), 1, 3)).toBe("hero");
    expect(sliceLabel(slice("a", 0, 0, 1, 1), 4, 120)).toBe("005");
  });

  it("names are safe in a file name", () => {
    expect(cleanSliceName('  slide/1: "intro"?  ')).toBe("slide 1 intro");
    expect(cleanSliceName("a".repeat(100))).toHaveLength(60);
    expect(cleanSliceName(7)).toBe("");
  });
});

describe("slices from guides", () => {
  it("cuts the label along every guide that crosses it", () => {
    const d = design({
      guides: [
        { id: "g1", orientation: "vertical", position: 100 },
        { id: "g2", orientation: "vertical", position: 200 },
        { id: "g3", orientation: "horizontal", position: 60 },
        // Off the label, and on its edge: no cut.
        { id: "g4", orientation: "vertical", position: 400 },
        { id: "g5", orientation: "horizontal", position: 0 },
      ],
    });
    expect(boxes(slicesFromGuides(d)!)).toEqual([
      [0, 0, 100, 60],
      [100, 0, 100, 60],
      [200, 0, 100, 60],
      [0, 60, 100, 40],
      [100, 60, 100, 40],
      [200, 60, 100, 40],
    ]);
  });

  it("is nothing without a guide across the label", () => {
    expect(slicesFromGuides(design())).toBeNull();
    expect(slicesFromGuides(design({ guides: [{ id: "g", orientation: "vertical", position: -5 }] }))).toBeNull();
  });
});

describe("keeping slices on the label", () => {
  it("clamps a rectangle to the label, never thinner than a millimetre", () => {
    expect(clampToLabel({ x: -10, y: 20, width: 50, height: 500 }, { width: 300, height: 100 })).toEqual({ x: 0, y: 20, width: 40, height: 80 });
    expect(clampToLabel({ x: 299.9, y: 0, width: 5, height: 10 }, { width: 300, height: 100 })).toEqual({ x: 299, y: 0, width: 1, height: 10 });
  });

  it("moves slices with a crop, trims them to the new edges, and drops those cropped away", () => {
    const list = [slice("in", 50, 10, 50, 50), slice("edge", 0, 0, 60, 30), slice("gone", 0, 70, 20, 20)];
    expect(boxes(cropSlices(list, { x: 30, y: 5, width: 200, height: 60 }))).toEqual([
      [20, 5, 50, 50],
      [0, 0, 30, 25],
    ]);
  });

  it("reads stored slices defensively", () => {
    const read = normalizeSlices(
      [
        { id: "a", x: 0, y: 0, width: 100, height: 100, name: "cover" },
        { id: "a", x: 100, y: 0, width: 100, height: 100 },
        { id: "far", x: 500, y: 0, width: 10, height: 10 },
        { x: "no", y: 0, width: 10, height: 10 },
        { x: 250, y: 50, width: 100, height: 100, name: "  " },
        "junk",
      ],
      { width: 300, height: 100 }
    );
    expect(read.map((s) => [s.name, s.x, s.y, s.width, s.height])).toEqual([
      ["cover", 0, 0, 100, 100],
      [undefined, 100, 0, 100, 100],
      [undefined, 250, 50, 50, 50],
    ]);
    expect(new Set(read.map((s) => s.id)).size).toBe(3);
    expect(normalizeSlices(null, { width: 1, height: 1 })).toEqual([]);
  });

  it("leaves no empty field behind", () => {
    const d = withSlices(design(), [slice("a", 0, 0, 10, 10)]);
    expect(d.slices).toHaveLength(1);
    expect("slices" in withSlices(d, [])).toBe(false);
  });
});

describe("exporting slices", () => {
  it("cuts the pixels so neighbouring slices meet exactly, however the edges round", () => {
    // 100 mm in thirds at 300 DPI: the cuts fall between pixels; every pixel is in exactly one piece.
    const d = design({ width: 100, height: 40, slices: divideRect({ x: 0, y: 0, width: 100, height: 40 }, 3, 1) });
    const k = 300 / 25.4;
    const pieces = slicePieces(d, k);
    const whole = Math.round(100 * k);
    expect(pieces[0].x).toBe(0);
    expect(pieces[1].x).toBe(pieces[0].x + pieces[0].width);
    expect(pieces[2].x).toBe(pieces[1].x + pieces[1].width);
    expect(pieces[2].x + pieces[2].width).toBe(whole);
    expect(pieces.map((p) => p.label)).toEqual(["01", "02", "03"]);
  });

  it("a carousel of three 1080 px squares at 96 DPI", () => {
    const side = (1080 * 25.4) / 96;
    const d = design({ width: side * 3, height: side, slices: divideRect({ x: 0, y: 0, width: side * 3, height: side }, 3, 1) });
    expect(slicePieces(d, 96 / 25.4).map((p) => [p.x, p.width, p.height])).toEqual([
      [0, 1080, 1080],
      [1080, 1080, 1080],
      [2160, 1080, 1080],
    ]);
  });

  it("names each file after its slice, in one zip — or one PDF", () => {
    const labels = ["01", "hero", "03", "hero"];
    const png = exportNames("Launch / carousel", { format: "png", source: "slices" }, 4, labels);
    expect(png.file).toBe("Launch  carousel-slices-png.zip");
    expect(png.pages).toEqual(["Launch  carousel-01.png", "Launch  carousel-hero.png", "Launch  carousel-03.png", "Launch  carousel-hero (2).png"]);
    expect(exportNames("Launch", { format: "pdf", source: "slices" }, 4, labels)).toEqual({ file: "Launch-slices.pdf", pages: [] });
    expect(exportNames("Launch", { format: "jpeg", source: "slices" }, 1, ["cover"])).toEqual({ file: "Launch-cover.jpg", pages: [] });
  });
});
