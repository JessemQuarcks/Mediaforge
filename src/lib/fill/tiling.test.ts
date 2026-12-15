import { describe, expect, it } from "vitest";
import type { Rgba } from "./blend";
import type { CustomPattern, PatternTile } from "./patterns";
import { normalizePatternData, pickCustomPattern, presetTile, renderPattern, sameTiling, seamlessTile } from "./patterns";
import type { FillPatternSettings } from "./settings";
import { DEFAULT_FILL, normalizeFill, normalizeTiling, tilingOf } from "./settings";

/**
 * How a pattern is laid out: where the tiling starts (offsets), how Brick
 * fill shifts rows or columns, and seamless edges — on pixels — and the
 * tiling a library pattern remembers.
 */

const px = (img: Rgba, x: number, y: number) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

/** A 20 px tile, 2 mm on the label: left half black, right half white. */
const stripes = presetTile({ kind: "stripes", foreground: "#000000", background: "#ffffff", scale: 2, angle: 0 }, 20);
/** The same turned a quarter: top half black. */
const bands: Rgba = { width: 20, height: 20, data: new Uint8ClampedArray(20 * 20 * 4) };
for (let y = 0; y < 20; y += 1) for (let x = 0; x < 20; x += 1) bands.data.set(y < 10 ? [0, 0, 0, 255] : [255, 255, 255, 255], (y * 20 + x) * 4);

const render = (img: Rgba, patch: Partial<FillPatternSettings>, size = 40) =>
  renderPattern({
    width: size,
    height: size,
    toLabel: { a: 0.1, b: 0, c: 0, d: 0.1, e: 0, f: 0 }, // 10 px per mm
    tile: { img, widthMm: 2, heightMm: 2 },
    settings: { ...DEFAULT_FILL.pattern, ...patch },
    bounds: { x0: 0, y0: 0, x1: size, y1: size },
  });

describe("offsets", () => {
  it("move the whole pattern right and down, in tiles", () => {
    // Unmoved: black from 0 to 10 px, white from 10 to 20.
    expect(px(render(stripes, {}), 5, 5)[0]).toBe(0);
    // Half a tile right: what was at 5 px is now at 15.
    const right = render(stripes, { offsetX: 50 });
    expect(px(right, 5, 5)[0]).toBe(255);
    expect(px(right, 15, 5)[0]).toBe(0);
    // A quarter of a tile left: black now runs from -5 to 5 px.
    const left = render(stripes, { offsetX: -25 });
    expect(px(left, 2, 5)[0]).toBe(0);
    expect(px(left, 7, 5)[0]).toBe(255);
    // Down moves rows, and leaves columns alone.
    const down = render(bands, { offsetY: 50 });
    expect(px(down, 5, 5)[0]).toBe(255);
    expect(px(down, 5, 15)[0]).toBe(0);
    expect(px(render(stripes, { offsetY: 50 }), 5, 5)[0]).toBe(0);
  });

  it("a whole tile is no move at all", () => {
    expect(Array.from(render(stripes, { offsetX: 100, offsetY: -100 }).data)).toEqual(Array.from(render(stripes, {}).data));
  });

  it("follow the pattern's angle and scale: the offset is counted in tiles as they are laid", () => {
    // At 200% a tile is 40 px: half a tile is 20 px.
    const big = render(stripes, { scale: 200, offsetX: 50 }, 80);
    expect(px(big, 10, 5)[0]).toBe(255);
    expect(px(big, 30, 5)[0]).toBe(0);
  });
});

describe("Brick fill", () => {
  it("shifts every other row by the amount asked for", () => {
    // Second row (20–40 px down): 50% as before…
    expect(px(render(stripes, { script: "brick" }), 5, 25)[0]).toBe(255);
    // …a quarter of a tile: black from 5 to 15 px…
    const quarter = render(stripes, { script: "brick", shift: 25 });
    expect(px(quarter, 2, 25)[0]).toBe(255);
    expect(px(quarter, 10, 25)[0]).toBe(0);
    expect(px(quarter, 17, 25)[0]).toBe(255);
    // …and the first row stays put.
    expect(px(quarter, 2, 5)[0]).toBe(0);
    // No shift is plain tiling.
    expect(Array.from(render(stripes, { script: "brick", shift: 0 }).data)).toEqual(Array.from(render(stripes, {}).data));
  });

  it("shifts every other column instead, when asked", () => {
    const cols = render(bands, { script: "brick", shiftAxis: "columns", shift: 50 });
    // First column: black on top. Second column (20–40 px across): moved down half a tile.
    expect(px(cols, 5, 5)[0]).toBe(0);
    expect(px(cols, 25, 5)[0]).toBe(255);
    expect(px(cols, 25, 15)[0]).toBe(0);
    // Rows are not shifted.
    expect(px(cols, 5, 25)[0]).toBe(0);
  });

  it("is left out of the other layouts", () => {
    expect(Array.from(render(stripes, { shift: 30, shiftAxis: "columns" }).data)).toEqual(Array.from(render(stripes, {}).data));
  });
});

describe("seamless edges", () => {
  /** A tile that is a ramp from black on the left to white on the right, and darker at the top: the worst seams there are. */
  const ramp = (w = 40, h = 30): PatternTile => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const v = Math.round((x / (w - 1)) * 200 + (y / (h - 1)) * 55);
        data.set([v, v, v, 255], (y * w + x) * 4);
      }
    }
    return { img: { width: w, height: h, data }, widthMm: 4, heightMm: 3 };
  };
  /** The biggest jump between a tile's last column and its first, and its last row and its first: what shows as a seam. */
  const seam = (img: Rgba) => {
    let across = 0;
    let down = 0;
    for (let y = 0; y < img.height; y += 1) across = Math.max(across, Math.abs(px(img, img.width - 1, y)[0] - px(img, 0, y)[0]));
    for (let x = 0; x < img.width; x += 1) down = Math.max(down, Math.abs(px(img, x, img.height - 1)[0] - px(img, x, 0)[0]));
    return { across, down };
  };
  /** The biggest step between neighbouring pixels inside the tile. */
  const roughest = (img: Rgba) => {
    let worst = 0;
    for (let y = 0; y < img.height; y += 1) for (let x = 1; x < img.width; x += 1) worst = Math.max(worst, Math.abs(px(img, x, y)[0] - px(img, x - 1, y)[0]));
    for (let y = 1; y < img.height; y += 1) for (let x = 0; x < img.width; x += 1) worst = Math.max(worst, Math.abs(px(img, x, y)[0] - px(img, x, y - 1)[0]));
    return worst;
  };

  it("makes the tile's edges meet: the jump across the seam is no bigger than a step inside the tile", () => {
    const tile = ramp();
    expect(seam(tile.img).across).toBeGreaterThan(190);
    expect(seam(tile.img).down).toBeGreaterThan(50);
    const made = seamlessTile(tile, 25);
    const inside = roughest(made.img);
    expect(inside).toBeLessThan(40);
    expect(seam(made.img).across).toBeLessThanOrEqual(inside);
    expect(seam(made.img).down).toBeLessThanOrEqual(inside);
  });

  it("overlaps the tiles by the faded strip: the tile comes back that much smaller, on the label too", () => {
    const made = seamlessTile(ramp(), 25);
    expect([made.img.width, made.img.height]).toEqual([30, 22]);
    expect(made.widthMm).toBeCloseTo(3);
    expect(made.heightMm).toBeCloseTo(2.2);
    // Past the strip the tile is untouched.
    expect(px(made.img, 20, 15)).toEqual(px(ramp().img, 20, 15));
  });

  it("leaves a tile alone at 0%, and one drawn to repeat (the presets) at any amount", () => {
    const tile = ramp();
    expect(seamlessTile(tile, 0)).toBe(tile);
    const preset = { ...tile, seamless: true };
    expect(seamlessTile(preset, 40)).toBe(preset);
  });

  it("never fades more than half the tile, whatever is asked", () => {
    const made = seamlessTile(ramp(40, 30), 500);
    expect([made.img.width, made.img.height]).toEqual([20, 15]);
  });

  it("keeps transparency out of the colour: a clear edge fades the alpha, not towards black", () => {
    // Red, opaque on the left half of the tile and fully transparent (stored as black) on the right.
    const data = new Uint8ClampedArray(20 * 4 * 4);
    for (let y = 0; y < 4; y += 1) for (let x = 0; x < 20; x += 1) data.set(x < 10 ? [255, 0, 0, 255] : [0, 0, 0, 0], (y * 20 + x) * 4);
    const made = seamlessTile({ img: { width: 20, height: 4, data }, widthMm: 2, heightMm: 1 }, 40).img;
    for (let x = 0; x < made.width; x += 1) {
      const [r, g, b, a] = px(made, x, 0);
      if (a > 0) expect([r, g, b]).toEqual([255, 0, 0]);
    }
    // The strip is where the alpha rises from the clear side.
    expect(px(made, 0, 0)[3]).toBeLessThan(40);
    expect(px(made, 9, 0)[3]).toBe(255);
  });

  it("is what a fill lays out: with it on, no seam is left in the picture", () => {
    const tile = ramp(40, 40);
    const paint = (seamless: number) =>
      renderPattern({
        width: 120,
        height: 40,
        toLabel: { a: 0.1, b: 0, c: 0, d: 0.1, e: 0, f: 0 },
        tile: { ...tile, widthMm: 4, heightMm: 4 },
        settings: { ...DEFAULT_FILL.pattern, seamless },
        bounds: { x0: 0, y0: 0, x1: 120, y1: 40 },
      });
    const jump = (img: Rgba) => {
      let worst = 0;
      for (let x = 1; x < img.width; x += 1) worst = Math.max(worst, Math.abs(px(img, x, 20)[0] - px(img, x - 1, 20)[0]));
      return worst;
    };
    expect(jump(paint(0))).toBeGreaterThan(150);
    expect(jump(paint(30))).toBeLessThan(40);
    // Scattered tiles are separate pictures: nothing to blend, and nothing changes.
    const scattered = (seamless: number) =>
      renderPattern({
        width: 60,
        height: 60,
        toLabel: { a: 0.1, b: 0, c: 0, d: 0.1, e: 0, f: 0 },
        tile,
        settings: { ...DEFAULT_FILL.pattern, script: "random", seamless },
        bounds: { x0: 0, y0: 0, x1: 60, y1: 60 },
      });
    expect(Array.from(scattered(30).data)).toEqual(Array.from(scattered(0).data));
  });
});

describe("stored settings", () => {
  it("fills made before these settings existed lay out exactly as they did", () => {
    const old = normalizeFill({ contents: "pattern", pattern: { script: "brick", scale: 150, angle: 30 } });
    expect(old.pattern).toMatchObject({ script: "brick", scale: 150, angle: 30, offsetX: 0, offsetY: 0, shift: 50, shiftAxis: "rows", seamless: 0 });
  });

  it("brings what is stored into range", () => {
    expect(normalizeTiling({ offsetX: 900, offsetY: "x", shift: -5, shiftAxis: "diagonal", seamless: 80, scale: 1 })).toMatchObject({
      offsetX: 100,
      offsetY: 0,
      shift: 0,
      shiftAxis: "rows",
      seamless: 50,
      scale: 10,
    });
    expect(normalizeTiling(null)).toEqual(tilingOf(DEFAULT_FILL.pattern));
  });
});

describe("a library pattern", () => {
  const TINY = "data:image/png;base64,iVBORw0KGgo=";
  const tiling = { ...tilingOf(DEFAULT_FILL.pattern), script: "brick" as const, scale: 150, angle: 30, offsetX: 25, shift: 33, seamless: 20 };
  const patterns: CustomPattern[] = [
    { id: "plain", name: "Plain", src: TINY, widthMm: 5, heightMm: 5 },
    { id: "tuned", name: "Tuned", src: TINY, widthMm: 5, heightMm: 5, tiling },
  ];

  it("brings its saved tiling when picked, so the fill can be made again as it was", () => {
    const picked = pickCustomPattern(patterns, "tuned", DEFAULT_FILL.pattern);
    expect(picked.pattern).toEqual({ type: "custom", id: "tuned" });
    expect(tilingOf(picked)).toEqual(tiling);
    expect(sameTiling(patterns[1].tiling, tilingOf(picked))).toBe(true);
  });

  it("without one, keeps the settings in use", () => {
    const current = { ...DEFAULT_FILL.pattern, scale: 300, offsetY: -40 };
    const picked = pickCustomPattern(patterns, "plain", current);
    expect(picked).toEqual({ ...current, pattern: { type: "custom", id: "plain" } });
    expect(sameTiling(undefined, tilingOf(picked))).toBe(false);
  });

  it("is only ever a picture a canvas reads, of a sane size", () => {
    expect(normalizePatternData({ src: TINY, widthMm: 5, heightMm: 4 })).toEqual({ src: TINY, widthMm: 5, heightMm: 4 });
    expect(normalizePatternData({ src: TINY, widthMm: 5, heightMm: 4, tiling: { scale: 5000 } })?.tiling?.scale).toBe(1000);
    for (const src of [
      "https://example.com/tile.png",
      "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      'data:image/png;base64,AAAA"); background: url("https://example.com',
      "data:text/html;base64,AAAA",
      "",
      42,
    ]) {
      expect(normalizePatternData({ src, widthMm: 5, heightMm: 5 }), String(src)).toBeNull();
    }
    expect(normalizePatternData({ src: TINY, widthMm: 0, heightMm: 5 })).toBeNull();
    expect(normalizePatternData({ src: TINY, widthMm: 5 })).toBeNull();
    expect(normalizePatternData({ src: `data:image/png;base64,${"A".repeat(2_100_000)}`, widthMm: 5, heightMm: 5 })).toBeNull();
  });
});
