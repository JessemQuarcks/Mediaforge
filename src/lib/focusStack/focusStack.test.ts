import { describe, expect, it } from "vitest";
import type { Rgba } from "../panorama/features";
import { blurGray, detectFeatures } from "../panorama/features";
import { photo, scene } from "../panorama/scenes.test-helpers";
import { alignFrames, alignStack, applySimilarity, composeSimilarity, fitSimilarity, invertSimilarity, ransacSimilarity, scaleOf } from "./align";
import { refineSimilarity } from "./direct";
import type { StackResult } from "./index";
import { DEFAULT_STACK, TOO_FEW, chooseFrames, frameSide, normalizeStackOptions, sharpness, stack, stackMasks, warpFrame } from "./index";

/**
 * Focus stacks made for the test: one busy scene, photographed several
 * times with a different part of it in focus each time (the rest blurred),
 * and — for the alignment — a little bigger and shifted each time, as a
 * lens that breathes and a tripod that was touched would leave them.
 */

const W = 240;
const H = 160;
const world = scene(W + 40, H + 40, 11);
const sharp = photo(world, W, H, (x, y) => ({ x: x + 20, y: y + 20 }));

/** A picture blurred, channel by channel. */
const blurred = (img: Rgba, sigma: number): Rgba => {
  const n = img.width * img.height;
  const out = new Uint8ClampedArray(img.data);
  for (let c = 0; c < 3; c += 1) {
    const plane = new Float32Array(n);
    for (let i = 0; i < n; i += 1) plane[i] = img.data[i * 4 + c];
    const soft = blurGray({ width: img.width, height: img.height, data: plane }, sigma).data;
    for (let i = 0; i < n; i += 1) out[i * 4 + c] = soft[i];
  }
  return { width: img.width, height: img.height, data: out };
};

/** A frame in focus where `inFocus` says so, out of focus elsewhere, with a soft change between. */
const focused = (img: Rgba, inFocus: (x: number, y: number) => number, sigma = 3): Rgba => {
  const soft = blurred(img, sigma);
  const out = new Uint8ClampedArray(img.data);
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      const t = Math.min(1, Math.max(0, inFocus(x, y)));
      const i = (y * img.width + x) * 4;
      for (let c = 0; c < 3; c += 1) out[i + c] = img.data[i + c] * t + soft.data[i + c] * (1 - t);
    }
  }
  return { width: img.width, height: img.height, data: out };
};

const leftSharp = focused(sharp, (x) => (W / 2 - x) / 6 + 0.5);
const rightSharp = focused(sharp, (x) => (x - W / 2) / 6 + 0.5);

/** The layers flattened the way the editor draws them: each over those beneath, through its mask stretched over it. */
const flatten = (r: StackResult): Rgba => {
  const out = new Float32Array(r.width * r.height * 4);
  for (const layer of r.layers) {
    const { mask, img } = layer;
    for (let y = 0; y < r.height; y += 1) {
      for (let x = 0; x < r.width; x += 1) {
        const mx = Math.min(mask.width - 1, Math.floor(((x + 0.5) * mask.width) / r.width));
        const my = Math.min(mask.height - 1, Math.floor(((y + 0.5) * mask.height) / r.height));
        const i = (y * r.width + x) * 4;
        const a = (mask.data[my * mask.width + mx] / 255) * (img.data[i + 3] / 255);
        for (let c = 0; c < 3; c += 1) out[i + c] = out[i + c] * (1 - a) + img.data[i + c] * a;
        out[i + 3] = out[i + 3] * (1 - a) + 255 * a;
      }
    }
  }
  return { width: r.width, height: r.height, data: Uint8ClampedArray.from(out) };
};

/** How far two pictures are apart, on average, over a box (grey levels). */
const difference = (a: Rgba, b: Rgba, box = { x: 0, y: 0, width: a.width, height: a.height }, offset = { x: 0, y: 0 }): number => {
  let sum = 0;
  let count = 0;
  for (let y = box.y; y < box.y + box.height; y += 1) {
    for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = (y * a.width + x) * 4;
      const j = ((y + offset.y) * b.width + x + offset.x) * 4;
      for (let c = 0; c < 3; c += 1) sum += Math.abs(a.data[i + c] - b.data[j + c]);
      count += 3;
    }
  }
  return sum / count;
};

const run = (photos: Rgba[], over: Partial<typeof DEFAULT_STACK> = {}) => stack({ photos, ...DEFAULT_STACK, ...over });

describe("similarities", () => {
  const s = { a: 1.02 * Math.cos(0.05), b: 1.02 * Math.sin(0.05), tx: 4, ty: -3 };

  it("are fitted from the points they moved, inverted and composed", () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 10 }, { x: 30, y: 80 }, { x: 70, y: 40 }];
    const fit = fitSimilarity(pts.map((a) => ({ a, b: applySimilarity(s, a.x, a.y) })))!;
    expect(fit.a).toBeCloseTo(s.a, 9);
    expect(fit.b).toBeCloseTo(s.b, 9);
    expect(fit.tx).toBeCloseTo(4, 9);
    expect(scaleOf(fit)).toBeCloseTo(1.02, 9);
    const back = composeSimilarity(invertSimilarity(s), s);
    expect([back.a, back.b, back.tx, back.ty].map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([1, 0, 0, 0]);
    expect(fitSimilarity([{ a: pts[0], b: pts[0] }])).toBeNull();
    expect(fitSimilarity([{ a: pts[0], b: pts[1] }, { a: pts[0], b: pts[2] }])).toBeNull();
  });

  it("are found among matches that are wrong", () => {
    const matches = Array.from({ length: 60 }, (_, i) => {
      const a = { x: (i * 37) % 200, y: (i * 53) % 150 };
      const b = applySimilarity(s, a.x, a.y);
      // A third of them point somewhere else entirely.
      return i % 3 === 0 ? { a, b: { x: (i * 91) % 200, y: (i * 17) % 150 } } : { a, b };
    });
    const fit = ransacSimilarity(matches, 1.5)!;
    expect(fit.inliers).toBeGreaterThanOrEqual(40);
    expect(fit.similarity.a).toBeCloseTo(s.a, 6);
    expect(fit.similarity.ty).toBeCloseTo(-3, 5);
    // Frames of one stack never differ by a quarter turn: such a fit is not believed.
    const turned = matches.map((m) => ({ a: m.a, b: { x: -m.a.y, y: m.a.x } }));
    expect(ransacSimilarity(turned, 1.5)).toBeNull();
  });
});

describe("lining the frames up", () => {
  /** The scene a little bigger each frame, and shifted: what a breathing lens and a nudged tripod leave. */
  const breathing = (scale: number, dx: number, dy: number) => photo(world, W, H, (x, y) => ({ x: (x - W / 2) / scale + W / 2 + 20 - dx, y: (y - H / 2) / scale + H / 2 + 20 - dy }));

  it("finds each frame's scale and shift against the middle one", () => {
    const frames = [breathing(0.97, -2, 1), breathing(1, 0, 0), breathing(1.03, 3, -2)];
    const { reference, transforms, unaligned } = alignStack(frames.map((f) => detectFeatures(f)), W);
    expect(reference).toBe(1);
    expect(unaligned).toEqual([]);
    expect(transforms[1]).toEqual({ a: 1, b: 0, tx: 0, ty: 0 });
    expect(scaleOf(transforms[0])).toBeCloseTo(1 / 0.97, 2);
    expect(scaleOf(transforms[2])).toBeCloseTo(1 / 1.03, 2);
    // The middle of the first frame lands where the scene's middle is in the reference.
    const centre = applySimilarity(transforms[0], W / 2, H / 2);
    expect(centre.x).toBeCloseTo(W / 2 + 2, 0);
    expect(centre.y).toBeCloseTo(H / 2 - 1, 0);
  });

  it("leaves a frame of something else where it is, and says so", () => {
    const other = scene(W, H, 99);
    const { unaligned, transforms } = alignStack([sharp, other].map((f) => detectFeatures(f)), W);
    expect(unaligned).toEqual([1]);
    expect(transforms[1]).toEqual({ a: 1, b: 0, tx: 0, ty: 0 });
  });

  it("redraws a frame through its place, clear where it has nothing", () => {
    const moved = warpFrame(sharp, { a: 1, b: 0, tx: 10, ty: 0 }, W, H);
    expect(Array.from(moved.data.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(moved.data.slice((5 * W + 30) * 4, (5 * W + 30) * 4 + 4))).toEqual(Array.from(sharp.data.slice((5 * W + 20) * 4, (5 * W + 20) * 4 + 4)));
    const same = warpFrame(sharp, { a: 1, b: 0, tx: 0, ty: 0 }, W, H);
    expect(same.data).toEqual(sharp.data);
    // Half a pixel across: a cubic through the four pixels around, which keeps an edge crisper than the mean of two would.
    const half = warpFrame(sharp, { a: 1, b: 0, tx: 0.5, ty: 0 }, W, H);
    const at = (50 * W + 60) * 4;
    const cubic = (-sharp.data[at - 8] + 9 * sharp.data[at - 4] + 9 * sharp.data[at] - sharp.data[at + 4]) / 16;
    expect(half.data[at]).toBe(Math.min(255, Math.max(0, Math.round(cubic))));
    expect(half.data[at + 3]).toBe(255);
  });
});

describe("measuring sharpness", () => {
  const luma = (img: Rgba) => {
    const out = new Float32Array(img.width * img.height);
    for (let i = 0; i < out.length; i += 1) out[i] = 0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2];
    return { width: img.width, height: img.height, data: out };
  };
  const mean = (data: Float32Array, x0: number, x1: number) => {
    let sum = 0;
    let count = 0;
    for (let y = 10; y < H - 10; y += 1) for (let x = x0; x < x1; x += 1, count += 1) sum += data[y * W + x];
    return sum / count;
  };

  it("is high where the frame is in focus and low where it is not", () => {
    const m = sharpness(luma(leftSharp)).data;
    // The scene is flat blocks: all its detail is their edges, which a blur spreads but doesn't remove.
    expect(mean(m, 10, 100)).toBeGreaterThan(mean(m, 140, 230) * 2.5);
  });

  it("answers to detail, not to a smooth gradient, and not to the frame's own edge", () => {
    const ramp = new Float32Array(W * H);
    for (let i = 0; i < ramp.length; i += 1) ramp[i] = (i % W) * 1.05;
    const inside = (data: Float32Array) => data.filter((_, i) => i % W > 4 && i % W < W - 5);
    expect(Math.max(...inside(sharpness({ width: W, height: H, data: ramp }).data))).toBeLessThan(0.01);
    // A frame that covers only the left: its edge against nothing is not detail.
    const flat = new Float32Array(W * H);
    const cover = new Uint8Array(W * H);
    for (let i = 0; i < flat.length; i += 1) {
      flat[i] = i % W < 120 ? 200 : 0;
      cover[i] = i % W < 120 ? 255 : 0;
    }
    expect(Math.max(...sharpness({ width: W, height: H, data: flat }, cover).data)).toBeLessThan(0.01);
    expect(Math.max(...sharpness({ width: W, height: H, data: flat }).data)).toBeGreaterThan(10);
  });
});

describe("stacking", () => {
  it("takes each side from the frame that is sharp there, and comes out sharp throughout", async () => {
    const result = await run([leftSharp, rightSharp], { align: false, crop: false });
    expect(result).toMatchObject({ width: W, height: H, unaligned: [], cropped: false });
    expect(result.layers.map((l) => l.index)).toEqual([0, 1]);
    // The bottom layer is the base; the top one shows on its own, right, side.
    const [bottom, top] = result.layers.map((l) => l.mask);
    expect(bottom.data.every((v) => v === 255)).toBe(true);
    const at = (x: number, y: number) => top.data[y * top.width + x];
    expect(at(200, 80)).toBe(255);
    expect(at(40, 80)).toBe(0);
    expect(result.usage[0]).toBeCloseTo(0.5, 1);
    expect(result.usage[0] + result.usage[1]).toBeCloseTo(1, 5);
    // The result is the sharp picture, nearly; either frame alone is far from it.
    const flat = flatten(result);
    expect(difference(flat, sharp)).toBeLessThan(0.5);
    expect(difference(leftSharp, sharp)).toBeGreaterThan(3);
    expect(difference(flat, sharp)).toBeLessThan(difference(leftSharp, sharp) / 4);
  });

  it("makes masks that give exactly the chosen blend, however many frames are stacked", () => {
    const n = 6 * 4;
    const covers = [new Uint8Array(n).fill(255), new Uint8Array(n).fill(255), new Uint8Array(n).fill(255)];
    // Three bands across, softened into each other.
    const label = Uint8Array.from({ length: n }, (_, i) => Math.floor((i % 6) / 2));
    const { masks, usage } = stackMasks({ width: 6, height: 4, label, own: new Uint8Array(n) }, covers, 2);
    expect(usage.map((u) => Math.round(u * 100) / 100)).toEqual([0.33, 0.33, 0.33]);
    // Drawn bottom to top through the masks, each frame ends up with its own weight: a "frame" that is all 1 in one channel shows it.
    for (let i = 0; i < n; i += 1) {
      const shown = [0, 0, 0];
      masks.forEach((m, f) => {
        const a = m.data[i] / 255;
        for (let g = 0; g < 3; g += 1) shown[g] = shown[g] * (1 - a) + (g === f ? a : 0);
      });
      expect(shown[0] + shown[1] + shown[2]).toBeCloseTo(1, 5);
      // The frame chosen at a pixel has the largest share there.
      expect(shown.indexOf(Math.max(...shown))).toBe(label[i]);
    }
    // No feather: each frame all or nothing.
    const hard = stackMasks({ width: 6, height: 4, label, own: new Uint8Array(n) }, covers, 0).masks;
    expect([...new Set(hard[2].data)].sort()).toEqual([0, 255]);
    expect(hard[1].data[2]).toBe(255);
    expect(hard[1].data[0]).toBe(0);
  });

  it("lines breathing frames up before choosing, and crops to what they share", async () => {
    // The second frame is 3 % bigger and 3 px over: unaligned, its detail lands in the wrong place.
    const bigger = photo(world, W, H, (x, y) => ({ x: (x - W / 2) / 1.03 + W / 2 + 20 - 3, y: (y - H / 2) / 1.03 + H / 2 + 20 }));
    const frames = [leftSharp, focused(bigger, (x) => (x - W / 2) / 6 + 0.5)];
    const aligned = await run(frames, { crop: false });
    const loose = await run(frames, { align: false, crop: false });
    expect(aligned.unaligned).toEqual([]);
    const right = { x: 150, y: 20, width: 70, height: 120 };
    expect(difference(flatten(aligned), sharp, right)).toBeLessThan(difference(flatten(loose), sharp, right) / 2);
    expect(difference(flatten(aligned), sharp, right)).toBeLessThan(6);
    // The other way round, the reference is the magnified frame: the wider one covers it (but for a hair at an edge).
    expect((await run([frames[1], frames[0]])).width).toBeGreaterThanOrEqual(W - 2);
    // Brought onto the wider frame, the magnified one shows less of the scene: its edges fall short, and are cropped off.
    const shrunk = await run(frames);
    expect(shrunk.cropped).toBe(true);
    expect(shrunk.width).toBeLessThan(W);
    expect(shrunk.width).toBeGreaterThan(W * 0.9);
    expect(shrunk.layers.every((l) => l.img.width === shrunk.width && l.img.height === shrunk.height)).toBe(true);
    // Cropped, every layer is the whole picture: nothing clear is left in it.
    const alphas = shrunk.layers[1].img.data.filter((_, i) => i % 4 === 3);
    expect(alphas.every((a) => a === 255)).toBe(true);
    const whole = await run(frames, { crop: false });
    expect(whole).toMatchObject({ width: W, height: H, cropped: false });
  });

  it("chooses pixel by pixel at a low threshold, and in broad regions at a high one", () => {
    // Two frames of noise-like detail, each a little stronger in a scatter of small patches.
    const n = W * H;
    const cover = new Uint8Array(n).fill(255);
    const a = new Float32Array(n);
    const b = new Float32Array(n);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const left = x < W / 2;
        // Faint, flickering detail everywhere; strong detail only near the middle of each half.
        const flicker = ((x * 7 + y * 13) % 5) * 0.4;
        const strong = Math.abs(x - (left ? W / 4 : (3 * W) / 4)) < 12 ? 30 : 0;
        a[y * W + x] = (left ? strong : 0) + ((x + y) % 2 ? flicker : 0);
        b[y * W + x] = (left ? 0 : strong) + ((x + y) % 2 ? 0 : flicker);
      }
    }
    const measures = [{ width: W, height: H, data: a }, { width: W, height: H, data: b }];
    const changes = (label: Uint8Array) => {
      let count = 0;
      for (let y = 0; y < H; y += 1) for (let x = 1; x < W; x += 1) if (label[y * W + x] !== label[y * W + x - 1]) count += 1;
      return count;
    };
    const eager = chooseFrames(measures, [cover, cover], { threshold: 0, radius: 1 });
    const calm = chooseFrames(measures, [cover, cover], { threshold: 40, radius: 1 });
    // Every pixel on its own: the flicker decides, and the choice changes all the time.
    expect(eager.own.every((v) => v === 1)).toBe(true);
    expect(changes(eager.label)).toBeGreaterThan(H * 20);
    // Only real detail chooses for itself; the rest follows it: one change a row, down the middle.
    expect(changes(calm.label)).toBeLessThan(H * 2);
    expect(calm.label[80 * W + 20]).toBe(0);
    expect(calm.label[80 * W + 220]).toBe(1);
    const own = calm.own.reduce((sum, v) => sum + v, 0) / n;
    expect(own).toBeGreaterThan(0.05);
    expect(own).toBeLessThan(0.4);
  });

  it("never takes a frame where that frame has nothing", () => {
    const n = 16 * 16;
    const full = new Uint8Array(n).fill(255);
    const half = Uint8Array.from({ length: n }, (_, i) => (i % 16 < 8 ? 255 : 0));
    // Detail in rows, plain between them: strong in one frame, faint in the other.
    const strong = Float32Array.from({ length: n }, (_, i) => (Math.floor(i / 16) % 4 === 0 ? 0 : 50));
    const weak = Float32Array.from({ length: n }, (_, i) => (Math.floor(i / 16) % 4 === 0 ? 0 : 1));
    const choice = chooseFrames([{ width: 16, height: 16, data: weak }, { width: 16, height: 16, data: strong }], [full, half], { threshold: 10, radius: 2 });
    for (let i = 0; i < n; i += 1) expect(choice.label[i]).toBe(i % 16 < 8 ? 1 : 0);
    const none = chooseFrames([{ width: 16, height: 16, data: strong }], [new Uint8Array(n)], { threshold: 10, radius: 2 });
    expect(none.label.every((v) => v === 255)).toBe(true);
  });

  it("needs two frames, and keeps its settings within reach", async () => {
    await expect(run([sharp])).rejects.toThrow(TOO_FEW);
    expect(normalizeStackOptions({ threshold: 500, radius: 0, feather: -3 })).toEqual({ align: true, threshold: 100, radius: 1, feather: 0, crop: true });
    expect(normalizeStackOptions({})).toEqual(DEFAULT_STACK);
    // Few frames are read as large as a pixel layer holds; many, smaller.
    expect(frameSide(3, 4000)).toBe(4000);
    expect(frameSide(16, 4000)).toBeLessThan(2400);
    expect(frameSide(16, 4000)).toBeGreaterThan(2000);
  });

  it("can be cancelled between frames", async () => {
    let calls = 0;
    await expect(
      stack({ photos: [leftSharp, rightSharp], ...DEFAULT_STACK }, async () => {
        calls += 1;
        if (calls === 3) throw new Error("stopped");
      })
    ).rejects.toThrow("stopped");
  });
});

describe("lining frames up by the pictures themselves", () => {
  const luma = (img: Rgba) => {
    const out = new Float32Array(img.width * img.height);
    for (let i = 0; i < out.length; i += 1) out[i] = 0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2];
    return { width: img.width, height: img.height, data: out };
  };
  /** The scene magnified by `scale` about the middle and moved by (dx, dy). */
  const breathing = (scale: number, dx: number, dy: number) => photo(world, W, H, (x, y) => ({ x: (x - W / 2) / scale + W / 2 + 20 - dx, y: (y - H / 2) / scale + H / 2 + 20 - dy }));
  const id = { a: 1, b: 0, tx: 0, ty: 0 };

  it("finds a scale and a shift from nothing, to a fraction of a pixel", () => {
    const fit = refineSimilarity(luma(sharp), luma(breathing(1.03, 3, -2)), id);
    expect(fit.before).toBeLessThan(0.9);
    expect(fit.score).toBeGreaterThan(0.97);
    expect(scaleOf(fit.similarity)).toBeCloseTo(1 / 1.03, 3);
    // The frame's middle shows the scene 3 px left of and 2 px below where the reference's does.
    const centre = applySimilarity(fit.similarity, W / 2, H / 2);
    expect(Math.abs(centre.x - (W / 2 - 3 / 1.03))).toBeLessThan(0.15);
    expect(Math.abs(centre.y - (H / 2 + 2 / 1.03))).toBeLessThan(0.15);
  });

  it("is not thrown by a frame that is out of focus where the other is sharp", () => {
    // Wholly blurred against wholly sharp: no features to share, the same picture all the same.
    const soft = blurred(breathing(1.02, -2, 1), 3);
    const fit = refineSimilarity(luma(sharp), luma(soft), id);
    expect(scaleOf(fit.similarity)).toBeCloseTo(1 / 1.02, 2);
    const centre = applySimilarity(fit.similarity, W / 2, H / 2);
    expect(centre.x).toBeCloseTo(W / 2 + 2 / 1.02, 0);
    expect(centre.y).toBeCloseTo(H / 2 - 1 / 1.02, 0);
    expect(fit.score).toBeGreaterThan(fit.before);
  });

  it("leaves well alone what is already aligned, and doesn't mistake another picture for the same one", () => {
    const same = refineSimilarity(luma(sharp), luma(leftSharp), id);
    expect(Math.abs(same.similarity.tx)).toBeLessThan(0.15);
    expect(Math.abs(scaleOf(same.similarity) - 1)).toBeLessThan(0.002);
    expect(same.before).toBeGreaterThan(0.8);
    const other = refineSimilarity(luma(sharp), luma(scene(W, H, 99)), id);
    expect(other.score).toBeLessThan(0.5);
  });

  it("places frames that share too few features to be matched", async () => {
    // Half of each frame is out of focus, the other half of the other: features alone give up on so small a picture.
    const a = focused(sharp, (x) => (x < W / 2 ? 1 : 0));
    const b = focused(breathing(1.02, 2, 0), (x) => (x < W / 2 ? 0 : 1));
    const { transforms, unaligned } = await alignFrames([a, b]);
    expect(unaligned).toEqual([]);
    expect(scaleOf(transforms[1])).toBeCloseTo(1 / 1.02, 2);
    // A frame of something else is still left where it is, and named.
    expect((await alignFrames([sharp, scene(W, H, 99)])).unaligned).toEqual([1]);
  });
});
