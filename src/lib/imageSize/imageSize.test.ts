import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement } from "../../types";
import { exportSize } from "../export/plan";
import type { ExportJob } from "../export/plan";
import {
  checkDraft,
  draftChanges,
  draftPixels,
  editDraft,
  mmForPixels,
  mmToUnit,
  pixelsFor,
  planOf,
  ppiToUnit,
  resetDraft,
  startDraft,
  unitToMm,
  unitToPpi,
} from "./model";
import type { ImageSizeDraft, ImageSizeEdit } from "./model";
import { automaticChoice, kernelFor, resample } from "./resample";
import { scaleDesign, scaleElement } from "./scale";
import { anchorArrow, canvasBox, canvasSizeProblem, canvasToMm, mmToCanvas } from "./canvasSize";
import { resampledSize } from "./apply";
import { cropDesign, startDraft as startCrop } from "../crop/canvasCrop";
import { contentCorners } from "../transform";

const close = (a: number, b: number, eps = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(eps);

const label = (extra: Partial<LabelDesign> = {}): LabelDesign => ({
  id: "d",
  name: "L",
  width: 100,
  height: 50,
  unit: "mm",
  background: "#ffffff",
  border: { style: "solid", width: 0.5, color: "#000000", radius: 2 },
  elements: [],
  ...extra,
});

const edits = (d: ImageSizeDraft, ...es: ImageSizeEdit[]) => es.reduce(editDraft, d);

describe("units and the pixel rule", () => {
  it("an inch is 25.4 mm, 72 points; a centimetre is 2.54 to the inch", () => {
    close(unitToMm(1, "in"), 25.4);
    close(unitToMm(72, "pt"), 25.4);
    close(unitToMm(2.54, "cm"), 25.4);
    close(mmToUnit(25.4, "in"), 1);
    close(ppiToUnit(254, "ppcm"), 100);
    close(unitToPpi(100, "ppcm"), 254);
  });

  it("counts pixels exactly as Export does, at every resolution", () => {
    const sizes = [1, 12.7, 50, 84.6667, 100, 101.6, 297, 1999.99];
    const dpis = [72, 96, 150, 300, 350, 600, 1200, 2400];
    for (const mm of sizes) {
      for (const dpi of dpis) {
        const job = { design: label({ width: mm, height: mm }), print: { startNumber: 1, count: 1, gap: 0 } } as unknown as ExportJob;
        const size = exportSize(job, { format: "png", source: "composite", dpi, quality: 0.92, transparent: false } as never);
        expect(pixelsFor(mm, dpi)).toBe(size?.width);
      }
    }
  });

  it("a whole number of pixels at a resolution comes back as itself", () => {
    for (const ppi of [72, 96, 300, 333.3, 600, 2400]) {
      for (const px of [1, 7, 591, 1000, 1181, 4000, 16000]) expect(pixelsFor(mmForPixels(px, ppi), ppi)).toBe(px);
    }
  });
});

describe("the Image Size draft", () => {
  it("shows the label's pixels at its resolution, 300 ppi when it has none", () => {
    const d = startDraft(label());
    expect(d.resolution).toBe(300);
    expect(draftPixels(d)).toEqual({ width: 1181, height: 591 });
    expect(draftPixels(startDraft(label({ resolution: 600 })))).toEqual({ width: 2362, height: 1181 });
  });

  describe("resampling", () => {
    it("a new resolution keeps the print size and changes the pixels", () => {
      const d = editDraft(startDraft(label()), { field: "resolution", ppi: 600 });
      expect(d.widthMm).toBe(100);
      expect(d.heightMm).toBe(50);
      expect(draftPixels(d)).toEqual({ width: 2362, height: 1181 });
      expect(planOf(d)).toMatchObject({ sx: 1, sy: 1, fx: 2, fy: 2, resolution: 600 });
    });

    it("a new print size keeps the resolution; linked, the height follows in proportion", () => {
      const d = editDraft(startDraft(label()), { field: "printWidth", mm: unitToMm(5, "in") });
      close(d.widthMm, 127);
      close(d.heightMm, 63.5);
      expect(d.resolution).toBe(300);
      expect(draftPixels(d)).toEqual({ width: 1500, height: 750 });
      const p = planOf(d);
      close(p.sx, 1.27);
      close(p.fx, 1.27);
    });

    it("typing pixels gives that many pixels, and the print size that is at the resolution", () => {
      const d = editDraft(startDraft(label()), { field: "pixelWidth", px: 1200 });
      expect(draftPixels(d).width).toBe(1200);
      close(d.widthMm, 101.6);
      // The height follows, snapped to whole pixels.
      expect(draftPixels(d).height).toBe(600);
      close(d.heightMm, 50.8);
    });

    it("works out each keystroke from the original, so typing never drifts", () => {
      const d0 = startDraft(label({ width: 83, height: 31 }));
      const typed = edits(d0, { field: "pixelWidth", px: 1 }, { field: "pixelWidth", px: 12 }, { field: "pixelWidth", px: 120 }, { field: "pixelWidth", px: 1200 });
      const once = editDraft(d0, { field: "pixelWidth", px: 1200 });
      expect(typed.widthMm).toBe(once.widthMm);
      expect(typed.heightMm).toBe(once.heightMm);
    });

    it("unlinked, width and height change on their own", () => {
      const d = edits(startDraft(label()), { field: "constrain", on: false }, { field: "printHeight", mm: 80 });
      expect(d.widthMm).toBe(100);
      expect(d.heightMm).toBe(80);
      expect(planOf(d)).toMatchObject({ sx: 1, sy: 1.6 });
      // Linking again puts the original proportions back, from the width.
      expect(editDraft(d, { field: "constrain", on: true }).heightMm).toBe(50);
    });

    it("percent is of the original pixels", () => {
      const d = editDraft(startDraft(label()), { field: "percentWidth", percent: 50 });
      expect(draftPixels(d)).toEqual({ width: 591, height: 296 });
    });
  });

  describe("without resampling", () => {
    const off = (d = startDraft(label())) => editDraft(d, { field: "resample", on: false });

    it("a new resolution changes the print size and never the pixels", () => {
      const d = editDraft(off(), { field: "resolution", ppi: 600 });
      close(d.widthMm, 50);
      close(d.heightMm, 25);
      expect(draftPixels(d)).toEqual({ width: 1181, height: 591 });
      expect(planOf(d)).toMatchObject({ fx: 1, fy: 1 });
      close(planOf(d).sx, 0.5);
    });

    it("a new print size changes the resolution: width × resolution is fixed, height follows", () => {
      const d = editDraft(off(), { field: "printWidth", mm: 200 });
      close(d.resolution, 150);
      close(d.heightMm, 100);
      expect(draftPixels(d)).toEqual({ width: 1181, height: 591 });
    });

    it("width and height are always linked, and the pixel fields don't apply", () => {
      const d = editDraft(off(), { field: "constrain", on: false });
      expect(d.constrain).toBe(true);
    });

    it("turning resampling off puts the original pixels back, at the print width chosen", () => {
      const resampled = edits(startDraft(label()), { field: "resolution", ppi: 600 }, { field: "printWidth", mm: 150 });
      const d = editDraft(resampled, { field: "resample", on: false });
      close(d.widthMm, 150);
      close(d.heightMm, 75);
      close(d.resolution, 200);
      expect(draftPixels(d)).toEqual({ width: 1181, height: 591 });
      expect(planOf(d)).toMatchObject({ fx: 1, fy: 1 });
    });
  });

  it("knows when nothing changes, and resets", () => {
    const d = startDraft(label());
    expect(draftChanges(d)).toBe(false);
    const changed = editDraft(d, { field: "resolution", ppi: 301 });
    expect(draftChanges(changed)).toBe(true);
    expect(draftChanges(resetDraft(changed))).toBe(false);
    // A resolution change alone (not resampling) is still a change: the print size moves.
    expect(draftChanges(edits(d, { field: "resample", on: false }, { field: "resolution", ppi: 72 }))).toBe(true);
  });

  it("refuses sizes and resolutions out of range, and warns about pixel layers that would stop short", () => {
    const big = editDraft(startDraft(label()), { field: "printWidth", mm: 5000 });
    expect(checkDraft(big).errors[0]).toMatch(/1–2000|1 and 2000|between/);
    const fine = editDraft(startDraft(label()), { field: "resolution", ppi: 5 });
    expect(checkDraft(fine).errors.length).toBe(1);

    const layer = { name: "Paint", pxWidth: 3000, pxHeight: 1500, width: 100, height: 50 };
    const hi = editDraft(startDraft(label()), { field: "resolution", ppi: 1200 });
    const { warnings } = checkDraft(hi, [layer]);
    expect(warnings.some((w) => w.includes("Paint") && w.includes("4000"))).toBe(true);
  });
});

describe("resampling pixels", () => {
  const solid = (w: number, h: number, rgba: [number, number, number, number]) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
    return { width: w, height: h, data };
  };
  const methods = ["automatic", "preserve-details", "bicubic-smoother", "bicubic-sharper", "bicubic", "bilinear", "nearest"] as const;

  it("the same size is an exact copy", () => {
    const img = solid(5, 3, [10, 20, 30, 40]);
    expect(resample(img, 5, 3, "bicubic").data).toEqual(img.data);
  });

  it("a flat colour stays exactly that colour, edges included, with every method either way", () => {
    for (const m of methods) {
      for (const [w, h] of [[23, 7], [3, 41], [100, 100]]) {
        const out = resample(solid(10, 10, [200, 100, 50, 255]), w, h, m);
        expect(out.width).toBe(w);
        expect(out.height).toBe(h);
        for (let i = 0; i < out.data.length; i += 4) expect(Array.from(out.data.slice(i, i + 4))).toEqual([200, 100, 50, 255]);
      }
    }
  });

  it("nearest neighbour copies pixels: doubling repeats each, hard edges stay hard", () => {
    const img = { width: 2, height: 1, data: new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]) };
    const out = resample(img, 4, 1, "nearest");
    expect(Array.from(out.data.filter((_, i) => i % 4 === 0))).toEqual([0, 0, 255, 255]);
  });

  it("shrinking filters out detail instead of aliasing it", () => {
    // One-pixel black and white stripes: halved, they should average to grey, not pick one colour.
    const W = 64;
    const data = new Uint8ClampedArray(W * W * 4);
    for (let y = 0; y < W; y += 1) for (let x = 0; x < W; x += 1) data.set(x % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * W + x) * 4);
    for (const m of ["bilinear", "bicubic", "bicubic-sharper", "preserve-details", "automatic"] as const) {
      const out = resample({ width: W, height: W, data }, W / 4, W / 4, m);
      const centre = out.data[((W / 8) * (W / 4) + W / 8) * 4];
      expect(Math.abs(centre - 128)).toBeLessThan(20);
    }
  });

  it("a soft edge against transparency keeps its colour: no dark fringe", () => {
    // Opaque red beside fully transparent black.
    const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0]);
    for (const m of methods) {
      const out = resample({ width: 2, height: 1, data }, 8, 1, m);
      for (let i = 0; i < out.data.length; i += 4) if (out.data[i + 3] > 0) expect(Array.from(out.data.slice(i, i + 3))).toEqual([255, 0, 0]);
    }
  });

  it("sharp filters' overshoot is held within range", () => {
    const data = new Uint8ClampedArray(8 * 4);
    for (let x = 0; x < 8; x += 1) data.set(x < 4 ? [0, 0, 0, 255] : [255, 255, 255, 255], x * 4);
    const out = resample({ width: 8, height: 1, data }, 37, 1, "preserve-details");
    expect(out.data.every((v) => v >= 0 && v <= 255)).toBe(true);
  });

  it("Automatic keeps detail when enlarging and stays crisp when reducing", () => {
    expect(kernelFor("automatic", 2)?.support).toBe(3);
    expect(kernelFor("automatic", 0.5)?.support).toBe(2);
    expect(kernelFor("nearest", 2)).toBeNull();
    expect(automaticChoice(2, 2)).toBe("preserve-details");
    expect(automaticChoice(0.5, 0.5)).toBe("bicubic-sharper");
  });

  it("pixel layers stop at the per-side limit, both sides together", () => {
    expect(resampledSize(3000, 1500, 2, 2)).toEqual({ width: 4000, height: 2000, capped: true });
    expect(resampledSize(100, 50, 2, 2)).toEqual({ width: 200, height: 100, capped: false });
    expect(resampledSize(1, 1, 0.1, 0.1)).toEqual({ width: 1, height: 1, capped: false });
    // A layer on the document's grid takes the new grid's count outright: 591 px × 2 would be 1182, but 50 mm at 600 ppi is 1181.
    expect(resampledSize(1181, 591, 2, 2, { width: pixelsFor(100, 600), height: pixelsFor(50, 600) })).toEqual({ width: 2362, height: 1181, capped: false });
  });
});

describe("scaling the design", () => {
  const text: LabelElement = {
    id: "t",
    type: "text",
    name: "Text",
    x: 10,
    y: 5,
    width: 40,
    height: 10,
    rotation: 0,
    visible: true,
    text: "Hi",
    typography: { fontFamily: "Arial", fontSize: 12, fontWeight: 400, italic: false, underline: false, color: "#000", align: "left", verticalAlign: "top", letterSpacing: 0.5, lineHeight: 1.2, textTransform: "none", spaceAfter: 3 },
    layerStyle: { dropShadow: { enabled: true, color: "#000", opacity: 50, blendMode: "multiply", angle: 120, distance: 1, spread: 0, size: 2, useGlobalLight: true, contour: "linear", antiAliased: false, noise: 0, layerKnocksOut: true } },
  } as LabelElement;

  it("doubles everything physical, proportionally", () => {
    const out = scaleDesign(label({ elements: [text], guides: [{ id: "g", orientation: "vertical", position: 30 }] }), { sx: 2, sy: 2, scaleStyles: true });
    expect(out.width).toBe(200);
    expect(out.height).toBe(100);
    expect(out.border).toMatchObject({ width: 1, radius: 4 });
    const t = out.elements[0] as Extract<LabelElement, { type: "text" }>;
    expect(t).toMatchObject({ x: 20, y: 10, width: 80, height: 20 });
    expect(t.typography).toMatchObject({ fontSize: 24, letterSpacing: 1, lineHeight: 1.2, spaceAfter: 6 });
    expect(t.layerStyle?.dropShadow).toMatchObject({ distance: 2, size: 4 });
    expect(out.guides?.[0].position).toBe(60);
  });

  it("leaves layer styles alone without Scale Styles", () => {
    const t = scaleElement(text, { sx: 2, sy: 2, scaleStyles: false });
    expect(t.layerStyle?.dropShadow).toMatchObject({ distance: 1, size: 2 });
  });

  it("a rotated, flipped layer lands exactly where the scaled picture puts it", () => {
    const el = { ...text, rotation: 30, flipX: true } as LabelElement;
    const out = scaleElement(el, { sx: 1.5, sy: 1.5, scaleStyles: true });
    const want = contentCorners(el).map((p) => ({ x: p.x * 1.5, y: p.y * 1.5 }));
    contentCorners(out).forEach((p, i) => {
      close(p.x, want[i].x, 1e-3);
      close(p.y, want[i].y, 1e-3);
    });
    expect(out.rotation).toBeCloseTo(30, 6);
    expect(out.flipX).toBe(true);
  });

  it("stretching width and height differently stretches boxes; type takes the mean", () => {
    const out = scaleElement(text, { sx: 2, sy: 0.5, scaleStyles: true }) as Extract<LabelElement, { type: "text" }>;
    expect(out).toMatchObject({ x: 20, y: 2.5, width: 80, height: 5 });
    expect(out.typography.fontSize).toBe(12);
  });

  it("moves annotations and animation frames with the artwork", () => {
    const d = label({
      elements: [text],
      annotations: { measures: [{ id: "m", a: { x: 0, y: 0 }, b: { x: 10, y: 20 } }], counts: [{ id: "c", x: 5, y: 5 }], notes: [] },
      animation: { current: "f", loop: 0, frames: [{ id: "f", delay: 100, layers: { t: { x: 30, y: 15, visible: true } } }] },
    });
    const out = scaleDesign(d, { sx: 2, sy: 2, scaleStyles: true });
    expect(out.annotations?.measures[0].b).toEqual({ x: 20, y: 40 });
    expect(out.annotations?.counts[0]).toMatchObject({ x: 10, y: 10 });
    expect(out.animation?.frames[0].layers.t).toMatchObject({ x: 60, y: 30 });
  });
});

describe("canvas size", () => {
  it("anchors: the label grows away from the anchor", () => {
    const cur = { width: 100, height: 50 };
    expect(canvasBox(cur, { width: 120, height: 70 }, { x: 0, y: 0 })).toEqual({ x: 0, y: 0, width: 120, height: 70 });
    expect(canvasBox(cur, { width: 120, height: 70 }, { x: 0.5, y: 0.5 })).toEqual({ x: -10, y: -10, width: 120, height: 70 });
    expect(canvasBox(cur, { width: 80, height: 50 }, { x: 1, y: 1 })).toEqual({ x: 20, y: 0, width: 80, height: 50 });
  });

  it("reads sizes in any unit, pixels at the document's resolution, and relative to the current size", () => {
    close(canvasToMm(1200, "px", 100, 300, false), 101.6);
    close(canvasToMm(10, "mm", 100, 300, true), 110);
    close(canvasToMm(150, "percent", 100, 300, false), 150);
    close(canvasToMm(1, "in", 100, 300, false), 25.4);
    expect(mmToCanvas(101.6, "px", 100, 300, false)).toBe(1200);
    expect(mmToCanvas(110, "mm", 100, 300, true)).toBeCloseTo(10, 9);
    expect(canvasSizeProblem({ width: 0.5, height: 10 })).not.toBeNull();
    expect(canvasSizeProblem({ width: 100, height: 10 })).toBeNull();
  });

  it("the anchor grid's arrows point outwards when growing, inwards when shrinking", () => {
    const anchor = { x: 0.5, y: 0.5 } as const;
    expect(anchorArrow({ x: 1, y: 0.5 }, anchor, { x: true, y: true })).toEqual([1, 0]);
    expect(anchorArrow({ x: 1, y: 0.5 }, anchor, { x: false, y: true })).toEqual([-1, 0]);
    expect(anchorArrow(anchor, anchor, { x: true, y: true })).toBeNull();
    expect(anchorArrow({ x: 1, y: 1 }, { x: 0, y: 0 }, { x: true, y: true })).toBeNull();
  });

  it("applied as a crop, layers keep their place on the artwork, annotations and frames too", () => {
    const el = { id: "s", type: "shape", name: "S", x: 10, y: 10, width: 5, height: 5, rotation: 0, visible: true, fill: "#000", border: { style: "none", width: 0, color: "#000", radius: 0 } } as LabelElement;
    const d = label({
      elements: [el],
      annotations: { measures: [], counts: [{ id: "c", x: 10, y: 10 }], notes: [] },
      animation: { current: "f", loop: 0, frames: [{ id: "f", delay: 100, layers: { s: { x: 20, y: 20, visible: true } } }] },
    });
    const out = cropDesign(d, startCrop(canvasBox(d, { width: 120, height: 70 }, { x: 0.5, y: 0.5 })));
    expect(out).toMatchObject({ width: 120, height: 70 });
    expect(out.elements[0]).toMatchObject({ x: 20, y: 20 });
    expect(out.annotations?.counts[0]).toMatchObject({ x: 20, y: 20 });
    expect(out.animation?.frames[0].layers.s).toMatchObject({ x: 30, y: 30 });
  });
});
