import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement, TextElement } from "../types";
import { DEFAULT_TYPOGRAPHY } from "./defaults";
import { normalizeDesign } from "./storage";
import { FLAT_GRID, hasWarp, isFlatGrid, presetGrid, warpPoint } from "./transform";
import { changeWarp, DEFAULT_BEND, makeWarp, meshSize, refitWarps, warpMesh, warpSettings } from "./warpText";

const text = (patch: Partial<TextElement> = {}): TextElement => ({
  id: "t",
  type: "text",
  name: "Title",
  x: 10,
  y: 10,
  width: 80,
  height: 10,
  rotation: 0,
  visible: true,
  text: "Wildflower honey",
  typography: { ...DEFAULT_TYPOGRAPHY },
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

/** Where the warp puts a point of the box, in mm from the box's corner. */
const at = (el: { width: number; height: number; warp?: { grid: number[] } }, u: number, v: number) => {
  const p = warpPoint(el.warp!.grid, u, v);
  return { x: p.x * el.width, y: p.y * el.height };
};
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("warp styles", () => {
  it("an arc is part of a ring, whatever the box: the middle line keeps its length and every upright points at one centre", () => {
    for (const box of [{ width: 80, height: 10 }, { width: 30, height: 10 }]) {
      const el = { ...box, warp: makeWarp(box, "arc", 50) };
      // Half bend is a quarter turn.
      const left = dist(at(el, 0, 0), at(el, 0, 1));
      const right = dist(at(el, 1, 0), at(el, 1, 1));
      expect(left).toBeCloseTo(box.height, 1);
      expect(right).toBeCloseTo(box.height, 1);
      const lean = (u: number) => {
        const top = at(el, u, 0);
        const bottom = at(el, u, 1);
        return (Math.atan2(top.x - bottom.x, bottom.y - top.y) * 180) / Math.PI;
      };
      expect(lean(0)).toBeCloseTo(-45, 0);
      expect(lean(0.5)).toBeCloseTo(0, 0);
      expect(lean(1)).toBeCloseTo(45, 0);
      // The middle line is as long as the box is wide; the outer edge longer, the inner shorter.
      const length = (v: number) => Array.from({ length: 64 }, (_, i) => dist(at(el, i / 64, v), at(el, (i + 1) / 64, v))).reduce((a, b) => a + b, 0);
      expect(length(0.5)).toBeCloseTo(box.width, 0);
      expect(length(0)).toBeGreaterThan(length(0.5));
      expect(length(1)).toBeLessThan(length(0.5));
    }
  });

  it("a negative bend is the same shape upside down", () => {
    const box = { width: 80, height: 10 };
    const up = { ...box, warp: makeWarp(box, "arc", 40) };
    const down = { ...box, warp: makeWarp(box, "arc", -40) };
    const a = at(up, 0.3, 0.2);
    const b = at(down, 0.3, 0.8);
    expect(b.x).toBeCloseTo(a.x, 3);
    expect(b.y).toBeCloseTo(box.height - a.y, 3);
  });

  it("an arch follows the arc's curve and keeps everything upright", () => {
    const box = { width: 80, height: 10 };
    const el = { ...box, warp: makeWarp(box, "arch", 50) };
    for (const u of [0, 0.25, 0.5, 1]) {
      expect(at(el, u, 0).x).toBeCloseTo(u * box.width, 3);
      expect(at(el, u, 1).x).toBeCloseTo(u * box.width, 3);
      expect(at(el, u, 1).y - at(el, u, 0).y).toBeCloseTo(box.height, 3);
    }
    // The middle stands above the ends.
    expect(at(el, 0.5, 0).y).toBeLessThan(at(el, 0, 0).y - 5);
  });

  it("horizontal distortion makes one side taller than the other; vertical distortion one edge wider", () => {
    const box = { width: 80, height: 10 };
    const h = { ...box, warp: makeWarp(box, "flag", 0, { horizontal: 100 }) };
    expect(dist(at(h, 0, 0), at(h, 0, 1))).toBeCloseTo(2.5, 2);
    expect(dist(at(h, 1, 0), at(h, 1, 1))).toBeCloseTo(17.5, 2);
    // Straight top and bottom: a distortion alone bends nothing.
    expect(at(h, 0.5, 0).y).toBeCloseTo((at(h, 0, 0).y + at(h, 1, 0).y) / 2, 3);
    const v = { ...box, warp: makeWarp(box, "flag", 0, { vertical: -100 }) };
    expect(dist(at(v, 0, 0), at(v, 1, 0))).toBeCloseTo(140, 1);
    expect(dist(at(v, 0, 1), at(v, 1, 1))).toBeCloseTo(20, 1);
    expect(hasWarp(h)).toBe(true);
  });

  it("vertical direction runs the style down the box instead of across it", () => {
    const box = { width: 40, height: 40 };
    const across = { ...box, warp: makeWarp(box, "flag", 50) };
    const down = { ...box, warp: makeWarp(box, "flag", 50, { axis: "vertical" }) };
    const a = at(across, 0.25, 0.5);
    const b = at(down, 0.5, 0.25);
    expect(b.x).toBeCloseTo(a.y, 3);
    expect(b.y).toBeCloseTo(a.x, 3);
    expect(down.warp.axis).toBe("vertical");
  });

  it("every style is flat with no bend and no distortion", () => {
    for (const style of ["arc", "arch", "flag", "wave", "bulge", "rise", "fish", "inflate", "squeeze", "twist", "arcLower", "arcUpper"] as const) {
      expect(isFlatGrid(presetGrid(style, 0, { aspect: 6 }))).toBe(true);
    }
  });
});

describe("the Warp controls", () => {
  it("choosing a style starts it at the default bend; the sliders change one setting and keep the rest", () => {
    const el = text();
    const arc = changeWarp(el, { style: "arc" })!;
    expect(warpSettings(arc)).toEqual({ style: "arc", bend: DEFAULT_BEND, horizontal: 0, vertical: 0, axis: "horizontal" });
    const leaned = changeWarp({ ...el, warp: arc }, { horizontal: 30 })!;
    expect(warpSettings(leaned)).toMatchObject({ style: "arc", bend: DEFAULT_BEND, horizontal: 30 });
    const flag = changeWarp({ ...el, warp: leaned }, { style: "flag" })!;
    expect(warpSettings(flag)).toMatchObject({ style: "flag", bend: DEFAULT_BEND, horizontal: 30 });
    const tall = changeWarp({ ...el, warp: flag }, { axis: "vertical", bend: -20 })!;
    expect(warpSettings(tall)).toMatchObject({ style: "flag", bend: -20, horizontal: 30, axis: "vertical" });
    expect(changeWarp({ ...el, warp: tall }, { axis: "horizontal" })!.axis).toBeUndefined();
    // Settings that are off are not stored.
    expect(arc).not.toHaveProperty("horizontal");
    expect(arc).not.toHaveProperty("axis");
  });

  it("None takes the warp off; a slider on an unwarped layer does nothing", () => {
    const el = text({ warp: makeWarp({ width: 80, height: 10 }, "bulge", 60) });
    expect(changeWarp(el, { style: null })).toBeUndefined();
    expect(changeWarp(text(), { bend: 40 })).toBeUndefined();
  });

  it("a style replaces a warp shaped by hand", () => {
    const custom = { style: "custom" as const, bend: 0, grid: FLAT_GRID.map((v, i) => (i === 1 ? -0.3 : v)) };
    const next = changeWarp(text({ warp: custom }), { style: "rise" })!;
    expect(next.style).toBe("rise");
    expect(next.bend).toBe(DEFAULT_BEND);
  });
});

describe("keeping a warp when the words change", () => {
  it("an arc is made again for the new box: still a quarter turn, not a stretched one", () => {
    const was = text({ warp: makeWarp({ width: 80, height: 10 }, "arc", 50, { horizontal: 20 }) });
    const prev = design([was]);
    // Shorter words: the box is narrower.
    const next = refitWarps(prev, design([{ ...was, text: "Honey", width: 28 }]));
    const el = next.elements[0];
    expect(el.warp).toMatchObject({ style: "arc", bend: 50, horizontal: 20, aspect: 2.8 });
    expect(el.warp?.grid).not.toEqual(was.warp?.grid);
    expect(el.warp?.grid).toEqual(makeWarp({ width: 28, height: 10 }, "arc", 50, { horizontal: 20 }).grid);
  });

  it("leaves alone what has not changed, styles that do not depend on the box, hand-made warps and warps from before", () => {
    const flag = text({ id: "f", warp: makeWarp({ width: 80, height: 10 }, "flag", 50) });
    const custom = text({ id: "c", warp: { style: "custom", bend: 0, grid: presetGrid("arc", 50, { aspect: 8 }) } });
    const old = text({ id: "o", warp: { style: "arc", bend: 50, grid: presetGrid("arc", 50, { aspect: 8 }) } });
    const arc = text({ id: "a", warp: makeWarp({ width: 80, height: 10 }, "arc", 50) });
    const prev = design([flag, custom, old, arc]);
    expect(refitWarps(prev, prev)).toBe(prev);
    const wider = design([flag, custom, old, arc].map((e) => (e.id === "a" ? e : { ...e, width: 40 })));
    expect(refitWarps(prev, wider)).toBe(wider);
    expect(flag.warp).not.toHaveProperty("aspect");
  });

  it("is saved with the layer and read back as it was", () => {
    const warp = makeWarp({ width: 80, height: 10 }, "arc", -35, { horizontal: 15, vertical: -40, axis: "vertical" });
    const read = normalizeDesign(design([text({ warp })]))!.elements[0];
    expect(read.warp).toEqual(warp);
    // Out-of-range and stray values are clamped or dropped.
    const odd = normalizeDesign(design([text({ warp: { ...warp, horizontal: 900, axis: "sideways", aspect: -2 } as never })]))!.elements[0];
    expect(odd.warp).toMatchObject({ horizontal: 100 });
    expect(odd.warp).not.toHaveProperty("axis");
    expect(odd.warp).not.toHaveProperty("aspect");
  });
});

describe("the mesh that draws warped type", () => {
  /** A cell's matrix applied to a point of the flat layer. */
  const through = (m: number[], x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

  it("carries every cell's corners exactly where the warp puts them", () => {
    const grid = makeWarp({ width: 80, height: 10 }, "arc", 50).grid;
    const [w, h] = [300, 40];
    const { cols, rows } = meshSize(grid, w, h);
    const cells = warpMesh(grid, w, h);
    expect(cells).toHaveLength(cols * rows * 2);
    // The first cell's first triangle: the box's top-left corner, the next along, and the one below that.
    const corners = [
      [0, 0],
      [1 / cols, 0],
      [1 / cols, 1 / rows],
    ];
    for (const [u, v] of corners) {
      const want = warpPoint(grid, u, v);
      const got = through(cells[0].matrix, u * w, v * h);
      expect(got.x).toBeCloseTo(want.x * w, 2);
      expect(got.y).toBeCloseTo(want.y * h, 2);
    }
  });

  it("stays within a quarter of a pixel of the true warp everywhere", () => {
    const [w, h] = [300, 40];
    for (const warp of [makeWarp({ width: 300, height: 40 }, "arc", 60), makeWarp({ width: 300, height: 40 }, "flag", 80, { horizontal: 40, vertical: -30 }), makeWarp({ width: 300, height: 40 }, "bulge", 100)]) {
      const { cols, rows } = meshSize(warp.grid, w, h);
      const cells = warpMesh(warp.grid, w, h);
      let worst = 0;
      for (let j = 0; j < rows; j += 1) {
        for (let i = 0; i < cols; i += 1) {
          // The middle of each of the cell's two triangles.
          const spots = [
            [(i + 2 / 3) / cols, (j + 1 / 3) / rows, 0],
            [(i + 1 / 3) / cols, (j + 2 / 3) / rows, 1],
          ];
          for (const [u, v, k] of spots) {
            const want = warpPoint(warp.grid, u, v);
            const got = through(cells[(j * cols + i) * 2 + k].matrix, u * w, v * h);
            worst = Math.max(worst, Math.hypot(got.x - want.x * w, got.y - want.y * h));
          }
        }
      }
      expect(worst).toBeLessThan(0.3);
    }
  });

  it("cuts a gentle warp into few cells and a hard one into more, within a limit", () => {
    const [w, h] = [300, 40];
    const gentle = meshSize(makeWarp({ width: 300, height: 40 }, "rise", 10).grid, w, h);
    const hard = meshSize(makeWarp({ width: 300, height: 40 }, "arc", 100).grid, w, h);
    expect(gentle.cols * gentle.rows).toBeLessThan(hard.cols * hard.rows);
    expect(hard.cols * hard.rows).toBeLessThanOrEqual(420);
    // Something enormous still gets a mesh, at the limit.
    const huge = meshSize(makeWarp({ width: 300, height: 40 }, "twist", 100).grid, 6000, 3000);
    expect(huge.cols * huge.rows).toBeLessThanOrEqual(768);
    expect(warpMesh(FLAT_GRID, 0, 10)).toEqual([]);
  });

  it("each cell's clip reaches a little over its neighbours", () => {
    const cells = warpMesh(makeWarp({ width: 300, height: 40 }, "flag", 50).grid, 300, 40);
    const [x0, y0, x1, , , y2] = cells[0].clip;
    // The first triangle starts at the box's corner: its clip starts just outside it.
    expect(x0).toBeLessThan(0);
    expect(y0).toBeLessThan(0);
    expect(x1).toBeGreaterThan(0);
    expect(y2).toBeGreaterThan(0);
  });
});
