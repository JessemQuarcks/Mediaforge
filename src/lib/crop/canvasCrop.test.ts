import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement } from "../../types";
import { boxCorners } from "../transform";
import { selectionSize, withData } from "../selection/mask";
import {
  DEFAULT_CROP_SETTINGS,
  boxFromDrag,
  boxInStage,
  cropDesign,
  cropGray,
  cropMap,
  cropRatioOf,
  cropSelection,
  cropUnmap,
  draftChanges,
  fitRatio,
  inscribedRect,
  limitBox,
  normalizeCropSettings,
  resizeCropBox,
  rotateAbout,
  stageRect,
  startDraft,
  straightenAngle,
  straightenDraft,
} from "./canvasCrop";
import { clipToRect, trimPlan, trimRgba, trimVectorMask, trimmedBox } from "./pixels";

const shape = (over: Partial<LabelElement> = {}): LabelElement =>
  ({
    id: "s",
    type: "shape",
    name: "Box",
    x: 10,
    y: 10,
    width: 20,
    height: 10,
    rotation: 0,
    visible: true,
    fill: "#ff0000",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    ...over,
  }) as LabelElement;

const design = (elements: LabelElement[] = [shape()], over: Partial<LabelDesign> = {}): LabelDesign => ({
  id: "d",
  name: "D",
  width: 100,
  height: 60,
  unit: "mm",
  background: "#ffffff",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
  elements,
  ...over,
});

const close = (a: { x: number; y: number }, b: { x: number; y: number }, digits = 2) => {
  expect(a.x).toBeCloseTo(b.x, digits);
  expect(a.y).toBeCloseTo(b.y, digits);
};

describe("crop options", () => {
  it("reads the ratio the options ask for", () => {
    const label = { width: 100, height: 60 };
    expect(cropRatioOf(DEFAULT_CROP_SETTINGS, label)).toBeNull();
    expect(cropRatioOf({ ...DEFAULT_CROP_SETTINGS, ratio: "original" }, label)).toBeCloseTo(100 / 60);
    expect(cropRatioOf({ ...DEFAULT_CROP_SETTINGS, ratio: "4:5" }, label)).toBeCloseTo(0.8);
    expect(cropRatioOf({ ...DEFAULT_CROP_SETTINGS, ratio: "4:5", swapped: true }, label)).toBeCloseTo(1.25);
    expect(cropRatioOf({ ...DEFAULT_CROP_SETTINGS, ratio: "custom", customWidth: 7, customHeight: 2 }, label)).toBeCloseTo(3.5);
  });

  it("falls back to the defaults for anything stored that isn't an option", () => {
    expect(normalizeCropSettings(null)).toEqual(DEFAULT_CROP_SETTINGS);
    expect(normalizeCropSettings({ ratio: "9:1", customWidth: -4, customHeight: "x", deletePixels: true, swapped: 1 })).toEqual({
      ...DEFAULT_CROP_SETTINGS,
      deletePixels: true,
    });
    expect(normalizeCropSettings({ ratio: "16:9", customWidth: 5 })).toMatchObject({ ratio: "16:9", customWidth: 5 });
  });
});

describe("the crop box", () => {
  const box = { x: 10, y: 10, width: 60, height: 40 };

  it("moves the edges a handle holds, freely", () => {
    expect(resizeCropBox(box, 1, 0, -20, 99, { ratio: null })).toEqual({ x: 10, y: 10, width: 40, height: 40 });
    expect(resizeCropBox(box, -1, -1, 5, 10, { ratio: null })).toEqual({ x: 15, y: 20, width: 55, height: 30 });
    // Never thinner than the smallest label.
    expect(resizeCropBox(box, 1, 0, -500, 0, { ratio: null }).width).toBe(1);
  });

  it("keeps a locked ratio: a corner about its opposite corner, an edge about the box's middle", () => {
    const corner = resizeCropBox(box, 1, 1, -30, 0, { ratio: 1.5 });
    expect(corner.width / corner.height).toBeCloseTo(1.5);
    expect([corner.x, corner.y]).toEqual([10, 10]);
    const nw = resizeCropBox(box, -1, -1, 30, 0, { ratio: 1.5 });
    expect(nw.width / nw.height).toBeCloseTo(1.5);
    expect([nw.x + nw.width, nw.y + nw.height]).toEqual([70, 50]);
    const edge = resizeCropBox(box, 1, 0, -30, 0, { ratio: 1.5 });
    expect(edge).toEqual({ x: 10, y: 20, width: 30, height: 20 });
  });

  it("resizes about its centre with Alt", () => {
    expect(resizeCropBox(box, 1, 0, -10, 0, { ratio: null, fromCenter: true })).toEqual({ x: 20, y: 10, width: 40, height: 40 });
  });

  it("drags out a new box, in any direction, to a ratio", () => {
    expect(boxFromDrag({ x: 50, y: 40 }, { x: 20, y: 30 }, null)).toEqual({ x: 20, y: 30, width: 30, height: 10 });
    const sq = boxFromDrag({ x: 50, y: 40 }, { x: 20, y: 30 }, 1);
    expect(sq).toEqual({ x: 20, y: 10, width: 30, height: 30 });
  });

  it("fits the largest box of a ratio inside another", () => {
    expect(fitRatio({ x: 0, y: 0, width: 100, height: 60 }, 1)).toEqual({ x: 20, y: 0, width: 60, height: 60 });
    expect(fitRatio({ x: 0, y: 0, width: 100, height: 60 }, 4)).toEqual({ x: 0, y: 17.5, width: 100, height: 25 });
    expect(fitRatio(box, null)).toBe(box);
  });

  it("stops at the last valid box on the way to one that isn't", () => {
    const stage = { x: 0, y: 0, width: 100, height: 60 };
    const valid = (r: typeof box) => boxInStage(r, stage, 0, { x: 50, y: 30 });
    const out = limitBox(box, { ...box, width: 120 }, valid);
    expect(out.width).toBeCloseTo(90, 2);
    expect(limitBox(box, { ...box, width: 70 }, valid).width).toBe(70);
  });
});

describe("straighten", () => {
  it("turns the content against the line's slope, to level or upright, whichever is nearer", () => {
    // A line falling to the right by 10°: the content turns 10° anticlockwise.
    const fall = { x: 100, y: 100 * Math.tan((10 * Math.PI) / 180) };
    expect(straightenAngle({ x: 0, y: 0 }, fall)).toBeCloseTo(-10, 2);
    // Drawn the other way round, the same.
    expect(straightenAngle(fall, { x: 0, y: 0 })).toBeCloseTo(-10, 2);
    // Nearly upright: made upright, not laid flat.
    expect(straightenAngle({ x: 0, y: 0 }, { x: 5, y: 100 })).toBeCloseTo(2.862, 2);
    expect(straightenAngle({ x: 3, y: 3 }, { x: 3, y: 3 })).toBe(0);
    expect(Math.abs(straightenAngle({ x: 0, y: 0 }, { x: 10, y: -9.99 }))).toBeLessThanOrEqual(45);
  });

  it("a point on the line ends up level with the line's other end", () => {
    const a = { x: 20, y: 30 };
    const b = { x: 80, y: 42 };
    const angle = straightenAngle(a, b);
    const pivot = { x: 50, y: 30 };
    expect(rotateAbout(a, pivot, angle).y).toBeCloseTo(rotateAbout(b, pivot, angle).y, 2);
  });

  it("re-crops to the largest box that shows no empty corner", () => {
    const base = { x: 0, y: 0, width: 100, height: 60 };
    const fit = inscribedRect(base, 8);
    expect(fit.width / fit.height).toBeCloseTo(100 / 60);
    expect(fit.width).toBeLessThan(100);
    // Inside the turned label — and as large as can be: a hair bigger is not.
    const pivot = { x: 50, y: 30 };
    expect(boxInStage(fit, base, 8, pivot)).toBe(true);
    const bigger = { x: fit.x - 0.1, y: fit.y - 0.06, width: fit.width + 0.2, height: fit.height + 0.12 };
    expect(boxInStage(bigger, base, 8, pivot)).toBe(false);
    // Turning the other way is the same crop.
    expect(inscribedRect(base, -8)).toEqual(fit);
    expect(inscribedRect(base, 0)).toEqual(base);
  });

  it("straightening a draft keeps turning about the crop as it was, and undoes cleanly", () => {
    const stage = { x: 0, y: 0, width: 100, height: 60 };
    const start = startDraft(stage);
    const once = straightenDraft(start, 5, null, stage);
    expect(once.angle).toBe(5);
    expect(once.pivot).toEqual({ x: 50, y: 30 });
    expect(once.base).toEqual(stage);
    const twice = straightenDraft(once, 10, null, stage);
    expect(twice.base).toEqual(stage);
    expect(twice.box.width).toBeLessThan(once.box.width);
    const back = straightenDraft(twice, 0, null, stage);
    expect(back.box).toEqual(stage);
    expect(draftChanges(back, { width: 100, height: 60 })).toBe(false);
    // Clamped to 45° either way.
    expect(straightenDraft(start, 80, null, stage).angle).toBe(45);
  });

  it("holds a locked ratio through a straighten", () => {
    const stage = { x: 0, y: 0, width: 100, height: 60 };
    const d = straightenDraft(startDraft(stage), 6, 1, stage);
    expect(d.box.width).toBeCloseTo(d.box.height);
    expect(boxInStage(d.box, stage, 6, d.pivot)).toBe(true);
  });
});

describe("the stage", () => {
  it("is the label when nothing hangs over its edges", () => {
    expect(stageRect(design())).toEqual({ x: 0, y: 0, width: 100, height: 60 });
  });

  it("grows to take in layers that reach past the edges, but not hidden ones or a hair's overhang", () => {
    const d = design([shape({ x: -15, y: 50, width: 30, height: 20 }), shape({ id: "h", x: 200, visible: false }), shape({ id: "t", x: 80.05, y: 0, width: 20, height: 5 })]);
    expect(stageRect(d)).toEqual({ x: -15, y: 0, width: 115, height: 70 });
  });

  it("follows a rotated layer's corners", () => {
    const d = design([shape({ x: 90, y: 20, width: 20, height: 20, rotation: 45 })]);
    const st = stageRect(d);
    expect(st.x).toBe(0);
    expect(st.width).toBeCloseTo(100 + 14.15, 1);
  });
});

describe("cropping a design", () => {
  it("takes the box's size and moves everything with the picture", () => {
    const d = design([shape()], {
      guides: [
        { id: "v", orientation: "vertical", position: 25 },
        { id: "h", orientation: "horizontal", position: 12 },
      ],
      paths: [{ id: "p", name: "Path 1", path: { subpaths: [{ op: "combine" as const, closed: false, points: [{ x: 30, y: 20, out: { x: 35, y: 20 } }, { x: 40, y: 30 }] }] } }],
    });
    const out = cropDesign(d, startDraft({ x: 20, y: 5, width: 50, height: 40 }));
    expect([out.width, out.height]).toEqual([50, 40]);
    expect(out.elements[0]).toMatchObject({ x: -10, y: 5, width: 20, height: 10, rotation: 0 });
    expect(out.guides?.map((g) => g.position)).toEqual([5, 7]);
    expect(out.paths?.[0].path.subpaths[0].points[0]).toEqual({ x: 10, y: 15, out: { x: 15, y: 15 } });
    // Nothing is deleted: the layer hangs over the new left edge.
    expect(stageRect(out).x).toBe(-10);
  });

  it("leaves an untouched design's layers as they were (same objects)", () => {
    const d = design();
    const out = cropDesign(d, startDraft({ x: 0, y: 0, width: 80, height: 60 }));
    expect(out.elements[0]).toBe(d.elements[0]);
    expect(out.width).toBe(80);
  });

  it("can grow the label again: Reveal All is a crop to the stage", () => {
    const cropped = cropDesign(design(), startDraft({ x: 20, y: 5, width: 50, height: 40 }));
    const stage = stageRect(cropped);
    const back = cropDesign(cropped, startDraft(stage));
    expect(back.elements[0]).toMatchObject({ x: 0, y: 5 });
    expect([back.width, back.height]).toEqual([60, 40]);
  });

  it("straightened, every layer turns about the pivot and keeps its place in the picture", () => {
    const el = shape({ rotation: 20 });
    const d = design([el]);
    const draft = straightenDraft(startDraft({ x: 0, y: 0, width: 100, height: 60 }), -8, null, { x: 0, y: 0, width: 100, height: 60 });
    const out = cropDesign(d, draft);
    const moved = out.elements[0];
    expect(moved.rotation).toBe(12);
    expect([moved.width, moved.height]).toEqual([20, 10]);
    // Each corner lands where the crop's map sends it.
    const map = cropMap(draft);
    const before = boxCorners(el);
    const after = boxCorners(moved);
    before.forEach((p, i) => close(after[i], map(p)));
    // And the map has an inverse.
    close(cropUnmap(draft)(map({ x: 33, y: 21 })), { x: 33, y: 21 }, 6);
  });
});

describe("pixels that move with a crop", () => {
  it("re-lays a selection over the cropped label", () => {
    const from = selectionSize(100, 60);
    const sel = withData(from, new Uint8ClampedArray(from.width * from.height));
    // Select the label's right half.
    for (let y = 0; y < from.height; y += 1) for (let x = Math.round(from.width / 2); x < from.width; x += 1) sel.data[y * from.width + x] = 255;
    const draft = startDraft({ x: 40, y: 0, width: 20, height: 60 });
    const to = selectionSize(20, 60);
    const out = cropSelection(sel, to, cropUnmap(draft));
    expect([out.width, out.height]).toEqual([to.width, to.height]);
    const row = Math.floor(to.height / 2) * to.width;
    // The crop runs 40…60 mm: its left half was unselected, its right half selected.
    expect(out.data[row + Math.floor(to.width * 0.25)]).toBe(0);
    expect(out.data[row + Math.floor(to.width * 0.75)]).toBe(255);
  });

  it("reads nothing from outside the old label", () => {
    const data = new Uint8ClampedArray(4 * 4).fill(255);
    const to = { width: 8, height: 4, pxPerMm: 1 };
    // The new label starts 4 mm left of the old one.
    const out = cropGray(data, { width: 4, height: 4 }, { width: 4, height: 4 }, to, (p) => ({ x: p.x - 4, y: p.y }));
    expect(Array.from(out.slice(0, 8))).toEqual([0, 0, 0, 0, 255, 255, 255, 255]);
  });
});

describe("delete cropped pixels", () => {
  const raster = (over: Partial<LabelElement> = {}): LabelElement =>
    ({ id: "r", type: "raster", name: "Paint", x: 0, y: 0, width: 40, height: 20, rotation: 0, visible: true, src: "x", pxWidth: 40, pxHeight: 20, ...over }) as LabelElement;

  it("clips a polygon to a box", () => {
    const out = clipToRect([{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }], 10, 10);
    const xs = out.map((p) => p.x);
    const ys = out.map((p) => p.y);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([0, 5, 0, 5]);
    expect(clipToRect([{ x: 20, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 5 }], 10, 10)).toEqual([]);
  });

  it("plans what a canvas keeps of a layer", () => {
    const canvas = { width: 30, height: 30 };
    expect(trimPlan(raster({ x: 5, y: 5, width: 10, height: 10 }), canvas).kind).toBe("inside");
    expect(trimPlan(raster({ x: 40, y: 5 }), canvas).kind).toBe("outside");
    expect(trimPlan(raster({ distort: [0, 0, 1, 0.1, 1, 1, 0, 1] }), canvas).kind).toBe("skip");
    const plan = trimPlan(raster({ x: -10, y: 20 }), canvas);
    expect(plan).toMatchObject({ kind: "trim", clip: false, rect: { x: 10, y: 0, width: 30, height: 10 } });
  });

  it("a layer at an angle keeps its own level box, with the corners outside cleared", () => {
    const plan = trimPlan(raster({ x: 15, y: 5, rotation: 30 }), { width: 30, height: 30 });
    expect(plan.kind).toBe("trim");
    if (plan.kind !== "trim") return;
    expect(plan.clip).toBe(true);
    expect(plan.rect.width).toBeLessThan(40);
  });

  it("cuts the pixels down, on whole pixels", () => {
    const img = { width: 40, height: 20, data: new Uint8ClampedArray(40 * 20 * 4).fill(200) };
    const plan = trimPlan(raster({ x: -10, y: 20 }), { width: 30, height: 30 });
    if (plan.kind !== "trim") throw new Error("expected a trim");
    const cut = trimRgba(img, { width: 40, height: 20 }, plan);
    expect(cut?.px).toEqual({ x: 10, y: 0, width: 30, height: 10 });
    expect(cut?.pixels.data.length).toBe(30 * 10 * 4);
    expect(cut?.pixels.data[3]).toBe(200);
  });

  it("clears what a tilted canvas leaves outside", () => {
    const el = raster({ x: 0, y: 0, width: 20, height: 20, pxWidth: 20, pxHeight: 20, rotation: 45 });
    const img = { width: 20, height: 20, data: new Uint8ClampedArray(20 * 20 * 4).fill(255) };
    // A canvas that covers only the layer's middle band.
    const plan = trimPlan(el, { width: 20, height: 12 });
    if (plan.kind !== "trim") throw new Error("expected a trim");
    const cut = trimRgba(img, el, plan)!;
    const alpha = (x: number, y: number) => cut.pixels.data[(y * cut.pixels.width + x) * 4 + 3];
    const cleared = Array.from({ length: cut.pixels.width * cut.pixels.height }, (_, i) => cut.pixels.data[i * 4 + 3]).filter((a) => a === 0).length;
    expect(cleared).toBeGreaterThan(0);
    expect(cleared).toBeLessThan(cut.pixels.width * cut.pixels.height);
    expect(typeof alpha(0, 0)).toBe("number");
  });

  it("the trimmed layer sits where its kept part was", () => {
    const el = raster({ x: -10, y: 20 });
    expect(trimmedBox(el, { x: 10, y: 0, width: 30, height: 10 })).toEqual({ x: 0, y: 20, width: 30, height: 10 });
    // Rotated: the kept part's centre stays put on the label.
    const turned = raster({ x: 0, y: 0, rotation: 90 });
    const box = trimmedBox(turned, { x: 0, y: 0, width: 20, height: 20 });
    // The left half of a 40 × 20 box turned 90° about (20, 10) is its top half on the label.
    expect(box).toEqual({ x: 10, y: -10, width: 20, height: 20 });
  });

  it("re-lays a vector mask over the smaller frame", () => {
    const vm = { enabled: true, path: { subpaths: [{ op: "combine" as const, closed: true, points: [{ x: 0.5, y: 0.5 }, { x: 1, y: 1 }] }] } };
    const out = trimVectorMask(vm, { x: 0, y: 0, width: 40, height: 20 }, { x: 10, y: 0, width: 30, height: 10 });
    expect(out.path.subpaths[0].points).toEqual([{ x: (20 - 10) / 30, y: 1 }, { x: 1, y: 2 }]);
  });
});
