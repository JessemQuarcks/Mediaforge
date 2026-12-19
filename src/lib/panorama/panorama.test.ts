import { describe, expect, it } from "vitest";
import { detectFeatures, matchFeatures } from "./features";
import { align, backward, forward, matchPairs } from "./align";
import type { Mat3 } from "./geometry";
import { applyH, fitHomography, focalFromHomography, fromCylinder, inv3, mul3, ransacHomography, seededRandom, toCylinder } from "./geometry";
import { flatten, overlapDifference, photo, scene, turned } from "./scenes.test-helpers";
import { cheapestSeam, distanceInside, largestRectangle, solveGains } from "./compose";
import { NO_OVERLAP, TOO_FEW, stitch } from "./index";

const world = scene(1400, 420);
const F = 330;
/** Three photos 0.5 rad apart: about 80° in all, overlapping by a third or so. */
const views = [-0.5, 0, 0.5].map((angle) => turned(world, F, angle));

/* ------------------------------------------------------------------ geometry */

describe("geometry", () => {
  it("fits a homography to exact matches, and through mismatches with RANSAC", () => {
    const H: Mat3 = [1.05, 0.04, 30, -0.03, 0.98, -12, 0.0002, -0.0001, 1];
    const random = seededRandom(3);
    const matches = Array.from({ length: 120 }, (_, i) => {
      const a = { x: random() * 400, y: random() * 300 };
      const b = applyH(H, a.x, a.y)!;
      // One in four is wrong.
      return i % 4 === 0 ? { a, b: { x: random() * 400, y: random() * 300 } } : { a, b };
    });
    const exact = fitHomography(matches.filter((_, i) => i % 4 !== 0))!;
    exact.forEach((v, k) => expect(v).toBeCloseTo(H[k], 4));
    const fit = ransacHomography(matches, 1.5)!;
    expect(fit.inliers.length).toBe(90);
    const p = applyH(fit.H, 200, 150)!;
    const q = applyH(H, 200, 150)!;
    expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThan(0.05);
  });

  it("reads the focal length off a camera turned on the spot", () => {
    const f = 500;
    const t = 0.3;
    // K R K⁻¹ for a turn of t about the vertical axis, points from the centre.
    const K: Mat3 = [f, 0, 0, 0, f, 0, 0, 0, 1];
    const R: Mat3 = [Math.cos(t), 0, Math.sin(t), 0, 1, 0, -Math.sin(t), 0, Math.cos(t)];
    const H = mul3(mul3(K, R), inv3(K)!);
    expect(focalFromHomography(H)).toBeCloseTo(f, 0);
    // A camera that only slid gives no answer.
    expect(focalFromHomography([1, 0, 40, 0, 1, 0, 0, 0, 1])).toBeNull();
  });

  it("goes round the cylinder and back", () => {
    const p = toCylinder(250, 40, 150, 110, 300);
    const q = fromCylinder(p.x, p.y, 150, 110, 300)!;
    expect(q.x).toBeCloseTo(250, 9);
    expect(q.y).toBeCloseTo(40, 9);
    expect(fromCylinder(300 * 1.6, 0, 0, 0, 300)).toBeNull();
  });
});

/* ------------------------------------------------------------------ features */

describe("features", () => {
  it("finds the same spots in two overlapping photos", () => {
    const a = detectFeatures(views[0]);
    const b = detectFeatures(views[1]);
    expect(a.points.length).toBeGreaterThan(150);
    const matches = matchFeatures(a, b);
    const fit = ransacHomography(matches, 2)!;
    expect(fit.inliers.length).toBeGreaterThan(30);
  });

  it("still matches a photo taken darker and a little turned", () => {
    const a = views[1];
    const tilt = 0.08;
    const b = photo(world, 300, 220, (x, y) => {
      const dx = x - 150;
      const dy = y - 110;
      const rx = dx * Math.cos(tilt) - dy * Math.sin(tilt);
      const ry = dx * Math.sin(tilt) + dy * Math.cos(tilt);
      const theta = 0.25 + Math.atan2(rx, F);
      return { x: world.width / 2 + theta * F, y: world.height / 2 + (ry * F) / Math.hypot(rx, F) };
    }, [0.7, 0.7, 0.7]);
    const fit = ransacHomography(matchFeatures(detectFeatures(a), detectFeatures(b)), 2.5)!;
    expect(fit.inliers.length).toBeGreaterThan(25);
  });
});

/* ------------------------------------------------------------------ alignment */

describe("alignment", () => {
  const features = views.map((v) => detectFeatures(v));
  const sizes = views.map((v) => ({ width: v.width, height: v.height }));
  const pairs = matchPairs(features, sizes);

  it("pairs the neighbours (and the ends, which don't overlap, not at all)", () => {
    expect(pairs.map((p) => [p.i, p.j])).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  it("wraps the photos round a cylinder of about the right radius, lined up to within a pixel", () => {
    const a = align(features, sizes, "cylindrical", pairs)!;
    expect(a.layout).toBe("cylindrical");
    expect(a.focal! / F).toBeGreaterThan(0.85);
    expect(a.focal! / F).toBeLessThan(1.18);
    // Points two photos share land on the same spot.
    for (const p of pairs) {
      const wi = a.warps[a.members.indexOf(p.i)];
      const wj = a.warps[a.members.indexOf(p.j)];
      const errors = p.inliers.map((m) => {
        const u = forward(wi, m.a.x, m.a.y)!;
        const v = forward(wj, m.b.x, m.b.y)!;
        return Math.hypot(u.x - v.x, u.y - v.y);
      });
      errors.sort((x, y) => x - y);
      expect(errors[Math.floor(errors.length / 2)]).toBeLessThan(1);
    }
    // And the warp goes back where it came from.
    const back = backward(a.warps[0], ...(Object.values(forward(a.warps[0], 40, 70)!) as [number, number]))!;
    expect(back.x).toBeCloseTo(40, 6);
    expect(back.y).toBeCloseTo(70, 6);
    // Relative placement matches the true turn of 0.5 rad between neighbours (in the reference's units).
    const c0 = forward(a.warps[0], 150, 110)!;
    const c1 = forward(a.warps[1], 150, 110)!;
    expect(Math.abs(c1.x - c0.x) / a.focal!).toBeCloseTo(0.5, 1);
  });

  it("draws them on the middle photo's plane in Perspective, straight lines straight", () => {
    const a = align(features, sizes, "perspective", pairs)!;
    expect(a.layout).toBe("perspective");
    expect(a.warps[a.members.indexOf(1)]).toEqual({ kind: "homography", H: [1, 0, 0, 0, 1, 0, 0, 0, 1] });
    // The true homography of a camera turned 0.5 rad, between photo 0 and the middle one.
    const K: Mat3 = [F, 0, 150, 0, F, 110, 0, 0, 1];
    const t = -0.5;
    const R: Mat3 = [Math.cos(t), 0, Math.sin(t), 0, 1, 0, -Math.sin(t), 0, Math.cos(t)];
    const H = mul3(mul3(K, R), inv3(K)!);
    const w0 = a.warps[a.members.indexOf(0)];
    for (const [x, y] of [
      [200, 60],
      [280, 180],
      [250, 110],
    ]) {
      const got = forward(w0, x, y)!;
      const want = applyH(H, x, y)!;
      expect(Math.hypot(got.x - want.x, got.y - want.y)).toBeLessThan(3);
    }
  });

  it("picks the plane for a narrow panorama and the cylinder for a wide one", () => {
    // Two photos: about 77° across.
    expect(align(features.slice(0, 2), sizes.slice(0, 2), "auto")!.layout).toBe("perspective");
    const wide = [-1.2, -0.6, 0, 0.6, 1.2].map((angle) => turned(scene(2400, 420, 11), 240, angle));
    const wf = wide.map((v) => detectFeatures(v));
    const a = align(wf, wide.map((v) => ({ width: v.width, height: v.height })), "auto")!;
    expect(a.members).toEqual([0, 1, 2, 3, 4]);
    expect(a.layout).toBe("cylindrical");
  });

  it("moves without turning or stretching in Reposition", () => {
    // Three scans of a flat original, 180 px apart.
    const flat = scene(700, 260, 5);
    const scans = [0, 180, 360].map((dx) => photo(flat, 300, 240, (x, y) => ({ x: x + dx, y: y + 10 })));
    const f = scans.map((s) => detectFeatures(s));
    const a = align(f, scans.map((s) => ({ width: s.width, height: s.height })), "reposition")!;
    expect(a.layout).toBe("reposition");
    const t = a.warps.map((w) => (w.kind === "translate" ? [w.tx, w.ty] : null));
    const ref = t[a.members.indexOf(1)]!;
    expect(t[0]![0] - ref[0]).toBeCloseTo(-180, 0);
    expect(t[2]![0] - ref[0]).toBeCloseTo(180, 0);
    expect(Math.abs(t[2]![1] - ref[1])).toBeLessThan(0.5);
  });

  it("leaves out a photo that overlaps nothing, and gives up when nothing overlaps", () => {
    const stray = scene(300, 220, 99);
    const all = [...views, stray];
    const f = all.map((v) => detectFeatures(v));
    const s = all.map((v) => ({ width: v.width, height: v.height }));
    const a = align(f, s, "auto")!;
    expect(a.members).toEqual([0, 1, 2]);
    expect(a.dropped).toEqual([3]);
    expect(align([f[0], f[3]], [s[0], s[3]], "auto")).toBeNull();
  });
});

/* ------------------------------------------------------------------ putting them together */

describe("compositing", () => {
  it("finds the largest filled rectangle", () => {
    // prettier-ignore
    const mask = Uint8Array.from([
      0, 1, 1, 0, 0,
      1, 1, 1, 1, 0,
      1, 1, 1, 1, 1,
      0, 1, 1, 1, 1,
    ]);
    expect(largestRectangle(mask, 5, 4)).toEqual({ x: 1, y: 1, width: 3, height: 3 });
    expect(largestRectangle(new Uint8Array(6), 3, 2)).toBeNull();
  });

  it("measures how deep inside a region each cell is", () => {
    const mask = new Uint8Array(7 * 7).fill(1);
    const d = distanceInside(mask, 7, 7);
    expect(d[3 * 7 + 3]).toBeGreaterThan(d[1 * 7 + 1]);
    expect(d[0]).toBeCloseTo(1, 5);
  });

  it("runs a seam along the cheapest way through", () => {
    // A bright wall everywhere but one column, which the seam must take; it may step sideways one at a time.
    const w = 7;
    const h = 5;
    const cost = new Float32Array(w * h).fill(100);
    const path = [1, 2, 3, 3, 4];
    path.forEach((x, y) => (cost[y * w + x] = 1));
    const seam = cheapestSeam(cost, new Uint8Array(w * h).fill(1), w, h, true);
    expect([...seam]).toEqual(path);
    // Horizontal, and broken where nothing is allowed.
    const allowed = new Uint8Array(w * h).fill(1);
    for (let y = 0; y < h; y += 1) allowed[y * w + 3] = 0;
    const across = cheapestSeam(new Float32Array(w * h).fill(1), allowed, w, h, false);
    expect(across[3]).toBe(-1);
    expect(across[2]).toBeGreaterThanOrEqual(0);
  });

  it("gives a darker photo more gain and a brighter one less", () => {
    const g = solveGains(
      [
        [0, 120],
        [90, 0],
      ],
      [
        [0, 1000],
        [1000, 0],
      ]
    );
    expect(g[0]).toBeLessThan(1);
    expect(g[1]).toBeGreaterThan(1);
    expect(Math.abs(g[0] * 120 - g[1] * 90)).toBeLessThan(3);
  });
});

describe("stitch", () => {
  it("makes a layer per photo, lined up, evened out and blended through masks that add up", async () => {
    // The right-hand photo was taken a stop darker and a little warmer.
    const shots = [turned(world, F, -0.5), turned(world, F, 0), turned(world, F, 0.5, 300, 220, [0.55, 0.5, 0.45])];
    const result = await stitch({ photos: shots, layout: "cylindrical", blend: true, tones: true, crop: true, maxSide: 4000 });
    expect(result.layout).toBe("cylindrical");
    expect(result.layers.map((l) => l.index)).toEqual([0, 1, 2]);
    expect(result.cropped).toBe(true);
    // Brought up against the others (the panorama as a whole keeps its exposure), and blue most: it was warmer.
    const relative = result.gains[2].map((g, c) => g / result.gains[1][c]);
    expect(relative.every((r) => r > 1.6)).toBe(true);
    expect(relative[2]).toBeGreaterThan(relative[0]);

    // Lined up and evened out: where two photos overlap they look alike.
    const ab = overlapDifference(result, 0, 1);
    const bc = overlapDifference(result, 1, 2);
    expect(ab.count).toBeGreaterThan(1000);
    expect(bc.count).toBeGreaterThan(1000);
    expect(ab.diff).toBeLessThan(7);
    expect(bc.diff).toBeLessThan(9);

    // Every layer has a mask the size of its part of the grid, and together they cover the crop with no holes.
    for (const layer of result.layers) {
      expect(layer.mask).not.toBeNull();
      expect(layer.mask!.width).toBeLessThanOrEqual(layer.img.width);
    }
    const flat = flatten(result);
    let holes = 0;
    for (let i = 0; i < flat.alpha.length; i += 1) if (flat.alpha[i] < 0.98) holes += 1;
    expect(holes / flat.alpha.length).toBeLessThan(0.002);
    // The bottom layer's mask is solid where it alone shows.
    expect(result.layers[0].mask!.data[Math.floor(result.layers[0].mask!.height / 2) * result.layers[0].mask!.width + 2]).toBe(255);
  });

  it("shows the exposure step without tone matching, and none with it", async () => {
    const shots = [turned(world, F, -0.25), turned(world, F, 0.25, 300, 220, [0.6, 0.6, 0.6])];
    const raw = await stitch({ photos: shots, layout: "cylindrical", blend: true, tones: false, crop: true, maxSide: 4000 });
    const fixed = await stitch({ photos: shots, layout: "cylindrical", blend: true, tones: true, crop: true, maxSide: 4000 });
    expect(overlapDifference(raw, 0, 1).diff).toBeGreaterThan(25);
    expect(overlapDifference(fixed, 0, 1).diff).toBeLessThan(7);
  });

  it("leaves empty corners uncropped, and stacks without masks when not blending", async () => {
    const shots = [turned(world, F, -0.25), turned(world, F, 0.25)];
    const result = await stitch({ photos: shots, layout: "perspective", blend: false, tones: false, crop: false, maxSide: 4000 });
    expect(result.layout).toBe("perspective");
    expect(result.cropped).toBe(false);
    expect(result.layers.every((l) => l.mask === null)).toBe(true);
    const flat = flatten(result);
    // A perspective panorama of two photos is a bow tie: its corners are empty.
    expect(flat.alpha[0]).toBe(0);
    expect(flat.alpha[flat.alpha.length - 1]).toBe(0);
  });

  it("keeps to the size it is given", async () => {
    const result = await stitch({ photos: views.slice(0, 2), layout: "auto", blend: true, tones: true, crop: true, maxSide: 200 });
    expect(Math.max(result.width, result.height)).toBeLessThanOrEqual(200 + 1);
    for (const l of result.layers) {
      expect(l.x + l.img.width).toBeLessThanOrEqual(result.width);
      expect(l.y + l.img.height).toBeLessThanOrEqual(result.height);
    }
  });

  it("says why it can't", async () => {
    await expect(stitch({ photos: [views[0]], layout: "auto", blend: true, tones: true, crop: true, maxSide: 4000 })).rejects.toThrow(TOO_FEW);
    await expect(stitch({ photos: [views[0], scene(300, 220, 42)], layout: "auto", blend: true, tones: true, crop: true, maxSide: 4000 })).rejects.toThrow(NO_OVERLAP);
  });
});
