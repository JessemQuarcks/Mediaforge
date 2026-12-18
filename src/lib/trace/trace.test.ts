import { describe, expect, it } from "vitest";
import type { VectorPath } from "../../types";
import type { Pixels } from "../filters/noise";
import { flattenSubpath, insidePolygon } from "../paths/bezier";
import { DEFAULT_TRACE, TRACE_PRESETS, cornerAngle, detailTolerance, pickPalette, sanitizeTrace, sortPixels, traceImage } from "./trace";
import type { TraceSettings } from "./trace";

type Color = [number, number, number, number?];

const picture = (w: number, h: number, paint: (x: number, y: number) => Color): Pixels => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b, a = 255] = paint(x, y);
      data.set([r, g, b, a], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
};

const WHITE: Color = [255, 255, 255];
const BLACK: Color = [0, 0, 0];
const RED: Color = [220, 30, 30];
const BLUE: Color = [30, 60, 200];
const inDisc = (x: number, y: number, cx: number, cy: number, r: number) => (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r;
const settings = (over: Partial<TraceSettings> = {}): TraceSettings => ({ ...DEFAULT_TRACE, ...over });

/** Whether a point (picture fractions) is inside a traced layer: islands add, holes take away. */
const covers = (path: VectorPath, x: number, y: number) => {
  let inside = false;
  for (const sp of path.subpaths) {
    const hit = insidePolygon({ x, y }, flattenSubpath(sp, 0.001));
    if (sp.op === "subtract") inside = inside && !hit;
    else inside = inside || hit;
  }
  return inside;
};

/** A black ring (a disc with a hole) on white, 200 × 200. */
const ring = () => picture(200, 200, (x, y) => (inDisc(x, y, 100, 100, 70) && !inDisc(x, y, 100, 100, 35) ? BLACK : WHITE));

describe("black and white (threshold)", () => {
  it("traces the dark shape, with its hole, and leaves the white paper out", () => {
    const out = traceImage(ring(), settings());
    expect(out).toMatchObject({ width: 200, height: 200, truncated: false });
    expect(out.layers.map((l) => l.color)).toEqual(["#000000"]);
    const { path } = out.layers[0];
    expect(path.subpaths.map((sp) => sp.op)).toEqual(["combine", "subtract"]);
    expect(path.subpaths.every((sp) => sp.closed)).toBe(true);
    // On the ring, in the hole, outside it.
    expect(covers(path, 0.5, 0.24)).toBe(true);
    expect(covers(path, 0.5, 0.5)).toBe(false);
    expect(covers(path, 0.05, 0.05)).toBe(false);
    // In fractions of the picture, and nowhere near one anchor per pixel of the outline.
    for (const sp of path.subpaths) for (const p of sp.points) expect(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1).toBe(true);
    expect(out.layers[0].anchors).toBeLessThan(16);
    // A circle is curves: its anchors carry handles.
    expect(path.subpaths[0].points.some((p) => p.in && p.out)).toBe(true);
  });

  it("follows the outline closely: the traced circle is the circle", () => {
    const out = traceImage(picture(300, 300, (x, y) => (inDisc(x, y, 150, 150, 100) ? BLACK : WHITE)), settings({ detail: 80 }));
    const pts = flattenSubpath(out.layers[0].path.subpaths[0], 0.0005);
    for (const p of pts) expect(Math.abs(Math.hypot(p.x * 300 - 150, p.y * 300 - 150) - 100)).toBeLessThan(1.5);
  });

  it("moves with the threshold, and Invert traces the light areas instead", () => {
    // A mid-grey square on white: dark only to a threshold above its grey.
    const img = picture(100, 100, (x, y) => (x >= 20 && x < 80 && y >= 20 && y < 80 ? [120, 120, 120] : WHITE));
    expect(traceImage(img, settings({ threshold: 100 })).layers).toHaveLength(0);
    expect(traceImage(img, settings({ threshold: 140 })).layers).toHaveLength(1);
    const inverted = traceImage(img, settings({ threshold: 140, invert: true })).layers[0].path;
    expect(covers(inverted, 0.5, 0.5)).toBe(false);
    expect(covers(inverted, 0.05, 0.5)).toBe(true);
  });

  it("keeps white as a layer of its own when it is not left out", () => {
    const out = traceImage(ring(), settings({ ignoreWhite: false }));
    // White is most of the picture: it lies at the bottom, under the black.
    expect(out.layers.map((l) => l.color)).toEqual(["#ffffff", "#000000"]);
    expect(covers(out.layers[0].path, 0.5, 0.24)).toBe(true);
  });

  it("traces a slanted rectangle as four corner points with straight sides", () => {
    const [c, s] = [Math.cos(0.5), Math.sin(0.5)];
    const img = picture(200, 200, (x, y) => {
      const u = (x - 100) * c + (y - 100) * s;
      const v = -(x - 100) * s + (y - 100) * c;
      return Math.abs(u) < 50 && Math.abs(v) < 30 ? BLACK : WHITE;
    });
    for (const detail of [20, 70, 100]) {
      const pts = traceImage(img, settings({ detail, smoothing: 0 })).layers[0].path.subpaths[0].points;
      expect(pts).toHaveLength(4);
      expect(pts.every((p) => !p.in && !p.out)).toBe(true);
    }
  });

  it("keeps the corners of a square as corners", () => {
    const out = traceImage(picture(200, 200, (x, y) => (x >= 40 && x < 160 && y >= 60 && y < 140 ? BLACK : WHITE)), settings({ smoothing: 0 }));
    const pts = out.layers[0].path.subpaths[0].points;
    expect(pts).toHaveLength(4);
    expect(pts.every((p) => !p.in && !p.out)).toBe(true);
    const xs = pts.map((p) => p.x).sort();
    expect(xs[0]).toBeCloseTo(0.2, 2);
    expect(xs[3]).toBeCloseTo(0.8, 2);
  });

  it("leaves see-through pixels out, and gives nothing for an empty picture", () => {
    const cut = traceImage(picture(100, 100, (x, y) => (inDisc(x, y, 50, 50, 30) ? BLACK : [0, 0, 0, 0])), settings());
    expect(cut.layers).toHaveLength(1);
    expect(covers(cut.layers[0].path, 0.05, 0.05)).toBe(false);
    expect(traceImage(picture(50, 50, () => [0, 0, 0, 0]), settings()).layers).toEqual([]);
    expect(traceImage(picture(50, 50, () => WHITE), settings()).layers).toEqual([]);
  });
});

describe("fidelity", () => {
  /** How far (px) a point is from the nearest place where the picture changes between dark and light. */
  const edgeDistance = (img: Pixels, x: number, y: number) => {
    const dark = (px: number, py: number) => px >= 0 && py >= 0 && px < img.width && py < img.height && img.data[(py * img.width + px) * 4] < 128;
    let best = Infinity;
    const cx = Math.round(x);
    const cy = Math.round(y);
    for (let vy = cy - 4; vy <= cy + 4; vy += 1) {
      for (let vx = cx - 4; vx <= cx + 4; vx += 1) {
        // A corner of the pixel grid where the four pixels round it are not all alike.
        const around = [dark(vx - 1, vy - 1), dark(vx, vy - 1), dark(vx - 1, vy), dark(vx, vy)];
        if (around.every((v) => v === around[0])) continue;
        best = Math.min(best, Math.hypot(vx - x, vy - y));
      }
    }
    return best;
  };

  it("stays on the outline of small, fiddly shapes: no bowing between points, no loops", () => {
    // A lower-case "n" 60 px tall, with a serif: stems, an arch and corners a few pixels apart.
    const n = picture(120, 100, (x, y) => {
      const stem = (x0: number) => x >= x0 && x < x0 + 12 && y >= 30 && y < 86;
      const arch = Math.hypot(x - 54, y - 52) < 30 && Math.hypot(x - 54, y - 52) >= 18 && y < 52 && x >= 36;
      const serif = y >= 80 && y < 86 && ((x >= 22 && x < 46) || (x >= 64 && x < 88));
      return stem(28) || stem(70) || arch || serif ? BLACK : WHITE;
    });
    for (const detail of [40, 70, 100]) {
      const out = traceImage(n, settings({ detail, smoothing: 0, noise: 0 }));
      const tolerance = detailTolerance(detail);
      for (const sp of out.layers[0].path.subpaths) {
        for (const p of flattenSubpath(sp, 0.0005)) {
          // Never further out than the tolerance allows (and a pixel of grace for the corners).
          expect(edgeDistance(n, p.x * 120, p.y * 100)).toBeLessThan(tolerance * 1.6 + 1.5);
        }
        // No handle runs away from the side it bends.
        const pts = sp.points;
        pts.forEach((p, i) => {
          const next = pts[(i + 1) % pts.length];
          const chord = Math.hypot((next.x - p.x) * 120, (next.y - p.y) * 100);
          if (p.out) expect(Math.hypot((p.out.x - p.x) * 120, (p.out.y - p.y) * 100)).toBeLessThanOrEqual(chord * 3 + 1e-6);
        });
      }
    }
  });

  it("brings a blunted corner back to a point: a triangle is three corners where its sides meet", () => {
    // Anti-aliased, as a picture from a drawing program is: the tips are a pixel or two short.
    const T = [[52, 12], [182, 42], [130, 133]];
    const inside = (x: number, y: number) => {
      let s = 0;
      for (let i = 0; i < 3; i += 1) {
        const [ax, ay] = T[i];
        const [bx, by] = T[(i + 1) % 3];
        s += (bx - ax) * (y - ay) - (by - ay) * (x - ax) > 0 ? 1 : -1;
      }
      return Math.abs(s) === 3;
    };
    const img = picture(220, 150, (x, y) => {
      let cover = 0;
      for (let j = 0; j < 4; j += 1) for (let i = 0; i < 4; i += 1) if (inside(x + (i + 0.5) / 4, y + (j + 0.5) / 4)) cover += 1 / 16;
      return [255 - 57 * cover, 255 - 215 * cover, 255 - 215 * cover];
    });
    for (const mode of ["blackWhite", "color"] as const) {
      for (const detail of [20, 70, 100]) {
        const out = traceImage(img, settings({ mode, colors: 4, detail, threshold: 200, smoothing: 30 }));
        const pts = out.layers[0].path.subpaths[0].points;
        expect(pts).toHaveLength(3);
        expect(pts.every((p) => !p.in && !p.out)).toBe(true);
        for (const [tx, ty] of T) expect(Math.min(...pts.map((p) => Math.hypot(p.x * 220 - tx, p.y * 150 - ty)))).toBeLessThan(1.5);
      }
    }
  });
});

describe("detail, smoothing and noise", () => {
  /** A blob with a wobbly edge: plenty for the sliders to trade off. */
  const blob = () =>
    picture(300, 300, (x, y) => {
      const a = Math.atan2(y - 150, x - 150);
      return Math.hypot(x - 150, y - 150) < 90 + 9 * Math.sin(a * 9) + 3 * Math.sin(a * 31) ? BLACK : WHITE;
    });

  it("trades fidelity for tidier paths: less detail, fewer anchors", () => {
    const anchors = (detail: number) => traceImage(blob(), settings({ detail, smoothing: 0 })).layers[0].anchors;
    const [low, mid, high] = [anchors(5), anchors(50), anchors(95)];
    expect(low).toBeLessThan(mid);
    expect(mid).toBeLessThan(high);
    expect(detailTolerance(0)).toBeCloseTo(5);
    expect(detailTolerance(100)).toBeCloseTo(0.5);
  });

  it("smooths pixel-level roughness away before outlining", () => {
    // A disc with a ragged edge: every pixel near it is in or out by chance.
    let seed = 11;
    const chance = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5) * 5;
    const ragged = picture(300, 300, (x, y) => (Math.hypot(x - 150, y - 150) + chance() < 100 ? BLACK : WHITE));
    const count = (smoothing: number) => {
      const layer = traceImage(ragged, settings({ detail: 90, smoothing, noise: 0 })).layers[0];
      return { anchors: layer.anchors, paths: layer.path.subpaths.length };
    };
    const rough = count(0);
    const smooth = count(100);
    expect(smooth.anchors).toBeLessThan(rough.anchors / 3);
    expect(smooth.paths).toBe(1);
    expect(rough.paths).toBeGreaterThan(1);
  });

  it("makes more corner points the higher Corners is set", () => {
    const corners = (c: number) => traceImage(blob(), settings({ corners: c, smoothing: 0 })).layers[0].path.subpaths[0].points.filter((p) => !p.smooth).length;
    expect(corners(0)).toBeLessThanOrEqual(corners(100));
    expect(cornerAngle(0)).toBeCloseTo(120);
    expect(cornerAngle(100)).toBeCloseTo(20);
  });

  it("drops specks smaller than Noise", () => {
    const img = picture(200, 200, (x, y) => (inDisc(x, y, 100, 100, 50) || (x >= 10 && x < 14 && y >= 10 && y < 14) ? BLACK : WHITE));
    expect(traceImage(img, settings({ noise: 0, smoothing: 0 })).layers[0].path.subpaths).toHaveLength(2);
    expect(traceImage(img, settings({ noise: 40, smoothing: 0 })).layers[0].path.subpaths).toHaveLength(1);
  });
});

describe("colour and grayscale (posterize)", () => {
  /** Red and blue discs on white. */
  const flag = () => picture(240, 160, (x, y) => (inDisc(x, y, 70, 80, 45) ? RED : inDisc(x, y, 170, 80, 45) ? BLUE : WHITE));

  it("picks the picture's own colours as the palette", () => {
    const palette = pickPalette(flag(), 6).map((c) => c.join(","));
    // Three flat colours: three palette entries, however many were asked for.
    expect(palette.sort()).toEqual(["220,30,30", "255,255,255", "30,60,200"].sort());
    expect(pickPalette(picture(10, 10, () => [0, 0, 0, 0]), 4)).toEqual([]);
  });

  it("gives one layer of shapes per colour, largest at the bottom", () => {
    const out = traceImage(flag(), settings({ mode: "color", colors: 4, ignoreWhite: false }));
    expect(out.layers.map((l) => l.color)).toEqual(["#ffffff", "#dc1e1e", "#1e3cc8"]);
    const [paper, red, blue] = out.layers.map((l) => l.path);
    // Stacked: the paper lies under the discs too, so no gap can show at their edges.
    expect(paper.subpaths).toHaveLength(1);
    expect(covers(paper, 0.29, 0.5)).toBe(true);
    expect(covers(red, 0.29, 0.5)).toBe(true);
    expect(covers(red, 0.71, 0.5)).toBe(false);
    expect(covers(blue, 0.71, 0.5)).toBe(true);
    expect(out.layers.reduce((sum, l) => sum + l.share, 0)).toBeCloseTo(1);
  });

  it("cuts the colours to fit side by side when not stacked", () => {
    const out = traceImage(flag(), settings({ mode: "color", colors: 4, ignoreWhite: false, stacked: false }));
    const paper = out.layers[0].path;
    expect(paper.subpaths.map((sp) => sp.op)).toEqual(["combine", "subtract", "subtract"]);
    expect(covers(paper, 0.29, 0.5)).toBe(false);
  });

  it("leaves white out when asked, so the discs stand alone", () => {
    const out = traceImage(flag(), settings({ mode: "color", colors: 4, ignoreWhite: true }));
    expect(out.layers.map((l) => l.color)).toEqual(["#dc1e1e", "#1e3cc8"]);
  });

  it("does not outline anti-aliased edges in an in-between colour", () => {
    // Red beside blue with a one-pixel purple seam between them — and a palette with room for the purple.
    const img = picture(120, 80, (x, y) => (y < 20 ? [125, 45, 115] : x < 60 ? RED : x === 60 ? [125, 45, 115] : BLUE));
    const { labels, palette } = sortPixels(img, settings({ mode: "color", colors: 3, smoothing: 0 }));
    const purple = palette.findIndex((c) => c[0] === 125);
    expect(purple).toBeGreaterThanOrEqual(0);
    // The seam went to red or blue; the solid purple band is still purple.
    for (let y = 30; y < 80; y += 1) expect(labels[y * 120 + 60]).not.toBe(purple);
    expect(labels[5 * 120 + 60]).toBe(purple);
  });

  it("keeps a thin line that is a colour of its own", () => {
    // A two-pixel black line between red and yellow: not a mix of its neighbours.
    const img = picture(120, 80, (x) => (x < 59 ? RED : x < 61 ? BLACK : [240, 220, 40]));
    const { labels, palette } = sortPixels(img, settings({ mode: "color", colors: 3, smoothing: 0 }));
    const black = palette.findIndex((c) => c[0] < 20);
    expect(labels[40 * 120 + 59]).toBe(black);
    expect(labels[40 * 120 + 60]).toBe(black);
  });

  it("posterizes to evenly spaced greys", () => {
    // A ramp from black to white: four bands.
    const out = traceImage(picture(256, 40, (x) => [x, x, x]), settings({ mode: "grayscale", colors: 4, ignoreWhite: false, stacked: false, smoothing: 0 }));
    expect(out.layers.map((l) => l.color).sort()).toEqual(["#000000", "#555555", "#aaaaaa", "#ffffff"]);
    for (const l of out.layers) expect(l.share).toBeCloseTo(0.25, 1);
  });
});

describe("settings", () => {
  it("reads stored settings back, falling back on anything unusable", () => {
    expect(sanitizeTrace(null)).toEqual(DEFAULT_TRACE);
    expect(sanitizeTrace({ mode: "sepia", threshold: 999, colors: 99, detail: "lots", invert: "yes", noise: -5 })).toEqual({
      ...DEFAULT_TRACE,
      threshold: 255,
      colors: 16,
      noise: 0,
    });
    expect(sanitizeTrace({ mode: "color", colors: 3.4, stacked: false })).toMatchObject({ mode: "color", colors: 3, stacked: false });
  });

  it("has presets that are whole, valid settings once laid over the defaults", () => {
    for (const p of TRACE_PRESETS) {
      const s = { ...DEFAULT_TRACE, ...p.settings };
      expect(sanitizeTrace(s)).toEqual(s);
    }
  });
});
