import { describe, expect, it } from "vitest";
import type { SnapBox, SnapScene } from "./smartGuides";
import { boundsOfPoints, smartHints, snapMove } from "./smartGuides";
import { DEFAULT_GUIDE_PREFS, normalizeGuidePrefs } from "./guides";

const box = (x: number, y: number, width = 10, height = 10): SnapBox => ({ x, y, width, height });

const scene = (boxes: SnapBox[], extra: Partial<SnapScene> = {}): SnapScene => ({
  canvas: { width: 200, height: 100 },
  boxes,
  guides: null,
  smart: true,
  ...extra,
});

describe("snapMove", () => {
  it("lines edges and centres up with another layer", () => {
    const s = scene([box(50, 60)]);
    // Left edge 51 → 50.
    expect(snapMove(box(51, 5), s, 2).dx).toBeCloseTo(-1);
    // Centre 54.5 → 55 (the other layer's centre).
    expect(snapMove(box(49.5, 5), s, 2).dx).toBeCloseTo(0.5);
    // Top 58.8 → 60 is too far at tolerance 1.
    expect(snapMove(box(5, 58.8), s, 1).dy).toBeNull();
  });

  it("centres on the label", () => {
    const s = scene([]);
    // A 10 mm box whose centre is at 99 snaps to the label's centre at 100.
    expect(snapMove(box(94, 44), s, 2)).toEqual({ dx: 1, dy: 1 });
  });

  it("snaps to manual guides even with smart guides off, and to nothing else", () => {
    const s = scene([box(30, 30)], { smart: false, guides: { xs: [70], ys: [] } });
    expect(snapMove(box(69, 5), s, 2).dx).toBeCloseTo(1);
    expect(snapMove(box(31, 5), s, 2).dx).toBeNull();
  });

  it("drops into the middle of two neighbours", () => {
    // Gap from 20 to 60; a 10 mm box sits centred at 35.
    const s = scene([box(10, 0), box(60, 0)]);
    expect(snapMove(box(36.2, 0), s, 2).dx).toBeCloseTo(-1.2);
  });

  it("carries on an existing gap in the row", () => {
    // A at 0–10, B at 25–35: a 15 mm gap. C dragged to the right of B lands 15 mm on, at 50.
    const s = scene([box(0, 40), box(25, 40)]);
    expect(snapMove(box(51.2, 40), s, 2).dx).toBeCloseTo(-1.2);
    // And before A, on the left: −25... off the label, but still a gap of 15.
    expect(snapMove(box(-24, 40), s, 2).dx).toBeCloseTo(-1);
  });

  it("ignores layers in another row for spacing", () => {
    const s = scene([box(0, 0), box(25, 0)]);
    // Same x as the case above, but far below the row: nothing at 50 to space against.
    expect(snapMove(box(51.2, 80), s, 1).dx).toBeNull();
  });

  it("leaves locked axes alone", () => {
    const s = scene([box(50, 50)]);
    expect(snapMove(box(51, 51), s, 2, { x: false, y: true })).toEqual({ dx: null, dy: -1 });
  });
});

describe("smartHints", () => {
  it("draws a line through each shared edge, spanning both layers", () => {
    const s = scene([box(50, 60)]);
    const { lines } = smartHints(box(50, 5), s, 0.01);
    // Left edges at 50, centres at 55, right edges at 60 — all vertical, from y 5 to 70.
    expect(lines.filter((l) => l.axis === "x").map((l) => [l.at, l.from, l.to])).toEqual([
      [50, 5, 70],
      [55, 5, 70],
      [60, 5, 70],
    ]);
  });

  it("marks the label's centre across the whole label", () => {
    const { lines } = smartHints(box(95, 3), scene([]), 0.01);
    expect(lines).toEqual([{ axis: "x", at: 100, from: 0, to: 100 }]);
  });

  it("shows each gap in a run of equal spacing", () => {
    const s = scene([box(0, 40), box(25, 40)]);
    const { gaps } = smartHints(box(50, 40), s, 0.01);
    expect(gaps.map((g) => [g.axis, g.from, g.to, g.size])).toEqual([
      ["x", 35, 50, 15],
      ["x", 10, 25, 15],
    ]);
    expect(gaps[0].at).toBe(45);
  });

  it("shows both gaps when centred between neighbours", () => {
    const { gaps } = smartHints(box(35, 0), scene([box(10, 0), box(60, 0)]), 0.01);
    expect(gaps.map((g) => [g.from, g.to])).toEqual([
      [20, 35],
      [45, 60],
    ]);
  });

  it("shows nothing for unequal gaps, or with smart guides off", () => {
    const s = scene([box(0, 40), box(25, 40)]);
    expect(smartHints(box(53, 40), s, 0.01).gaps).toEqual([]);
    expect(smartHints(box(50, 40), { ...s, smart: false }, 0.01)).toEqual({ lines: [], gaps: [] });
  });
});

describe("boundsOfPoints", () => {
  it("wraps a turned outline", () => {
    expect(boundsOfPoints([{ x: 5, y: 0 }, { x: 10, y: 5 }, { x: 5, y: 10 }, { x: 0, y: 5 }])).toEqual(box(0, 0));
    expect(boundsOfPoints([])).toBeNull();
  });
});

describe("smart guides preference", () => {
  it("is on by default and survives storage", () => {
    expect(DEFAULT_GUIDE_PREFS.smart).toBe(true);
    expect(normalizeGuidePrefs({ smart: false }).smart).toBe(false);
    expect(normalizeGuidePrefs({}).smart).toBe(true);
  });
});
