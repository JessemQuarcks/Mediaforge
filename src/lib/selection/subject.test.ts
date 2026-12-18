import { describe, expect, it } from "vitest";
import { findSubject } from "./subject";
import type { Rgba } from "./wand";

type Color = [number, number, number, number?];

/** A picture painted pixel by pixel. */
const picture = (w: number, h: number, paint: (x: number, y: number) => Color): Rgba => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b, a = 255] = paint(x, y);
      data.set([r, g, b, a], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
};

const inDisc = (x: number, y: number, cx: number, cy: number, r: number) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const ORANGE: Color = [230, 120, 20];
const WHITE: Color = [250, 250, 248];

describe("findSubject", () => {
  it("selects an object on a plain background, with a sharp edge at full resolution", () => {
    const img = picture(600, 400, (x, y) => (inDisc(x, y, 300, 200, 120) ? ORANGE : WHITE));
    const mask = findSubject(img) as Uint8ClampedArray;
    const at = (x: number, y: number) => mask[y * 600 + x];
    expect(at(300, 200)).toBe(255);
    expect(at(10, 10)).toBe(0);
    expect(at(590, 390)).toBe(0);
    // The edge lands on the object's own outline, not on the working copy's coarser grid.
    expect(at(300 + 117, 200)).toBe(255);
    expect(at(300 + 123, 200)).toBe(0);
    const area = mask.reduce((n, v) => n + (v > 127 ? 1 : 0), 0);
    expect(area / (Math.PI * 120 * 120)).toBeGreaterThan(0.97);
    expect(area / (Math.PI * 120 * 120)).toBeLessThan(1.03);
  });

  it("copes with an uneven, noisy background and drops specks", () => {
    let seed = 7;
    const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5) * 16;
    const img = picture(500, 500, (x, y) => {
      if (inDisc(x, y, 250, 260, 110)) return [40 + noise(), 110 + noise(), 60 + noise()];
      if (inDisc(x, y, 40, 430, 3)) return [40, 110, 60]; // a speck of dust
      const shade = 150 + (x / 500) * 70 + noise(); // a backdrop lit from one side
      return [shade, shade, shade + 6];
    });
    const mask = findSubject(img) as Uint8ClampedArray;
    expect(mask[260 * 500 + 250]).toBe(255);
    expect(mask[430 * 500 + 40]).toBe(0);
    expect(mask[20 * 500 + 20]).toBe(0);
    expect(mask[20 * 500 + 480]).toBe(0);
    const area = mask.reduce((n, v) => n + (v > 127 ? 1 : 0), 0);
    expect(Math.abs(area / (Math.PI * 110 * 110) - 1)).toBeLessThan(0.06);
  });

  it("keeps background-coloured parts inside the subject, and a subject cut off by the frame", () => {
    // A jar with a white label on it, standing on the bottom edge of the picture.
    const img = picture(400, 400, (x, y) => {
      const jar = x >= 140 && x < 260 && y >= 120;
      const label = x >= 165 && x < 235 && y >= 200 && y < 260;
      return label ? WHITE : jar ? [150, 40, 30] : WHITE;
    });
    const mask = findSubject(img) as Uint8ClampedArray;
    expect(mask[230 * 400 + 200]).toBe(255); // the label
    expect(mask[150 * 400 + 200]).toBe(255);
    expect(mask[395 * 400 + 200]).toBe(255); // down to the frame
    expect(mask[60 * 400 + 200]).toBe(0);
    expect(mask[300 * 400 + 60]).toBe(0);
  });

  it("selects several subjects of comparable size", () => {
    const img = picture(600, 300, (x, y) => (inDisc(x, y, 160, 150, 70) || inDisc(x, y, 440, 150, 60) ? ORANGE : WHITE));
    const mask = findSubject(img) as Uint8ClampedArray;
    expect(mask[150 * 600 + 160]).toBe(255);
    expect(mask[150 * 600 + 440]).toBe(255);
    expect(mask[150 * 600 + 300]).toBe(0);
  });

  it("looks inside a layer that only covers part of the frame", () => {
    // A photo placed in the middle of an otherwise transparent render.
    const img = picture(400, 400, (x, y) => {
      if (x < 100 || x >= 300 || y < 100 || y >= 300) return [0, 0, 0, 0];
      return inDisc(x, y, 200, 200, 50) ? ORANGE : WHITE;
    });
    const mask = findSubject(img) as Uint8ClampedArray;
    expect(mask[200 * 400 + 200]).toBe(255);
    expect(mask[120 * 400 + 120]).toBe(0); // the photo's own background
    expect(mask[50 * 400 + 50]).toBe(0);
  });

  it("takes an already cut-out picture's opaque part as the subject", () => {
    const img = picture(300, 300, (x, y) => (inDisc(x, y, 150, 150, 100) ? ORANGE : [0, 0, 0, 0]));
    const mask = findSubject(img) as Uint8ClampedArray;
    expect(mask[150 * 300 + 150]).toBe(255);
    expect(mask[10 * 300 + 10]).toBe(0);
  });

  it("finds nothing in a flat or empty picture", () => {
    expect(findSubject(picture(200, 200, () => WHITE))).toBeNull();
    expect(findSubject(picture(200, 200, (x) => [200 + (x % 2), 200, 200]))).toBeNull();
    expect(findSubject(picture(50, 50, () => [0, 0, 0, 0]))).toBeNull();
  });
});
