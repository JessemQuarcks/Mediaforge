import { describe, expect, it } from "vitest";
import type { StyleTransferSettings } from "../../types";
import type { Pixels } from "../filters/noise";
import { applyFilter, applyFilterStack, prepareFilterStack } from "../filters/stack";
import { defaultSettings, filterDef, filterLabel, settingsSummary } from "../filters";
import { normalizeFilterSettings } from "../storage";
import { analyseStyle, boxPlane, calmPlane, colourStats, eigenSym3, luma, mapSym3, mul3, paletteOf, seamless } from "./model";
import { bandGains, colourTransfer, keepColours, stylizeBuiltIn } from "./engine";
import { PRESET_PX, STYLE_PRESETS, isStylePreset, presetReference } from "./presets";
import { applyRender, registerStylePicture, styleModel, styleTransfer, usesRender } from "./render";
import {
  SAME_PICTURE,
  defaultStyleTransfer,
  normalizeStyleTransfer,
  pictureSignature,
  referenceKey,
  renderFade,
  renderFits,
  signatureDistance,
  styleKey,
  styleTransferLabel,
  withPreset,
} from "./settings";

/* ---------- pictures to work on ---------- */

const noise = (x: number, y: number, seed = 0) => {
  let h = (x * 374761393 + y * 668265263 + seed * 1013) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

/** A "photo": blue sky over textured green, with a red box — and, optionally, a transparent corner. */
const photo = (w = 160, h = 120, cutCorner = false): Pixels => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const n = noise(x, y) * 60;
    let c = y < h * 0.55 ? [90 + (y / h) * 120, 140 + (y / h) * 90, 225] : [60 + n, 120 + n, 50 + n * 0.4];
    if (x > w * 0.6 && x < w * 0.8 && y > h * 0.35 && y < h * 0.8) c = [205, 45, 50];
    const a = cutCorner && x < w * 0.25 && y < h * 0.25 ? 0 : 255;
    data.set([c[0], c[1], c[2], a], (y * w + x) * 4);
  }
  return { width: w, height: h, data };
};

const flat = (w: number, h: number, rgb: [number, number, number]): Pixels => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) data.set([...rgb, 255], i * 4);
  return { width: w, height: h, data };
};

const meanDiff = (a: Pixels, b: Pixels) => {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i + 3] === 0) continue;
    sum += Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    n += 3;
  }
  return sum / Math.max(1, n);
};

const meanColour = (p: Pixels) => colourStats(p).mean.map((v) => v * 255);
const saturation = (p: Pixels) => {
  let s = 0;
  for (let i = 0; i < p.data.length; i += 4) s += Math.max(p.data[i], p.data[i + 1], p.data[i + 2]) - Math.min(p.data[i], p.data[i + 1], p.data[i + 2]);
  return s / (p.data.length / 4);
};
const fineDetail = (p: Pixels) => {
  let s = 0;
  for (let y = 0; y < p.height; y += 1) for (let x = 1; x < p.width; x += 1) {
    const i = (y * p.width + x) * 4;
    s += Math.abs(luma(p.data[i], p.data[i + 1], p.data[i + 2]) - luma(p.data[i - 4], p.data[i - 3], p.data[i - 2]));
  }
  return s / (p.width * p.height);
};

const OPTS = { strength: 1, texture: 0, simplify: 0, scale: 1, preserveColor: false, seed: 1 };
const settings = (patch: Partial<StyleTransferSettings> = {}): StyleTransferSettings => ({ ...defaultStyleTransfer(7), ...patch });

describe("the maths underneath", () => {
  it("takes a symmetric matrix apart and puts it back", () => {
    const m = [4, 1, 0.5, 1, 3, 0.2, 0.5, 0.2, 2];
    const { values, v } = eigenSym3(m);
    expect([...values].sort()).toEqual([...values].sort());
    const back = mapSym3(m, (e) => e);
    back.forEach((x, i) => expect(x).toBeCloseTo(m[i], 9));
    // Eigenvectors are orthonormal.
    for (let a = 0; a < 3; a += 1) for (let b = 0; b < 3; b += 1) {
      const dot = v[a] * v[b] + v[3 + a] * v[3 + b] + v[6 + a] * v[6 + b];
      expect(dot).toBeCloseTo(a === b ? 1 : 0, 9);
    }
    // A square root, squared, is the matrix.
    const root = mapSym3(m, Math.sqrt);
    mul3(root, root).forEach((x, i) => expect(x).toBeCloseTo(m[i], 9));
  });

  it("blurs with a box exactly, edges repeated", () => {
    const w = 23;
    const h = 17;
    const r = 3;
    const src = Float32Array.from({ length: w * h }, (_, i) => Math.sin(i * 1.7) * 0.5 + 0.5);
    const got = boxPlane(src, w, h, r);
    let worst = 0;
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      let s = 0;
      for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) s += src[Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))];
      worst = Math.max(worst, Math.abs(s / 49 - got[y * w + x]));
    }
    expect(worst).toBeLessThan(1e-5);
    expect(boxPlane(src, w, h, 0)).toBe(src);
  });

  it("calms texture away and keeps an edge where it is", () => {
    const w = 60;
    const h = 20;
    // A step at x = 30, with noise on both sides.
    const src = Float32Array.from({ length: w * h }, (_, i) => (i % w < 30 ? 0.2 : 0.8) + (noise(i % w, Math.floor(i / w)) - 0.5) * 0.1);
    const calm = calmPlane(src, w, h, 3);
    const at = (x: number) => calm[10 * w + x];
    expect(Math.abs(at(27) - 0.2)).toBeLessThan(0.03);
    expect(Math.abs(at(32) - 0.8)).toBeLessThan(0.03);
    // A plain blur would have smeared the step across these.
    expect(Math.abs(boxPlane(src, w, h, 3)[10 * w + 29] - 0.2)).toBeGreaterThan(0.1);
  });
});

describe("a surface that repeats", () => {
  it("runs on from its last column and row into its first, without a seam", () => {
    const w = 80;
    const h = 60;
    // Smooth, and not periodic over the plane: left as it is, it would jump where it repeats.
    const src = Float32Array.from({ length: w * h }, (_, i) => Math.sin((i % w) / 9) + Math.cos(Math.floor(i / w) / 7));
    const jumpOf = (p: Float32Array, pw: number, ph: number) => {
      let across = 0;
      let down = 0;
      for (let y = 0; y < ph; y += 1) across = Math.max(across, Math.abs(p[y * pw + pw - 1] - p[y * pw]));
      for (let x = 0; x < pw; x += 1) down = Math.max(down, Math.abs(p[(ph - 1) * pw + x] - p[x]));
      return Math.max(across, down);
    };
    expect(jumpOf(src, w, h)).toBeGreaterThan(1);
    const t = seamless(src, w, h);
    expect([t.width, t.height]).toEqual([68, 51]);
    // Across the join it changes no more than it does from one pixel to the next anywhere else.
    expect(jumpOf(t.data, t.width, t.height)).toBeLessThan(0.3);
    // Away from the band it is the plane itself.
    expect(t.data[30 * t.width + 40]).toBe(src[30 * w + 40]);
  });

  it("is what a reference's surface is kept as", () => {
    const m = analyseStyle(presetReference("oilPaint"));
    expect(m.tileWidth).toBeLessThan(PRESET_PX);
    expect(m.tile.length).toBe(m.tileWidth * m.tileHeight);
  });
});

describe("moving a picture's colours onto a reference's", () => {
  it("matches the reference's mean and covariance exactly", () => {
    const content = colourStats(photo());
    const style = colourStats(presetReference("oilPaint"));
    const map = colourTransfer(content, style, 100);
    // Σ' = A Σc Aᵀ is the style's (A is symmetric).
    const got = mul3(mul3(map.m, content.cov.map((v, i) => (i % 4 === 0 ? v + 4e-4 : v))), map.m);
    got.forEach((x, i) => expect(x).toBeCloseTo(style.cov[i] + (i % 4 === 0 ? 1e-5 : 0), 5));
    expect(map.to).toEqual(style.mean);
    expect(map.from).toEqual(content.mean);
  });

  it("gives the picture the reference's colours, and leaves an identical one alone", () => {
    const img = photo();
    const model = analyseStyle(presetReference("oilPaint"));
    const out = stylizeBuiltIn(img, { ...model, flatness: 0, bands: analyseStyle(img).bands }, OPTS);
    const want = model.mean.map((v) => v * 255);
    meanColour(out).forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(6));
    // Restyled after itself: the colours stay where they are.
    const self = analyseStyle(img);
    expect(meanDiff(stylizeBuiltIn(img, { ...self, flatness: 0 }, OPTS), img)).toBeLessThan(2.5);
  });

  it("doesn't blow up a picture of one colour", () => {
    const out = stylizeBuiltIn(flat(40, 30, [120, 120, 120]), analyseStyle(presetReference("popPoster")), { ...OPTS, texture: 0.5 });
    for (const v of out.data) expect(Number.isFinite(v)).toBe(true);
    expect(out.data[3]).toBe(255);
  });
});

describe("the built-in engine", () => {
  const img = photo();
  const oil = analyseStyle(presetReference("oilPaint"));

  it("returns the picture itself at strength 0", () => {
    expect(stylizeBuiltIn(img, oil, { ...OPTS, strength: 0, texture: 1, simplify: 1 })).toBe(img);
  });

  it("pushes further as strength rises", () => {
    const d = [0.2, 0.5, 0.8, 1].map((strength) => meanDiff(stylizeBuiltIn(img, oil, { ...OPTS, strength, texture: 0.7, simplify: 0.7 }), img));
    expect(d[0]).toBeGreaterThan(1);
    for (let i = 1; i < d.length; i += 1) expect(d[i]).toBeGreaterThan(d[i - 1]);
  });

  it("keeps the size and the transparency", () => {
    const cut = photo(160, 120, true);
    const out = stylizeBuiltIn(cut, oil, { ...OPTS, texture: 1, simplify: 1 });
    expect([out.width, out.height]).toEqual([160, 120]);
    for (let i = 3; i < out.data.length; i += 4) expect(out.data[i]).toBe(cut.data[i]);
    // Nothing is painted into the transparent corner.
    expect([...out.data.slice(0, 4)]).toEqual([0, 0, 0, 0]);
  });

  it("simplifies detail into still areas, and keeps the edges", () => {
    const self = { ...analyseStyle(img), flatness: 0 };
    const plain = stylizeBuiltIn(img, self, { ...OPTS, simplify: 0 });
    const simple = stylizeBuiltIn(img, self, { ...OPTS, simplify: 1 });
    expect(fineDetail(simple)).toBeLessThan(fineDetail(plain) * 0.6);
    // The red box is still red inside, and the grass beside it still green.
    const at = (p: Pixels, x: number, y: number) => [...p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3)];
    const box = at(simple, 112, 70);
    expect(box[0]).toBeGreaterThan(box[1] + 80);
    const grass = at(simple, 40, 100);
    expect(grass[1]).toBeGreaterThan(grass[0]);
  });

  it("lays the reference's surface on, more with Texture and larger with Mark size", () => {
    const linen = analyseStyle(presetReference("linenCanvas"));
    const grey = flat(200, 150, [128, 128, 128]);
    const o = { ...OPTS, preserveColor: true };
    const none = stylizeBuiltIn(grey, linen, { ...o, texture: 0 });
    const some = stylizeBuiltIn(grey, linen, { ...o, texture: 0.4 });
    const full = stylizeBuiltIn(grey, linen, { ...o, texture: 1 });
    expect(fineDetail(none)).toBeLessThan(0.2);
    expect(fineDetail(some)).toBeGreaterThan(fineDetail(none) + 0.5);
    expect(fineDetail(full)).toBeGreaterThan(fineDetail(some) * 1.5);
    // A larger weave changes more slowly from pixel to pixel.
    expect(fineDetail(stylizeBuiltIn(grey, linen, { ...o, texture: 1, scale: 3 }))).toBeLessThan(fineDetail(full) * 0.7);
    // Another seed lays it somewhere else.
    expect(stylizeBuiltIn(grey, linen, { ...o, texture: 1, seed: 9 }).data).not.toEqual(full.data);
  });

  it("keeps the picture's own colours when asked", () => {
    const moved = stylizeBuiltIn(img, oil, { ...OPTS, texture: 0.6 });
    const kept = stylizeBuiltIn(img, oil, { ...OPTS, texture: 0.6, preserveColor: true });
    const a = meanColour(img);
    const drift = (p: Pixels) => meanColour(p).reduce((s, v, i) => s + Math.abs(v - a[i]), 0);
    expect(drift(moved)).toBeGreaterThan(60);
    expect(drift(kept)).toBeLessThan(12);
  });

  it("pulls colours toward a flat reference's palette", () => {
    const poster = analyseStyle(presetReference("popPoster"));
    expect(poster.flatness).toBeGreaterThan(0.8);
    const out = stylizeBuiltIn(img, poster, OPTS);
    // Every pixel ends up near one of the poster's colours.
    let far = 0;
    for (let i = 0; i < out.data.length; i += 4) {
      const d = Math.min(...poster.palette.map((p) => Math.hypot(out.data[i] - p.color[0] * 255, out.data[i + 1] - p.color[1] * 255, out.data[i + 2] - p.color[2] * 255)));
      if (d > 90) far += 1;
    }
    expect(far / (out.data.length / 4)).toBeLessThan(0.12);
  });

  it("is the same every time", () => {
    const o = { ...OPTS, texture: 0.8, simplify: 0.5 };
    expect(stylizeBuiltIn(img, oil, o).data).toEqual(stylizeBuiltIn(img, oil, o).data);
  });

  it("limits how far contrast is scaled", () => {
    expect(bandGains([0.01, 0.01, 0.01], [1, 1, 1], 1)).toEqual([1.3, 1.3, 1.2]);
    expect(bandGains([1, 1, 1], [0.001, 0.001, 0.001], 1)).toEqual([0.4, 0.4, 0.4]);
    expect(bandGains([0.05, 0.05, 0.05], [0.05, 0.05, 0.05], 1)).toEqual([1, 1, 1]);
    expect(bandGains([0, 0.05, 0.05], [1, 1, 1], 0)).toEqual([1, 1, 1]);
  });

  it("puts a picture's colours back on a rendering", () => {
    const result = flat(8, 8, [200, 100, 50]);
    const original = flat(8, 8, [60, 60, 180]);
    const out = keepColours(original, result);
    // The original's hue (blue most), at the rendering's lightness.
    expect(out.data[2]).toBeGreaterThan(out.data[0]);
    expect(luma(out.data[0], out.data[1], out.data[2])).toBeCloseTo(luma(200, 100, 50), 0);
  });
});

describe("the built-in styles", () => {
  it("are painted the same every time, opaque, at their size", () => {
    for (const p of STYLE_PRESETS) {
      const ref = presetReference(p.id);
      expect([ref.width, ref.height]).toEqual([PRESET_PX, PRESET_PX]);
      expect(ref).toBe(presetReference(p.id));
      for (let i = 3; i < ref.data.length; i += 4000) expect(ref.data[i]).toBe(255);
      expect(p.name).toBeTruthy();
      expect(isStylePreset(p.id)).toBe(true);
    }
    expect(new Set(STYLE_PRESETS.map((p) => p.id)).size).toBe(9);
    expect(isStylePreset("vanGogh")).toBe(false);
  });

  it("measure as what their names say", () => {
    const m = (id: Parameters<typeof presetReference>[0]) => analyseStyle(presetReference(id));
    // Ink is all but grey; a poster is its palette; kraft paper is brown; oil is blue and gold.
    expect(saturation(presetReference("inkSketch"))).toBeLessThan(12);
    expect(m("popPoster").flatness).toBeGreaterThan(0.8);
    expect(m("watercolor").flatness).toBeLessThan(0.3);
    const kraft = m("kraftPaper").mean;
    expect(kraft[0]).toBeGreaterThan(kraft[1]);
    expect(kraft[1]).toBeGreaterThan(kraft[2]);
    const oil = m("oilPaint");
    expect(oil.mean[2]).toBeGreaterThan(oil.mean[0]);
    expect(oil.palette.length).toBeGreaterThanOrEqual(4);
    // A surface with marks has more relief than a soft wash.
    const relief = (model: ReturnType<typeof m>) => Math.sqrt(model.tile.reduce((s, v) => s + v * v, 0) / model.tile.length);
    expect(relief(oil)).toBeGreaterThan(relief(m("watercolor")) * 2);
    expect(Math.abs(oil.tile.reduce((s, v) => s + v, 0) / oil.tile.length)).toBeLessThan(1e-4);
  });

  it("find a picture's palette", () => {
    const two = flat(40, 40, [250, 20, 20]);
    for (let i = 0; i < 40 * 20; i += 1) two.data.set([20, 20, 250, 255], i * 4);
    const { palette, flatness } = paletteOf(two, 2);
    expect(flatness).toBe(1);
    expect(palette.map((p) => Math.round(p.weight * 10))).toEqual([5, 5]);
    expect(palette.some((p) => p.color[0] > 0.9 && p.color[2] < 0.2)).toBe(true);
    expect(palette.some((p) => p.color[2] > 0.9 && p.color[0] < 0.2)).toBe(true);
  });
});

describe("settings", () => {
  it("start from the first style, and take a style's own starting values", () => {
    const s = defaultStyleTransfer(3);
    expect(s).toMatchObject({ kind: "styleTransfer", style: { type: "preset", preset: "oilPaint" }, strength: 60, scale: 100, preserveColor: false, seed: 3 });
    const linen = withPreset({ ...s, render: { src: "data:image/png;base64,AA==", width: 1, height: 1, model: "m", strength: 60, styleKey: styleKey(s), signature: "" } }, "linenCanvas");
    expect(linen).toMatchObject({ style: { type: "preset", preset: "linenCanvas" }, preserveColor: true, texture: 100, simplify: 0, strength: 60 });
    // A rendering of another style doesn't come along.
    expect(linen.render).toBeUndefined();
    expect(defaultSettings("styleTransfer").kind).toBe("styleTransfer");
    expect(filterDef("styleTransfer")).toMatchObject({ hasDialog: true, group: "styleTransfer" });
    expect(filterLabel(s)).toBe("Style Transfer");
  });

  it("are named in the Layers panel by style and strength", () => {
    const s = settings({ strength: 45 });
    expect(styleTransferLabel(s)).toBe("Oil paint · 45 %");
    expect(settingsSummary({ ...s, preserveColor: true, style: { type: "reference", name: "brand-sheet", src: "data:image/png;base64,AA==" } })).toBe("brand-sheet · 45 % · colours kept");
    expect(styleTransferLabel({ ...s, render: { src: "data:image/png;base64,AA==", width: 1, height: 1, model: "neural-style", strength: 45, styleKey: "", signature: "" } })).toContain("rendered by neural-style");
  });

  it("keep only what a saved file may hold", () => {
    expect(normalizeStyleTransfer(null)).toEqual(defaultStyleTransfer());
    const bad = normalizeStyleTransfer({ kind: "styleTransfer", style: { type: "reference", name: 5, src: "https://example.com/x.png" }, strength: 900, simplify: -3, texture: "x", scale: 5, preserveColor: "yes", seed: -4, render: { src: "javascript:alert(1)" } });
    // A reference that isn't a picture embedded in the settings is not kept: nothing is fetched from elsewhere.
    expect(bad).toEqual({ ...defaultStyleTransfer(), strength: 100, simplify: 0, scale: 25, seed: 1 });
    const good: StyleTransferSettings = {
      kind: "styleTransfer",
      style: { type: "reference", name: "tile", src: "data:image/jpeg;base64,/9j/4AAQ" },
      strength: 70,
      simplify: 20,
      texture: 80,
      scale: 150,
      preserveColor: true,
      seed: 42,
      render: { src: "data:image/webp;base64,UklGRg==", width: 640, height: 480, model: "neural-style", strength: 70, styleKey: "ref:x|150|42", signature: "0a".repeat(144) },
    };
    expect(normalizeStyleTransfer(good)).toEqual(good);
    expect(normalizeFilterSettings(good)).toEqual(good);
    expect(normalizeStyleTransfer({ ...good, style: { type: "preset", preset: "nope" } }).style).toEqual({ type: "preset", preset: "oilPaint" });
    expect(normalizeStyleTransfer({ ...good, render: { ...good.render, signature: "<script>" } }).render).toBeUndefined();
  });

  it("tell styles apart, and say which rendering belongs to which settings", () => {
    const a = settings();
    expect(referenceKey(a.style)).toBe("preset:oilPaint");
    const r1 = { type: "reference" as const, name: "a", src: `data:image/png;base64,${"A".repeat(5000)}` };
    const r2 = { type: "reference" as const, name: "a", src: `data:image/png;base64,${"A".repeat(4999)}B` };
    expect(referenceKey(r1)).not.toBe(referenceKey(r2));
    expect(referenceKey(r1)).toBe(referenceKey({ ...r1, name: "renamed" }));
    const render = { src: "data:image/png;base64,AA==", width: 4, height: 4, model: "m", strength: 50, styleKey: styleKey(a), signature: "" };
    expect(renderFits({ ...a, render })).toBe(true);
    // Strength, Simplify, Texture and Preserve colours don't need a new rendering; the style, Mark size and seed do.
    expect(renderFits({ ...a, strength: 10, simplify: 3, texture: 4, preserveColor: true, render })).toBe(true);
    expect(renderFits({ ...a, scale: 120, render })).toBe(false);
    expect(renderFits({ ...a, seed: 8, render })).toBe(false);
    expect(renderFits({ ...withPreset(a, "duotone"), render })).toBe(false);
    expect(renderFits(a)).toBe(false);
    // Below the strength it was made at it fades; above, it is all there is.
    expect(renderFade({ ...a, strength: 25, render })).toBe(0.5);
    expect(renderFade({ ...a, strength: 90, render })).toBe(1);
  });
});

describe("a picture's fingerprint", () => {
  const img = photo(240, 180, true);
  const half: Pixels = (() => {
    const w = 120;
    const h = 90;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) data.set(img.data.subarray(((y * 2) * 240 + x * 2) * 4, ((y * 2) * 240 + x * 2) * 4 + 4), (y * w + x) * 4);
    return { width: w, height: h, data };
  })();

  it("is the same for the same picture at another size", () => {
    expect(signatureDistance(pictureSignature(img), pictureSignature(half))).toBeLessThan(SAME_PICTURE / 2);
    expect(signatureDistance(pictureSignature(img), pictureSignature(img))).toBe(0);
  });

  it("changes when the picture does", () => {
    const edited = { ...img, data: new Uint8ClampedArray(img.data) };
    for (let y = 60; y < 150; y += 1) for (let x = 20; x < 110; x += 1) edited.data.set([250, 240, 40, 255], (y * 240 + x) * 4);
    expect(signatureDistance(pictureSignature(img), pictureSignature(edited))).toBeGreaterThan(SAME_PICTURE);
    expect(signatureDistance(pictureSignature(img), pictureSignature(flat(240, 180, [0, 0, 0])))).toBeGreaterThan(40);
  });

  it("ignores a margin round the picture, and can't be compared with nonsense", () => {
    const pad = 10;
    const padded: Pixels = { width: 260, height: 200, data: new Uint8ClampedArray(260 * 200 * 4) };
    for (let y = 0; y < 180; y += 1) padded.data.set(img.data.subarray(y * 240 * 4, (y + 1) * 240 * 4), ((y + pad) * 260 + pad) * 4);
    expect(pictureSignature(padded, pad)).toBe(pictureSignature(img));
    expect(signatureDistance(pictureSignature(img), "")).toBe(Infinity);
  });
});

describe("the filter", () => {
  const img = photo();

  it("runs in the filter stack, with the built-in engine, from the settings alone", async () => {
    const s = settings({ strength: 80 });
    await prepareFilterStack([{ settings: s, blendMode: "normal", opacity: 100 }]);
    const out = applyFilter(img, s);
    expect(meanDiff(out, img)).toBeGreaterThan(15);
    expect(applyFilter(img, { ...s, strength: 0 })).toBe(img);
    // Through a filter mask it shows only where the mask is white.
    const mask = new Uint8ClampedArray(160 * 120);
    for (let i = 0; i < mask.length; i += 1) mask[i] = i % 160 < 80 ? 255 : 0;
    const half = applyFilterStack(img, [{ settings: s, blendMode: "normal", opacity: 100 }], mask);
    const side = (p: Pixels, left: boolean) => {
      let d = 0;
      for (let y = 0; y < 120; y += 1) for (let x = left ? 0 : 80; x < (left ? 80 : 160); x += 1) d += Math.abs(p.data[(y * 160 + x) * 4] - img.data[(y * 160 + x) * 4]);
      return d;
    };
    expect(side(half, false)).toBe(0);
    expect(side(half, true)).toBeGreaterThan(1000);
  });

  it("leaves a margin round the layer alone", () => {
    const pad = 8;
    const padded: Pixels = { width: 176, height: 136, data: new Uint8ClampedArray(176 * 136 * 4) };
    for (let y = 0; y < 120; y += 1) padded.data.set(img.data.subarray(y * 160 * 4, (y + 1) * 160 * 4), ((y + pad) * 176 + pad) * 4);
    const s = settings({ strength: 100 });
    const out = styleTransfer(padded, s, pad);
    expect([out.width, out.height]).toEqual([176, 136]);
    expect([...out.data.slice(0, 176 * pad * 4)].every((v) => v === 0)).toBe(true);
    // Inside, it is what the layer alone gives.
    const alone = styleTransfer(img, s);
    expect([...out.data.slice(((pad + 5) * 176 + pad) * 4, ((pad + 5) * 176 + pad + 160) * 4)]).toEqual([...alone.data.slice(5 * 160 * 4, 6 * 160 * 4)]);
  });

  it("changes nothing when a reference can't be read", () => {
    const s = settings({ style: { type: "reference", name: "gone", src: "data:image/png;base64,bm90IGEgcGljdHVyZQ==" } });
    expect(styleModel(s.style)).toBeNull();
    expect(styleTransfer(img, s)).toBe(img);
  });

  it("uses a reference of the user's own once it is decoded", () => {
    const src = "data:image/png;base64,cmVmZXJlbmNl";
    registerStylePicture(src, flat(64, 64, [230, 40, 160]));
    const s = settings({ style: { type: "reference", name: "pink", src }, strength: 100, texture: 0, simplify: 0 });
    const out = styleTransfer(img, s);
    const m = meanColour(out);
    expect(m[0]).toBeGreaterThan(190);
    expect(m[1]).toBeLessThan(90);
  });

  describe("with an AI rendering kept in the settings", () => {
    const renderSrc = "data:image/png;base64,cmVuZGVyaW5n";
    // The "model's" picture: the photo, inverted — unmistakable.
    const rendering: Pixels = { width: 80, height: 60, data: new Uint8ClampedArray(80 * 60 * 4) };
    for (let y = 0; y < 60; y += 1) for (let x = 0; x < 80; x += 1) {
      const i = ((y * 2) * 160 + x * 2) * 4;
      rendering.data.set([255 - img.data[i], 255 - img.data[i + 1], 255 - img.data[i + 2], 255], (y * 80 + x) * 4);
    }
    registerStylePicture(renderSrc, rendering);
    const base = settings({ strength: 60 });
    const withRender = (patch: Partial<StyleTransferSettings> = {}): StyleTransferSettings => ({
      ...base,
      ...patch,
      render: { src: renderSrc, width: 80, height: 60, model: "neural-style", strength: 60, styleKey: styleKey(base), signature: pictureSignature(img) },
    });
    const inverted: Pixels = { width: 160, height: 120, data: Uint8ClampedArray.from(img.data, (v, i) => (i % 4 === 3 ? v : 255 - v)) };

    it("shows the rendering, at the layer's size", () => {
      const s = withRender();
      expect(usesRender(img, s)).toBe(true);
      const out = styleTransfer(img, s);
      expect([out.width, out.height]).toEqual([160, 120]);
      expect(meanDiff(out, inverted)).toBeLessThan(12);
    });

    it("fades it with a lower Strength, and keeps the layer's transparency", () => {
      const quarter = styleTransfer(img, withRender({ strength: 15 }));
      expect(meanDiff(quarter, img)).toBeLessThan(meanDiff(quarter, inverted));
      const cut = photo(160, 120, true);
      const out = applyRender(cut, rendering, 1, false);
      for (let i = 3; i < out.data.length; i += 4) expect(out.data[i]).toBe(cut.data[i]);
    });

    it("gives the layer's own fine detail back where the rendering is smaller", () => {
      // A blurry rendering of a picture with a hairline in it: the line comes back sharp.
      const lined = flat(200, 100, [128, 128, 128]);
      for (let y = 0; y < 100; y += 1) lined.data.set([20, 20, 20, 255], (y * 200 + 100) * 4);
      const out = applyRender(lined, flat(50, 25, [128, 128, 128]), 1, false);
      // (Stretched alone, the rendering would be flat grey there: 128.)
      expect(out.data[(50 * 200 + 100) * 4]).toBeLessThan(100);
      expect(out.data[(50 * 200 + 60) * 4]).toBeGreaterThan(120);
    });

    it("keeps the layer's colours when asked", () => {
      const out = styleTransfer(img, withRender({ preserveColor: true }));
      // Still blue above and green below, not the inverse.
      expect(out.data[(10 * 160 + 20) * 4 + 2]).toBeGreaterThan(out.data[(10 * 160 + 20) * 4]);
    });

    it("falls back to the built-in engine once the layer's picture has changed", () => {
      const edited = photo();
      for (let y = 10; y < 100; y += 1) for (let x = 10; x < 110; x += 1) edited.data.set([250, 250, 30, 255], (y * 160 + x) * 4);
      const s = withRender();
      expect(usesRender(edited, s)).toBe(false);
      const out = styleTransfer(edited, s);
      // The look of the style on the new picture, not the old rendering stretched over it.
      expect(out.data).toEqual(styleTransfer(edited, { ...s, render: undefined }).data);
    });

    it("…or once the style, its mark size or the seed has", () => {
      for (const patch of [{ scale: 150 }, { seed: 99 }, { style: { type: "preset" as const, preset: "duotone" as const } }]) {
        const s = withRender(patch);
        expect(usesRender(img, s)).toBe(false);
        expect(styleTransfer(img, s).data).toEqual(styleTransfer(img, { ...s, render: undefined }).data);
      }
    });
  });
});
