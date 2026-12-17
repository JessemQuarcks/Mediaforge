import { describe, expect, it } from "vitest";
import type { Planes } from "./carve";
import { ContentAwareScaler, SeamCarver, skinness, transposePlanes } from "./carve";

/** A flat, softly noisy background with a solid red block on it; `extra` marks the block. */
const scene = (W: number, H: number, block: { x: number; y: number; w: number; h: number }, opts: { protect?: { x: number; y: number; w: number; h: number } } = {}): Planes => {
  const rgba = new Uint8ClampedArray(W * H * 4);
  const extra = new Uint8ClampedArray(W * H);
  const protect = opts.protect ? new Float32Array(W * H) : null;
  let seed = 7;
  const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 5) - 2;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const p = y * W + x;
      const inBlock = x >= block.x && x < block.x + block.w && y >= block.y && y < block.y + block.h;
      const v = 200 + noise();
      // The subject has texture (a fine check of two reds), as real ones do; the background is nearly flat.
      const shade = ((x >> 1) + (y >> 1)) % 2 ? [230, 20, 30, 255] : [190, 45, 55, 255];
      rgba.set(inBlock ? shade : [v, v, v + 10, 255], p * 4);
      extra[p] = inBlock ? 255 : 0;
      const pr = opts.protect;
      if (protect && pr && x >= pr.x && x < pr.x + pr.w && y >= pr.y && y < pr.y + pr.h) protect[p] = 1;
    }
  }
  return { width: W, height: H, rgba, extra, protect };
};

const isRed = (d: Uint8ClampedArray, p: number) => d[p * 4] > 180 && d[p * 4 + 1] < 60;
/** Red pixels in each row (or column). */
const redRuns = (img: { width: number; height: number; data: Uint8ClampedArray }, along: "row" | "column") => {
  const out: number[] = [];
  const outer = along === "row" ? img.height : img.width;
  const inner = along === "row" ? img.width : img.height;
  for (let a = 0; a < outer; a += 1) {
    let n = 0;
    for (let b = 0; b < inner; b += 1) if (isRed(img.data, along === "row" ? a * img.width + b : b * img.width + a)) n += 1;
    out.push(n);
  }
  return out;
};

describe("seam carving", () => {
  it("narrows the background and leaves the subject as wide as it was", () => {
    const src = scene(60, 30, { x: 20, y: 5, w: 12, h: 20 });
    const out = new ContentAwareScaler(src).resize(36, 30);
    expect([out.width, out.height]).toEqual([36, 30]);
    const runs = redRuns(out, "row");
    // Every row through the block still has all 12 of its red pixels.
    expect(runs.slice(5, 25).every((n) => n === 12)).toBe(true);
    expect(runs.slice(0, 5).every((n) => n === 0)).toBe(true);
  });

  it("widens through the background, not the subject", () => {
    const src = scene(40, 20, { x: 10, y: 4, w: 10, h: 12 });
    const out = new ContentAwareScaler(src).resize(56, 20);
    expect([out.width, out.height]).toEqual([56, 20]);
    expect(redRuns(out, "row").slice(4, 16).every((n) => n === 10)).toBe(true);
  });

  it("grows past half its width in stages, to exactly the size asked for", () => {
    const src = scene(30, 12, { x: 12, y: 2, w: 6, h: 8 });
    const out = new ContentAwareScaler(src).resize(90, 12);
    expect([out.width, out.height]).toEqual([90, 12]);
    expect(redRuns(out, "row").slice(2, 10).every((n) => n === 6)).toBe(true);
  });

  it("does heights the same way", () => {
    const src = scene(20, 50, { x: 4, y: 18, w: 12, h: 10 });
    const out = new ContentAwareScaler(src).resize(20, 30);
    expect([out.width, out.height]).toEqual([20, 30]);
    expect(redRuns(out, "column").slice(4, 16).every((n) => n === 10)).toBe(true);
  });

  it("does both at once", () => {
    const src = scene(50, 40, { x: 18, y: 14, w: 10, h: 10 });
    const out = new ContentAwareScaler(src).resize(34, 52);
    expect([out.width, out.height]).toEqual([34, 52]);
    expect(redRuns(out, "row").filter((n) => n === 10).length).toBe(10);
    expect(redRuns(out, "column").filter((n) => n === 10).length).toBe(10);
  });

  it("with Amount at 0 is a plain resize, and in between a mix", () => {
    const src = scene(60, 20, { x: 20, y: 4, w: 20, h: 12 });
    const plain = new ContentAwareScaler(src).resize(30, 20, 0);
    // Squeezed with everything else: about half as wide.
    expect(Math.max(...redRuns(plain, "row"))).toBeLessThanOrEqual(11);
    const half = new ContentAwareScaler(src).resize(30, 20, 0.5);
    const widest = Math.max(...redRuns(half, "row"));
    expect(widest).toBeGreaterThan(11);
    expect(widest).toBeLessThan(20);
  });

  it("carries a mask through the same seams", () => {
    const src = scene(48, 24, { x: 6, y: 6, w: 8, h: 8 });
    const out = new ContentAwareScaler(src).resize(30, 18);
    expect(out.extra).not.toBeNull();
    for (let p = 0; p < out.width * out.height; p += 1) expect(out.extra![p] === 255).toBe(isRed(out.data, p));
  });

  it("keeps seams out of what is protected, even where it looks like background", () => {
    // A flat picture: without protection, seams could go anywhere.
    const src = scene(40, 20, { x: 0, y: 0, w: 0, h: 0 }, { protect: { x: 14, y: 0, w: 10, h: 20 } });
    // Mark the protected columns in the mask channel, which seams don't look at.
    for (let y = 0; y < 20; y += 1) for (let x = 14; x < 24; x += 1) src.extra![y * 40 + x] = 255;
    const out = new ContentAwareScaler(src).resize(22, 20);
    for (let y = 0; y < 20; y += 1) {
      let marked = 0;
      for (let x = 0; x < 22; x += 1) if (out.extra![y * 22 + x] === 255) marked += 1;
      expect(marked).toBe(10);
    }
  });

  it("answers again quickly and identically for a size it has carved past", () => {
    const src = scene(64, 32, { x: 30, y: 8, w: 8, h: 16 });
    const scaler = new ContentAwareScaler(src);
    const a = scaler.resize(40, 32);
    scaler.resize(20, 32);
    const b = scaler.resize(40, 32);
    expect(b.data).toEqual(a.data);
  });

  it("never hands out the source's own pixels", () => {
    const src = scene(10, 10, { x: 2, y: 2, w: 3, h: 3 });
    const out = new ContentAwareScaler(src).resize(10, 10);
    expect(out.data).not.toBe(src.rgba);
    expect(out.data).toEqual(src.rgba);
  });

  it("on a big picture, takes several seams a pass and still keeps the subject whole", () => {
    // 900 × 400: several seams come from each pass over the energy.
    const src = scene(900, 400, { x: 400, y: 100, w: 120, h: 200 });
    const out = new ContentAwareScaler(src).resize(600, 300);
    expect([out.width, out.height]).toEqual([600, 300]);
    expect(redRuns(out, "row").filter((n) => n === 120).length).toBe(200);
    expect(redRuns(out, "column").filter((n) => n === 200).length).toBe(120);
    for (let p = 0; p < out.width * out.height; p += 1) if ((out.extra![p] === 255) !== isRed(out.data, p)) throw new Error(`mask off at ${p}`);
  });

  it("only resizes a picture too narrow to carve", () => {
    const src = scene(2, 6, { x: 0, y: 0, w: 1, h: 6 });
    expect(new SeamCarver(src).resizeTo(5).width).toBe(5);
  });

  it("turns pictures on their side and back", () => {
    const src = scene(7, 3, { x: 1, y: 1, w: 2, h: 1 });
    const back = transposePlanes(transposePlanes(src));
    expect(back.rgba).toEqual(src.rgba);
    expect(back.extra).toEqual(src.extra);
    expect([back.width, back.height]).toEqual([7, 3]);
  });

  it("knows skin from sky", () => {
    expect(skinness(224, 172, 138)).toBeGreaterThan(0.5);
    expect(skinness(141, 85, 36)).toBeGreaterThan(0.5);
    expect(skinness(80, 140, 220)).toBe(0);
    expect(skinness(20, 20, 20)).toBe(0);
  });
});
