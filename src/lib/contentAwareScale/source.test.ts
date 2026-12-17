import { describe, expect, it } from "vitest";
import type { ImageElement, LabelElement, RasterElement } from "../../types";
import { COMMIT_MAX_PX, PREVIEW_PX, commitPxPerMm, maskPlane, previewPxPerMm, protectionPlane } from "./source";
import { DEFAULT_CONTENT_AWARE_SCALE, contentAwareProblem, normalizeContentAwareScale, withPreviewPixels } from "./settings";

const raster = (more: Partial<RasterElement> = {}): RasterElement => ({
  id: "r",
  name: "Pixels",
  type: "raster",
  x: 10,
  y: 10,
  width: 40,
  height: 20,
  rotation: 0,
  visible: true,
  src: "data:image/png;base64,AAAA",
  pxWidth: 400,
  pxHeight: 200,
  ...more,
});

/** A plane over a 100 × 50 mm label at 1 px/mm, white where `white(x, y)`. */
const plane = (white: (x: number, y: number) => boolean) => {
  const data = new Uint8ClampedArray(100 * 50);
  for (let y = 0; y < 50; y += 1) for (let x = 0; x < 100; x += 1) if (white(x, y)) data[y * 100 + x] = 255;
  return { width: 100, height: 50, pxPerMmX: 1, pxPerMmY: 1, data };
};

describe("resolutions", () => {
  it("previews at most a few hundred px along the longer side, never more than the layer has", () => {
    expect(previewPxPerMm(raster())).toBe(PREVIEW_PX / 40);
    expect(previewPxPerMm(raster({ pxWidth: 40, pxHeight: 20 }))).toBe(1);
  });

  it("carves a pixel layer at its own pixels, within the limit before and after", () => {
    expect(commitPxPerMm(raster(), { resolution: 300 }, 30, 20)).toBe(10);
    // Grown to 400 mm, 10 px/mm would be 4000 px: held to the limit.
    expect(commitPxPerMm(raster(), { resolution: 300 }, 400, 20)).toBe(COMMIT_MAX_PX / 400);
  });

  it("carves a placed picture at what the document's resolution calls for", () => {
    const pic = { ...raster(), type: "image", src: "https://example.com/x.png", fit: "fill" } as unknown as LabelElement;
    expect(commitPxPerMm(pic, { resolution: 254 }, 40, 20)).toBeCloseTo(10);
  });
});

describe("protection over the layer", () => {
  it("is read where each pixel lands on the label", () => {
    // White over the label's x < 30: the layer (x 10…50) is protected over its left half.
    const p = protectionPlane(plane((x) => x < 30), raster(), 8, 4)!;
    expect(Array.from(p.slice(0, 8))).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
  });

  it("follows the layer's rotation", () => {
    // Turned 180° about its centre, the layer's left half lies over the label's right.
    const p = protectionPlane(plane((x) => x < 30), raster({ rotation: 180 }), 8, 4)!;
    expect(Array.from(p.slice(0, 8))).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
  });

  it("follows a pixel layer's flip", () => {
    const p = protectionPlane(plane((x) => x < 30), raster({ flipX: true }), 8, 4)!;
    expect(Array.from(p.slice(0, 8))).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
  });

  it("is nothing at all when none of the layer is covered", () => {
    expect(protectionPlane(plane((x) => x > 80), raster(), 8, 4)).toBeNull();
  });
});

describe("a layer mask on the carving grid", () => {
  // Over the whole uncropped picture, left to right; lopsided, so a flip shows.
  const mask = { width: 4, height: 1, data: new Uint8ClampedArray([0, 64, 255, 128]) };
  const picture = (more: Partial<ImageElement>) => ({ ...raster(), type: "image", fit: "fill", ...more }) as unknown as ImageElement;

  it("is resampled onto the pixels", () => {
    expect(Array.from(maskPlane(raster(), mask, 4, 1))).toEqual([0, 64, 255, 128]);
  });

  it("on a cropped picture, is cut to the visible part", () => {
    // Only the right half shows: mask columns 2 and 3.
    expect(Array.from(maskPlane(picture({ crop: { left: 0.5, top: 0, right: 0, bottom: 0 } }), mask, 2, 1))).toEqual([255, 128]);
  });

  it("on a flipped picture, is flipped as the pixels already are", () => {
    // Mirrored, the visible right half shows the picture's (and the mask's) left half, reversed.
    expect(Array.from(maskPlane(picture({ flipX: true, crop: { left: 0.5, top: 0, right: 0, bottom: 0 } }), mask, 2, 1))).toEqual([64, 0]);
  });
});

describe("settings", () => {
  it("knows what it can work on", () => {
    expect(contentAwareProblem(raster())).toBeNull();
    expect(contentAwareProblem(raster({ src: "" }))).toMatch(/no pixels/);
    expect(contentAwareProblem(raster({ distort: [0, 0, 1, 0.1, 1, 1, 0, 1] }))).toMatch(/distorted or warped/);
    expect(contentAwareProblem({ ...raster(), type: "shape" } as unknown as LabelElement)).toMatch(/rasterize/);
    expect(contentAwareProblem({ ...raster(), type: "smart" } as unknown as LabelElement)).toMatch(/smart object/);
  });

  it("remembers Amount and skin tones sensibly", () => {
    expect(normalizeContentAwareScale(undefined)).toEqual(DEFAULT_CONTENT_AWARE_SCALE);
    expect(normalizeContentAwareScale({ amount: 140, skin: true })).toEqual({ amount: 100, skin: true });
    expect(normalizeContentAwareScale({ amount: "x", skin: 3 })).toEqual(DEFAULT_CONTENT_AWARE_SCALE);
  });

  it("shows a picture mid-scale as a pixel layer of the preview, its crop and flips in the pixels", () => {
    const pic = { ...raster(), type: "image", fit: "cover", flipX: true, crop: { left: 0.1, top: 0, right: 0, bottom: 0 }, opacity: 50 } as unknown as LabelElement;
    const shown = withPreviewPixels(pic, { src: "blob:x", pxWidth: 9, pxHeight: 4 }) as RasterElement;
    expect(shown).toMatchObject({ type: "raster", src: "blob:x", pxWidth: 9, pxHeight: 4, opacity: 50, x: 10, width: 40 });
    expect(shown.flipX).toBeUndefined();
    expect("crop" in shown).toBe(false);
    expect((withPreviewPixels(raster({ flipX: true }), { src: "blob:y", pxWidth: 1, pxHeight: 1 }) as RasterElement).flipX).toBe(true);
  });
});
