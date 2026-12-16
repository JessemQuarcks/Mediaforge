import { describe, expect, it } from "vitest";
import type { FilterSettings } from "../../types";
import type { Pixels } from "./noise";
import { prng, reduceNoise } from "./noise";
import { discBlurPlane, localExtreme, motionBlurPlane, smartSharpen } from "./sharpen";
import type { SmartSharpenOptions } from "./sharpen";
import { defaultSettings, FILTER_DEFS, FILTER_GROUPS, settingsSummary } from "./index";
import { applyFilter } from "./stack";
import { normalizeFilterSettings } from "../storage";

const flat = (w: number, h: number, rgba: [number, number, number, number]): Pixels => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) data.set(rgba, i * 4);
  return { width: w, height: h, data };
};
const px = (img: Pixels, x: number, y: number) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

/** Dark on the left half, light on the right: one vertical edge. */
const edge = (w = 24, h = 8, lo = 80, hi = 170): Pixels => {
  const img = flat(w, h, [lo, lo, lo, 255]);
  for (let y = 0; y < h; y += 1) for (let x = w / 2; x < w; x += 1) img.data.set([hi, hi, hi, 255], (y * w + x) * 4);
  return img;
};

const opts = (patch: Partial<SmartSharpenOptions> = {}): SmartSharpenOptions => {
  const { kind: _k, ...d } = defaultSettings("smartSharpen") as Extract<FilterSettings, { kind: "smartSharpen" }>;
  void _k;
  return { ...d, reduceNoise: 0, ...patch };
};

describe("Smart Sharpen", () => {
  it("raises edge contrast: a dark rim on the dark side, a light one on the light side", () => {
    const out = smartSharpen(edge(), opts());
    expect(px(out, 11, 4)[0]).toBeLessThan(80);
    expect(px(out, 12, 4)[0]).toBeGreaterThan(170);
    // Away from the edge nothing changes.
    expect(px(out, 2, 4)).toEqual([80, 80, 80, 255]);
    expect(px(out, 21, 4)).toEqual([170, 170, 170, 255]);
  });

  it("sharpens more with more Amount, and wider with more Radius", () => {
    const rim = (o: Partial<SmartSharpenOptions>, x = 16) => px(smartSharpen(edge(32), opts({ remove: "gaussian", ...o })), x, 4)[0];
    expect(rim({ amount: 300 })).toBeGreaterThan(rim({ amount: 100 }));
    // Three pixels in from the edge, only a wide radius reaches.
    expect(rim({ radius: 4 }, 19)).toBeGreaterThan(170);
    expect(rim({ radius: 0.5 }, 19)).toBe(170);
  });

  it("Reduce Light Halos holds the bright rim back, and leaves the dark one", () => {
    const plain = smartSharpen(edge(), opts({ amount: 300 }));
    const held = smartSharpen(edge(), opts({ amount: 300, lightHalos: 100 }));
    // No brighter than the brightest neighbour…
    expect(px(held, 12, 4)[0]).toBe(170);
    // …while the dark side is sharpened as before.
    expect(px(held, 11, 4)[0]).toBe(px(plain, 11, 4)[0]);
    const half = smartSharpen(edge(), opts({ amount: 300, lightHalos: 50 }));
    expect(px(half, 12, 4)[0]).toBeGreaterThan(170);
    expect(px(half, 12, 4)[0]).toBeLessThan(px(plain, 12, 4)[0]);
  });

  it("Reduce Dark Halos holds the dark rim back, and leaves the light one", () => {
    const plain = smartSharpen(edge(), opts({ amount: 300 }));
    const held = smartSharpen(edge(), opts({ amount: 300, darkHalos: 100 }));
    expect(px(held, 11, 4)[0]).toBe(80);
    expect(px(held, 12, 4)[0]).toBe(px(plain, 12, 4)[0]);
  });

  it("Reduce Noise leaves faint grain alone but still sharpens edges", () => {
    const img = flat(24, 24, [128, 128, 128, 255]);
    const r = prng(5);
    for (let i = 0; i < 24 * 24; i += 1) img.data.fill(128 + Math.round((r() * 2 - 1) * 3), i * 4, i * 4 + 3);
    const spread = (p: Pixels) => {
      let lo = 255;
      let hi = 0;
      for (let i = 0; i < p.width * p.height; i += 1) {
        lo = Math.min(lo, p.data[i * 4]);
        hi = Math.max(hi, p.data[i * 4]);
      }
      return hi - lo;
    };
    expect(spread(smartSharpen(img, opts({ amount: 300 })))).toBeGreaterThan(spread(img));
    expect(spread(smartSharpen(img, opts({ amount: 300, reduceNoise: 100 })))).toBe(spread(img));
    expect(px(smartSharpen(edge(), opts({ reduceNoise: 100 })), 12, 4)[0]).toBeGreaterThan(170);
  });

  it("sharpens luminance only: colours keep their balance", () => {
    const img = edge();
    for (let y = 0; y < 8; y += 1) for (let x = 12; x < 24; x += 1) img.data.set([200, 150, 100, 255], (y * 24 + x) * 4);
    const [r, g, b] = px(smartSharpen(img, opts()), 12, 4);
    // The same amount went into each channel.
    expect(r - 200).toBe(g - 150);
    expect(g - 150).toBe(b - 100);
  });

  it("Shadows ▸ Fade Amount sharpens the dark tones less", () => {
    const img = edge(24, 8, 10, 60);
    const plain = smartSharpen(img, opts({ amount: 300 }));
    const faded = smartSharpen(img, opts({ amount: 300, shadows: { fade: 100, tonalWidth: 100, radius: 1 } }));
    expect(Math.abs(px(faded, 12, 4)[0] - 60)).toBeLessThan(Math.abs(px(plain, 12, 4)[0] - 60));
    // A highlight fade doesn't touch shadows this deep.
    const hi = smartSharpen(img, opts({ amount: 300, highlights: { fade: 100, tonalWidth: 20, radius: 1 } }));
    expect(px(hi, 12, 4)).toEqual(px(plain, 12, 4));
  });

  it("leaves see-through pixels as they are, and draws no dark rim round what is on the layer", () => {
    const img = flat(16, 8, [0, 0, 0, 0]);
    for (let y = 0; y < 8; y += 1) for (let x = 8; x < 16; x += 1) img.data.set([150, 150, 150, 255], (y * 16 + x) * 4);
    const out = smartSharpen(img, opts({ amount: 500 }));
    expect(px(out, 4, 4)).toEqual([0, 0, 0, 0]);
    expect(px(out, 8, 4)).toEqual([150, 150, 150, 255]);
  });

  it("removes each kind of blur", () => {
    for (const remove of ["gaussian", "lens", "motion"] as const) {
      expect(px(smartSharpen(edge(), opts({ remove })), 12, 4)[0]).toBeGreaterThan(170);
    }
    // A vertical motion blur along a vertical edge has nothing to undo.
    expect(px(smartSharpen(edge(), opts({ remove: "motion", angle: 90, radius: 3 })), 12, 4)[0]).toBe(170);
  });

  it("works over the same distance on a higher-resolution layer", () => {
    const lo = smartSharpen(edge(32), opts({ remove: "gaussian", radius: 2 }));
    const hi = smartSharpen(edge(64), opts({ remove: "gaussian", radius: 2, scale: 2 }));
    // Two document pixels in: four buffer pixels at twice the resolution.
    expect(Math.abs(px(hi, 36, 4)[0] - px(lo, 18, 4)[0])).toBeLessThan(6);
  });
});

describe("Smart Sharpen's building blocks", () => {
  const ones = (n: number) => new Float32Array(n).fill(1);

  it("a disc blur averages over the disc, small or large", () => {
    const W = 21;
    const plane = new Float32Array(W * W);
    plane[10 * W + 10] = 100;
    const small = discBlurPlane(plane, ones(W * W), W, W, 1);
    expect(small[10 * W + 10]).toBeLessThan(100);
    expect(small[10 * W + 11]).toBeGreaterThan(0);
    const large = discBlurPlane(plane, ones(W * W), W, W, 5);
    expect(large[10 * W + 15]).toBeGreaterThan(0);
    expect(large[10 * W + 16]).toBe(0);
    // The diagonal at distance 5·√2 is outside the disc.
    expect(large[14 * W + 14]).toBe(0);
  });

  it("a motion blur spreads along its angle only", () => {
    const W = 11;
    const plane = new Float32Array(W * W);
    plane[5 * W + 5] = 90;
    const out = motionBlurPlane(plane, ones(W * W), W, W, 2, 0);
    expect(out[5 * W + 7]).toBeGreaterThan(0);
    expect(out[7 * W + 5]).toBe(0);
  });

  it("finds the largest and smallest values nearby, skipping see-through pixels", () => {
    const plane = Float32Array.from([5, 1, 9, 3, 7]);
    const weight = Float32Array.from([1, 1, 0, 1, 1]);
    expect(Array.from(localExtreme(plane, weight, 5, 1, 1, true))).toEqual([5, 5, 3, 7, 7]);
    expect(Array.from(localExtreme(plane, weight, 5, 1, 1, false))).toEqual([1, 1, 1, 3, 3]);
  });
});

describe("Smart Sharpen in the catalogue", () => {
  it("is Filter ▸ Sharpen ▸ Smart Sharpen…, with Photoshop's factory settings and the halos off", () => {
    expect(FILTER_GROUPS.map((g) => g.group)).toContain("sharpen");
    expect(FILTER_DEFS.filter((d) => d.group === "sharpen").map((d) => [d.label, d.hasDialog])).toEqual([["Smart Sharpen", true]]);
    expect(defaultSettings("smartSharpen")).toMatchObject({ amount: 200, radius: 1, reduceNoise: 10, remove: "lens", lightHalos: 0, darkHalos: 0 });
  });

  it("summarises its settings, with the halos when they are on", () => {
    const s = defaultSettings("smartSharpen") as Extract<FilterSettings, { kind: "smartSharpen" }>;
    expect(settingsSummary(s)).toBe("200 % · 1 px · Noise 10 % · Lens Blur");
    expect(settingsSummary({ ...s, lightHalos: 60, darkHalos: 20 })).toBe("200 % · 1 px · Noise 10 % · Lens Blur · Halos light 60 % / dark 20 %");
  });

  it("runs through the filter stack, at the layer's resolution", () => {
    const s = defaultSettings("smartSharpen");
    expect(px(applyFilter(edge(), s, 1), 12, 4)[0]).toBeGreaterThan(170);
  });

  it("is read back checked from a saved project", () => {
    expect(normalizeFilterSettings({ kind: "smartSharpen", amount: 9000, radius: 0.04, remove: "sideways", lightHalos: 150, shadows: { fade: 40 } })).toEqual({
      kind: "smartSharpen",
      amount: 500,
      radius: 0.1,
      reduceNoise: 10,
      remove: "lens",
      angle: 0,
      lightHalos: 100,
      darkHalos: 0,
      shadows: { fade: 40, tonalWidth: 50, radius: 1 },
      highlights: { fade: 0, tonalWidth: 50, radius: 1 },
    });
  });
});

describe("Reduce Noise's luminance slider", () => {
  it("takes tenths of Strength, so the slider moves in whole percent; old whole-number saves read the same", () => {
    expect(normalizeFilterSettings({ kind: "reduceNoise", strength: 6 })).toMatchObject({ strength: 6 });
    expect(normalizeFilterSettings({ kind: "reduceNoise", strength: 4.37 })).toMatchObject({ strength: 4.4 });
  });

  it("smooths in between whole steps", () => {
    const r = prng(9);
    const img = flat(24, 24, [128, 128, 128, 255]);
    for (let i = 0; i < 24 * 24; i += 1) img.data.fill(128 + Math.round((r() * 2 - 1) * 30), i * 4, i * 4 + 3);
    const base = { preserveDetails: 0, reduceColorNoise: 0, sharpenDetails: 0, removeJpegArtifact: false };
    const dev = (p: Pixels) => {
      let s = 0;
      for (let i = 0; i < p.width * p.height; i += 1) s += Math.abs(p.data[i * 4] - 128);
      return s;
    };
    const a = dev(reduceNoise(img, { ...base, strength: 3 }));
    const b = dev(reduceNoise(img, { ...base, strength: 3.5 }));
    const c = dev(reduceNoise(img, { ...base, strength: 4 }));
    expect(b).toBeLessThan(a);
    expect(b).toBeGreaterThan(c);
  });

  it("is named for what it reduces in the summary", () => {
    expect(settingsSummary(defaultSettings("reduceNoise"))).toBe("Luminance 60 % · Preserve 60 % · Colour 45 % · Sharpen 25 %");
  });
});
