import { describe, expect, it } from "vitest";
import type { ColorRangeSettings, ColorSample } from "./colorRange";
import {
  colorRangeMask,
  DEFAULT_COLOR_RANGE,
  describeColorRange,
  maskCoverage,
  normalizeColorRange,
  prepareColorRange,
  rgbToHsv,
  rgbToLab,
  sampleColor,
} from "./colorRange";
import type { Rgba } from "./wand";

/** A picture from a list of colours, one per pixel, `width` wide. */
const picture = (width: number, colors: [number, number, number, number?][]): Rgba => {
  const data = new Uint8ClampedArray(colors.length * 4);
  colors.forEach(([r, g, b, a = 255], i) => data.set([r, g, b, a], i * 4));
  return { width, height: colors.length / width, data };
};
const sample = (rgb: [number, number, number], subtract = false, at = { u: 0.5, v: 0.5 }): ColorSample => ({ rgb, subtract, at });
const settings = (over: Partial<ColorRangeSettings>): ColorRangeSettings => ({ ...DEFAULT_COLOR_RANGE, ...over });
const mask = (img: Rgba, over: Partial<ColorRangeSettings>) => [...colorRangeMask(prepareColorRange(img), settings(over))];

describe("colour", () => {
  it("converts to L*a*b* as the standard says", () => {
    const close = (got: number[], want: number[]) => got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 1));
    close(rgbToLab(255, 255, 255), [100, 0, 0]);
    close(rgbToLab(0, 0, 0), [0, 0, 0]);
    close(rgbToLab(255, 0, 0), [53.24, 80.09, 67.2]);
    close(rgbToLab(0, 0, 255), [32.3, 79.19, -107.86]);
  });

  it("reads hue, saturation and value", () => {
    expect(rgbToHsv(255, 0, 0)).toEqual([0, 1, 1]);
    expect(rgbToHsv(0, 255, 255)).toEqual([180, 1, 1]);
    expect(rgbToHsv(128, 128, 128)[1]).toBe(0);
  });
});

describe("sampling", () => {
  const img = picture(3, [
    [255, 0, 0], [0, 0, 255], [0, 0, 255],
    [0, 0, 255], [0, 0, 255], [0, 0, 255],
    [0, 0, 255], [0, 0, 255], [0, 0, 0, 0],
  ]);

  it("reads one pixel, or averages a square around it", () => {
    expect(sampleColor(img, 0.4, 0.9)).toEqual([255, 0, 0]);
    // Eight blue and one red, the transparent one left out.
    expect(sampleColor(img, 1, 1, 3)).toEqual([32, 0, 223]);
  });

  it("finds nothing outside the picture or where it is transparent", () => {
    expect(sampleColor(img, -1, 0)).toBeNull();
    expect(sampleColor(img, 3, 0)).toBeNull();
    expect(sampleColor(img, 2, 2)).toBeNull();
  });
});

describe("sampled colors", () => {
  // A row from pure red to pure blue in even steps, then white.
  const ramp = picture(6, [[255, 0, 0], [204, 0, 51], [153, 0, 102], [102, 0, 153], [0, 0, 255], [255, 255, 255]]);

  it("selects nothing until a colour is sampled", () => {
    expect(mask(ramp, { samples: [] })).toEqual([0, 0, 0, 0, 0, 0]);
    expect(mask(ramp, { samples: [], invert: true })).toEqual([255, 255, 255, 255, 255, 255]);
  });

  it("selects the sampled colour outright and fades over the fuzziness", () => {
    const m = mask(ramp, { samples: [sample([255, 0, 0])], tolerance: 0, fuzziness: 60 });
    expect(m[0]).toBe(255);
    // Each step away from red is less selected, and far colours not at all.
    expect(m[1]).toBeGreaterThan(m[2]);
    expect(m[2]).toBeGreaterThanOrEqual(m[3]);
    expect(m[4]).toBe(0);
    expect(m[5]).toBe(0);
  });

  it("tolerance widens what is selected outright", () => {
    const narrow = mask(ramp, { samples: [sample([255, 0, 0])], tolerance: 0, fuzziness: 0 });
    const wide = mask(ramp, { samples: [sample([255, 0, 0])], tolerance: 40, fuzziness: 0 });
    expect(narrow).toEqual([255, 0, 0, 0, 0, 0]);
    expect(wide.slice(0, 2)).toEqual([255, 255]);
    // Without fuzziness the edge is hard: in or out.
    expect(wide.every((v) => v === 0 || v === 255)).toBe(true);
  });

  it("adding a colour selects it too; subtracting one takes it back out", () => {
    const both = mask(ramp, { samples: [sample([255, 0, 0]), sample([0, 0, 255])], tolerance: 5, fuzziness: 0 });
    expect(both).toEqual([255, 0, 0, 0, 255, 0]);
    // Taking a colour out takes out everything within the tolerance of it, so pick one far from red.
    const less = mask(ramp, { samples: [sample([255, 0, 0]), sample([0, 0, 255]), sample([0, 0, 255], true)], tolerance: 5, fuzziness: 0 });
    expect(less).toEqual([255, 0, 0, 0, 0, 0]);
    // Close to the subtracted colour: taken out in part, over the fuzziness.
    const soft = mask(ramp, { samples: [sample([255, 0, 0]), sample([153, 0, 102], true)], tolerance: 0, fuzziness: 120 });
    expect(soft[0]).toBeGreaterThan(0);
    expect(soft[0]).toBeLessThan(255);
  });

  it("inverts", () => {
    expect(mask(ramp, { samples: [sample([255, 0, 0])], tolerance: 5, fuzziness: 0, invert: true })).toEqual([0, 255, 255, 255, 255, 255]);
  });

  it("never selects transparency, which is no colour", () => {
    const img = picture(2, [[255, 0, 0, 255], [255, 0, 0, 0]]);
    expect(mask(img, { samples: [sample([255, 0, 0])] })).toEqual([255, 0]);
    // Half transparent: half selected.
    expect(mask(picture(1, [[255, 0, 0, 128]]), { samples: [sample([255, 0, 0])] })).toEqual([128]);
  });

  it("with localized clusters, selects the colour only near where it was sampled", () => {
    // A row of the same red, 100 px long, sampled at its left end.
    const row = picture(100, Array.from({ length: 100 }, () => [255, 0, 0] as [number, number, number]));
    const everywhere = mask(row, { samples: [sample([255, 0, 0], false, { u: 0, v: 0.5 })] });
    expect(everywhere.every((v) => v === 255)).toBe(true);
    const near = mask(row, { samples: [sample([255, 0, 0], false, { u: 0, v: 0.5 })], localized: true, range: 30 });
    expect(near[0]).toBe(255);
    expect(near[10]).toBe(255);
    expect(near[20]).toBeLessThan(255);
    expect(near[20]).toBeGreaterThan(0);
    expect(near[60]).toBe(0);
  });
});

describe("presets", () => {
  const colors = picture(8, [
    [230, 20, 20], [240, 220, 30], [20, 200, 40], [20, 220, 220],
    [30, 40, 230], [220, 30, 220], [128, 128, 128], [224, 172, 140],
  ]);
  const picks = (kind: ColorRangeSettings["kind"]) =>
    mask(colors, { kind })
      .map((v, i) => (v > 127 ? i : -1))
      .filter((i) => i >= 0);

  it("picks each colour family by its hue, and leaves greys alone", () => {
    // Skin (the last) is orange, near enough red to count as one too, as in Photoshop.
    expect(picks("reds")).toEqual([0, 7]);
    expect(picks("yellows")).toEqual([1]);
    expect(picks("greens")).toEqual([2]);
    expect(picks("cyans")).toEqual([3]);
    expect(picks("blues")).toEqual([4]);
    expect(picks("magentas")).toEqual([5]);
  });

  it("picks skin tones", () => {
    expect(picks("skin")).toContain(7);
    expect(picks("skin")).not.toContain(4);
    expect(picks("skin")).not.toContain(6);
  });

  it("picks shadows, midtones and highlights by brightness, softened by fuzziness", () => {
    const greys = picture(5, [[0, 0, 0], [40, 40, 40], [128, 128, 128], [215, 215, 215], [255, 255, 255]]);
    const hard = { fuzziness: 0, shadows: 65, highlights: 190 };
    expect(mask(greys, { ...hard, kind: "shadows" })).toEqual([255, 255, 0, 0, 0]);
    expect(mask(greys, { ...hard, kind: "midtones" })).toEqual([0, 0, 255, 0, 0]);
    expect(mask(greys, { ...hard, kind: "highlights" })).toEqual([0, 0, 0, 255, 255]);
    const soft = mask(greys, { kind: "shadows", fuzziness: 200, shadows: 65 });
    expect(soft[2]).toBeGreaterThan(0);
    expect(soft[2]).toBeLessThan(255);
  });
});

describe("coverage", () => {
  it("is the share selected", () => {
    expect(maskCoverage(new Uint8ClampedArray([255, 0, 255, 0]))).toBe(0.5);
    expect(maskCoverage(new Uint8ClampedArray([]))).toBe(0);
  });
});

describe("settings read back", () => {
  it("keeps what is usable and drops the rest", () => {
    expect(normalizeColorRange(null)).toEqual(DEFAULT_COLOR_RANGE);
    const s = normalizeColorRange({
      kind: "bogus",
      tolerance: 500,
      fuzziness: -3,
      samples: [{ rgb: [300, 10, -5], subtract: true, at: { u: 2, v: 0.25 } }, { rgb: [1, 2] }, "x"],
      localized: "yes",
      invert: true,
    });
    expect(s).toMatchObject({ kind: "sampled", tolerance: 100, fuzziness: 0, localized: false, invert: true });
    expect(s.samples).toEqual([{ rgb: [255, 10, 0], subtract: true, at: { u: 1, v: 0.25 } }]);
  });

  it("says what it selects", () => {
    expect(describeColorRange(settings({ samples: [sample([1, 2, 3]), sample([4, 5, 6]), sample([7, 8, 9], true)] }))).toBe(
      "Color Range (2 colours, 1 taken out, tolerance 10, fuzziness 40)"
    );
    expect(describeColorRange(settings({ kind: "shadows", fuzziness: 20, invert: true }))).toBe("Color Range: Shadows (up to 65, fuzziness 20, inverted)");
  });
});
