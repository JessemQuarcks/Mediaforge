import { describe, expect, it } from "vitest";
import type { Rgba } from "./blend";
import type { PatternMakerSettings } from "./patternMaker";
import { DEFAULT_MAKER, OFFSETS, UNIT_MAX_PX, bakeUnit, blendForLattice, evenLighting, makePattern, resizeWrap, seamScore, unitShape } from "./patternMaker";
import { renderPattern } from "./patterns";
import { DEFAULT_FILL } from "./settings";

/* ---------- pictures ---------- */

const noise = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

/** A "fabric photo": a weave, a blob, grain — and lit from the left. Nothing about it repeats. */
const fabric = (w = 240, h = 180, lit = true): Rgba => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      const light = lit ? 0.55 + 0.45 * (1 - x / w) : 1;
      const weave = 0.5 + 0.5 * Math.sin((x + y) / 3) * Math.sin((x - y) / 5);
      const blob = Math.exp(-(((x - w * 0.3) / (w * 0.12)) ** 2 + ((y - h * 0.6) / (h * 0.1)) ** 2));
      const g = noise(x, y) * 30;
      data.set([(120 + 80 * weave + 90 * blob) * light + g, (90 + 60 * weave) * light + g, (60 + 40 * weave - 30 * blob) * light + g, 255], (y * w + x) * 4);
    }
  return { width: w, height: h, data };
};

const src = (img = fabric()) => ({ img, widthMm: img.width / 10, heightMm: img.height / 10 });
const settings = (patch: Partial<PatternMakerSettings> = {}): PatternMakerSettings => ({ ...DEFAULT_MAKER, ...patch });

/**
 * The made pattern laid edge to edge (2 × 2 units), and the colour step
 * across every boundary between *tiles* — inside the unit too, where a
 * half-drop's columns or a brick's rows meet out of line — over the step
 * anywhere else. About 1: no seam shows.
 */
const seamRatio = (s: PatternMakerSettings, made = makePattern(src(), s)) => {
  const unit = made.img;
  const W = unit.width * 2;
  const H = unit.height * 2;
  const at = (x: number, y: number) => ((y % unit.height) * unit.width + (x % unit.width)) * 4;
  const w = unit.width / made.across;
  const h = unit.height / made.down;
  const [p, q] = s.offset.split("/").map(Number);
  const drop = s.repeat === "halfDrop" ? Math.round((h * p) / q) : 0;
  const brick = s.repeat === "brick" ? Math.round((w * p) / q) : 0;
  const d = unit.data;
  const step = (i: number, j: number) => (Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2])) / 3;
  let seam = 0;
  let sn = 0;
  let inner = 0;
  let inn = 0;
  for (let y = 0; y < H - 1; y += 1)
    for (let x = 0; x < W - 1; x += 1) {
      const col = Math.floor(x / w);
      const row = Math.floor(y / h);
      const across = step(at(x, y), at(x + 1, y));
      const down = step(at(x, y), at(x, y + 1));
      if ((((x + 1 - row * brick) % w) + w) % w === 0) (seam += across), (sn += 1);
      else (inner += across), (inn += 1);
      if ((((y + 1 - col * drop) % h) + h) % h === 0) (seam += down), (sn += 1);
      else (inner += down), (inn += 1);
    }
  return seam / sn / (inner / inn);
};

describe("the pattern maker", () => {
  describe("wrap-around blend", () => {
    it("leaves seams that show where the picture doesn't repeat", () => {
      for (const repeat of ["grid", "halfDrop", "brick"] as const) expect(seamRatio(settings({ repeat, blend: 0 }))).toBeGreaterThan(2.5);
    });

    it("makes the seams no different from the rest of the picture — for a grid, a half-drop and a brick", () => {
      for (const repeat of ["grid", "halfDrop", "brick"] as const) {
        for (const blend of [15, 30]) expect([repeat, blend, seamRatio(settings({ repeat, blend })) < 1.2]).toEqual([repeat, blend, true]);
      }
    });

    it("cuts along the best seam, so a motif isn't left as a faint double — and the seams still don't show", () => {
      // Dark dots on a light ground: a cross-faded dot leaves half-tone pixels, a cut one doesn't.
      const w = 300;
      const h = 220;
      const data = new Uint8ClampedArray(w * h * 4).fill(230);
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
      for (let k = 0; k < 60; k += 1) {
        const cx = noise(k, 1) * w;
        const cy = noise(k, 2) * h;
        for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if ((x - cx) ** 2 + (y - cy) ** 2 < 49) data.set([30, 30, 30, 255], (y * w + x) * 4);
      }
      const ghosts = (img: Rgba) => {
        let n = 0;
        for (let i = 0; i < img.data.length; i += 4) if (img.data[i] > 70 && img.data[i] < 190) n += 1;
        return n;
      };
      for (const repeat of ["grid", "halfDrop", "brick"] as const) {
        const make = (blendStyle: "seam" | "fade") => makePattern({ img: { width: w, height: h, data }, widthMm: 30, heightMm: 22 }, settings({ repeat, blend: 25, blendStyle }));
        expect([repeat, ghosts(make("seam").img) * 2.5 < ghosts(make("fade").img)]).toEqual([repeat, true]);
      }
      // On the fabric, both styles leave no seam; the cut, closing round the tile, at least as well as the fade.
      for (const repeat of ["grid", "halfDrop", "brick"] as const) {
        for (const blend of [15, 30]) {
          const seam = seamRatio(settings({ repeat, blend, blendStyle: "seam" }));
          const fade = seamRatio(settings({ repeat, blend, blendStyle: "fade" }));
          expect([repeat, blend, seam < 1.12, seam <= fade + 0.02]).toEqual([repeat, blend, true, true]);
        }
      }
    });

    it("blends against the neighbour where it really is, for every offset", () => {
      for (const repeat of ["halfDrop", "brick"] as const) for (const offset of OFFSETS) expect([repeat, offset, seamRatio(settings({ repeat, offset, blend: 25 })) < 1.25]).toEqual([repeat, offset, true]);
    });

    it("fades a brick's shifted edge into the blended picture above it, not the raw one (where the shift lands in the other strip)", () => {
      // Values that say where they came from: red is the column, green the row.
      const W = 24;
      const H = 20;
      const data = new Uint8ClampedArray(W * H * 4);
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.set([x * 10, y * 10, 0, 255], (y * W + x) * 4);
      const tile = blendForLattice({ width: W, height: H, data }, { ox: 4, oy: 4, drop: 0, brick: 10 });
      const unit = bakeUnit(tile, { repeat: "brick", offset: "1/2", mirror: "both" });
      // Every column of the seam between the rows: what is above it and below it are neighbours in the picture.
      for (let x = 0; x < unit.width; x += 1) {
        const above = unit.data[(15 * unit.width + x) * 4 + 1];
        const below = unit.data[(16 * unit.width + x) * 4 + 1];
        expect(Math.abs(above - below)).toBeLessThanOrEqual(12);
      }
    });

    it("needs no blend on mirrored edges: they meet their own reflection", () => {
      const both = makePattern(src(), settings({ repeat: "mirror", mirror: "both", blend: 30 }));
      // Not shrunk by any blend, and every seam an exact reflection.
      expect([both.img.width, both.img.height]).toEqual([480, 360]);
      expect(seamRatio(settings({ repeat: "mirror", mirror: "both" }), both)).toBe(0);
      // Mirrored one way, the other way is blended.
      const across = makePattern(src(), settings({ repeat: "mirror", mirror: "across", blend: 20 }));
      expect(across.img.width).toBe(480);
      expect(across.img.height).toBe(2 * Math.round(180 * 0.8) / 2);
      expect(seamRatio(settings({ repeat: "mirror", mirror: "across", blend: 20 }), across)).toBeLessThan(1.2);
    });

    it("keeps transparency, and lends no colour from transparent parts", () => {
      const w = 60;
      const h = 40;
      const data = new Uint8ClampedArray(w * h * 4);
      // A red disc on nothing.
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if ((x - 30) ** 2 + (y - 20) ** 2 < 100) data.set([220, 30, 30, 255], (y * w + x) * 4);
      const made = makePattern({ img: { width: w, height: h, data }, widthMm: 6, heightMm: 4 }, settings({ blend: 30 }));
      for (let i = 0; i < made.img.data.length; i += 4) {
        if (made.img.data[i + 3] > 0) expect([made.img.data[i], made.img.data[i + 1]]).toEqual([220, 30]);
      }
    });
  });

  describe("the repeat unit", () => {
    it("holds as many tiles as the repeat needs to close", () => {
      expect(unitShape({ repeat: "grid", offset: "1/2", mirror: "both" })).toEqual({ across: 1, down: 1 });
      expect(unitShape({ repeat: "brick", offset: "1/3", mirror: "both" })).toEqual({ across: 1, down: 3 });
      expect(unitShape({ repeat: "halfDrop", offset: "3/4", mirror: "both" })).toEqual({ across: 4, down: 1 });
      expect(unitShape({ repeat: "mirror", offset: "1/2", mirror: "across" })).toEqual({ across: 2, down: 1 });
      expect(unitShape({ repeat: "mirror", offset: "1/2", mirror: "down" })).toEqual({ across: 1, down: 2 });
    });

    it("drops each column of a half-drop by its share of a tile, and shifts each brick row", () => {
      // A tile whose top-left pixel is marked.
      const tile: Rgba = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4).fill(255) };
      tile.data.set([0, 0, 0, 255], 0);
      const marks = (u: Rgba) => {
        const out: [number, number][] = [];
        for (let y = 0; y < u.height; y += 1) for (let x = 0; x < u.width; x += 1) if (u.data[(y * u.width + x) * 4] === 0) out.push([x, y]);
        return out;
      };
      expect(marks(bakeUnit(tile, { repeat: "halfDrop", offset: "1/2", mirror: "both" }))).toEqual([[0, 0], [8, 4]]);
      expect(marks(bakeUnit(tile, { repeat: "halfDrop", offset: "1/4", mirror: "both" }))).toEqual([[0, 0], [8, 2], [16, 4], [24, 6]]);
      expect(marks(bakeUnit(tile, { repeat: "brick", offset: "1/3", mirror: "both" }))).toEqual([[0, 0], [3, 8], [5, 16]]);
      // Mirrored: the mark at each tile's outer corner.
      expect(marks(bakeUnit(tile, { repeat: "mirror", offset: "1/2", mirror: "both" }))).toEqual([[0, 0], [15, 0], [0, 15], [15, 15]]);
    });

    it("makes a brick or half-drop tile a whole number of steps, so the repeat closes exactly", () => {
      for (const offset of OFFSETS) {
        const q = Number(offset.split("/")[1]);
        const drop = makePattern(src(), settings({ repeat: "halfDrop", offset }));
        expect((drop.img.height % 1) + (drop.img.width % q)).toBe(0);
        const brick = makePattern(src(), settings({ repeat: "brick", offset }));
        expect((brick.img.width / brick.across) % q).toBe(0);
      }
    });

    it("is sized on the label as the picture was, less what the blend overlapped", () => {
      const made = makePattern(src(), settings({ blend: 20 }));
      // 24 × 18 mm, 20 % overlapped each way.
      expect(made.widthMm).toBeCloseTo(24 * 0.8, 1);
      expect(made.heightMm).toBeCloseTo(18 * 0.8, 1);
      const drop = makePattern(src(), settings({ repeat: "halfDrop", blend: 20 }));
      expect(drop.widthMm).toBeCloseTo(2 * 24 * 0.8, 0);
    });

    it("stays within the library's size, keeping its millimetres", () => {
      const big = makePattern(src(fabric(700, 500)), settings({ repeat: "halfDrop", offset: "1/4", blend: 10 }));
      expect(Math.max(big.img.width, big.img.height)).toBeLessThanOrEqual(UNIT_MAX_PX);
      expect(big.widthMm).toBeCloseTo(4 * 70 * 0.9, 0);
    });
  });

  it("shrinks a large picture by any amount, quickly", () => {
    const big = fabric(900, 600);
    for (const k of [0.6, 0.45, 0.3, 0.2, 0.11]) {
      const t = performance.now();
      const out = makePattern(src(big), settings({ repeat: "halfDrop", offset: "1/4", blend: 10, spacing: k > 0.2 ? 0 : 100 }));
      expect(Math.max(out.img.width, out.img.height)).toBeLessThanOrEqual(UNIT_MAX_PX);
      expect(performance.now() - t).toBeLessThan(3000);
    }
  });

  it("adds spacing round a motif as clear space", () => {
    const motif: Rgba = { width: 20, height: 20, data: new Uint8ClampedArray(20 * 20 * 4).fill(255) };
    const made = makePattern({ img: motif, widthMm: 10, heightMm: 10 }, settings({ spacing: 100, blend: 0 }));
    expect([made.img.width, made.img.height]).toEqual([40, 40]);
    expect(made.widthMm).toBeCloseTo(20, 6);
    // Opaque in the middle, clear at the edges.
    expect(made.img.data[(20 * 40 + 20) * 4 + 3]).toBe(255);
    expect(made.img.data[3]).toBe(0);
  });

  it("evens out lighting, so a photo lit from one side doesn't repeat as light and dark tiles", () => {
    const band = (img: Rgba) => {
      const cols: number[] = [];
      for (let x = 0; x < img.width; x += 1) {
        let s = 0;
        for (let y = 0; y < img.height; y += 1) {
          const i = (y * img.width + x) * 4;
          s += 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
        }
        cols.push(s / img.height);
      }
      return Math.max(...cols) - Math.min(...cols);
    };
    const plain = band(makePattern(src(), settings()).img);
    const even = band(makePattern(src(), settings({ evenLighting: true })).img);
    expect(plain).toBeGreaterThan(30);
    expect(even).toBeLessThan(plain / 4);
    // An evenly lit picture is all but untouched.
    const flat = fabric(120, 90, false);
    const evened = evenLighting(flat);
    let diff = 0;
    for (let i = 0; i < flat.data.length; i += 4) diff += Math.abs(flat.data[i] - evened.data[i]);
    expect(diff / (flat.data.length / 4)).toBeLessThan(12);
  });

  it("resizes a finished tile for storage without making a seam", () => {
    const made = makePattern(src(), settings({ blend: 25 }));
    const before = seamScore(made.img);
    const smaller = resizeWrap(made.img, Math.round(made.img.width * 0.6), Math.round(made.img.height * 0.6));
    expect(seamScore(smaller)).toBeLessThan(Math.max(1.25, before * 1.15));
  });

  it("repeats in Edit ▸ Fill as it is made: the fill renderer lays the unit edge to edge", () => {
    const made = makePattern(src(), settings({ repeat: "halfDrop", blend: 25 }));
    // One unit pixel to one target pixel, each way (a whole-step nudge can leave them a hair off square).
    const out = renderPattern({
      width: made.img.width * 2,
      height: made.img.height * 2,
      toLabel: { a: made.widthMm / made.img.width, b: 0, c: 0, d: made.heightMm / made.img.height, e: 0, f: 0 },
      tile: { img: made.img, widthMm: made.widthMm, heightMm: made.heightMm, seamless: true },
      settings: { ...DEFAULT_FILL.pattern, script: "none", seamless: 0 },
      bounds: { x0: 0, y0: 0, x1: made.img.width * 2, y1: made.img.height * 2 },
    });
    // The fill's second repeat is the unit itself.
    let diff = 0;
    for (let y = 2; y < made.img.height - 2; y += 7)
      for (let x = 2; x < made.img.width - 2; x += 7) {
        const a = (y * made.img.width + x) * 4;
        const b = ((y + made.img.height) * out.width + x + made.img.width) * 4;
        diff = Math.max(diff, Math.abs(made.img.data[a] - out.data[b]));
      }
    expect(diff).toBeLessThanOrEqual(2);
  });
});
