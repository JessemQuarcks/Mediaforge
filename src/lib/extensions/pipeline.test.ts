import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BlendMode, FilterSettings } from "../../types";
import type { StackEntry } from "../filters";
import { blendPixels, maskMix } from "../filters/blend";
import { padGray, padPixels } from "../filters/blur";
import type { Pixels } from "../filters/noise";
import { runFilters } from "../filters/runner";
import { applyFilter, applyFilterStack } from "../filters/stack";
import { renderPixels } from "../jobs/render";
import { trimGrowth } from "../jobs/tasks";
import { LIMITS } from "./host";
import type { ExtensionFilterSettings } from "./manager";
import { installExtension, resetExtensions } from "./manager";
import { setSpawner } from "./sandbox";
import { StrokeSurface } from "./surface";
import { beginStroke } from "./stroke";
import { normalizeFilterSettings } from "../storage";
import { filterReach, settingsSummary } from "../filters";
import { INVERT_KIT, filterExtension } from "../../test/extensionSamples";
import { inlineSpawner, killSandboxes } from "../../test/extensionSandbox";

/** A picture with something in every channel, different in every pixel. */
const picture = (width = 12, height = 9): Pixels => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set([(i * 37) % 256, (i * 91) % 256, (i * 53) % 256, 255 - ((i * 7) % 60)], i * 4);
  return { width, height, data };
};
const entry = (settings: FilterSettings, blendMode: BlendMode = "normal", opacity = 100): StackEntry => ({ settings, blendMode, opacity });
const invert = (values: ExtensionFilterSettings["values"] = {}): ExtensionFilterSettings => ({ kind: "extension", extension: "test.invert", filter: "invert", name: "Invert", values });
const blur: FilterSettings = { kind: "boxBlur", radius: 1 };
const inverted = (img: Pixels): Pixels => {
  const data = new Uint8ClampedArray(img.data);
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c += 1) data[i + c] = 255 - data[i + c];
  return { ...img, data };
};

const limits = { ...LIMITS };
beforeEach(async () => {
  setSpawner(inlineSpawner);
  await installExtension("invert-kit.js", INVERT_KIT);
});
afterEach(() => {
  resetExtensions();
  killSandboxes();
  setSpawner(null);
  Object.assign(LIMITS, limits);
});

describe("a stack with an extension's filter in it", () => {
  it("comes out as the same filters run one after another would", async () => {
    const img = picture();
    const out = await runFilters({ img, stack: [entry(blur), entry(invert()), entry(blur)], mask: null, pxScale: 1 });
    const expected = applyFilter(inverted(applyFilter(img, blur)), blur);
    expect(out.width).toBe(img.width);
    expect([...out.data]).toEqual([...expected.data]);
    // The picture that went in is untouched.
    expect([...img.data]).toEqual([...picture().data]);
  });

  it("blends the extension's result as its smart filter's blending options say", async () => {
    const img = picture();
    const out = await runFilters({ img, stack: [entry(invert(), "multiply", 60)], mask: null, pxScale: 1 });
    expect([...out.data]).toEqual([...blendPixels(img, inverted(img), "multiply", 60, 1).data]);
  });

  it("shows the filters only where the mask lets them, against the picture as it was", async () => {
    const img = picture();
    const mask = new Uint8ClampedArray(img.width * img.height);
    for (let i = 0; i < mask.length; i += 1) mask[i] = i % 3 === 0 ? 255 : i % 3 === 1 ? 128 : 0;
    const out = await runFilters({ img, stack: [entry(blur), entry(invert())], mask, pxScale: 1 });
    expect([...out.data]).toEqual([...maskMix(img, inverted(applyFilter(img, blur)), mask).data]);
  });

  it("gives the picture its room first, and trims it back at the end, as a stack run whole does", async () => {
    const img = picture();
    const grow = 3;
    const mask = new Uint8ClampedArray(img.width * img.height).fill(255);
    const out = await renderPixels({ img, grow, stack: [entry(invert()), entry(blur)], mask, pxScale: 1, trim: true });
    const padded = padPixels(img, grow);
    const whole = maskMix(padded, applyFilter(inverted(padded), blur, 1, { pad: grow }), padGray(mask, img.width, img.height, grow));
    const trimmed = trimGrowth(whole, grow);
    expect([out.width, out.height, out.margins]).toEqual([trimmed.img.width, trimmed.img.height, { left: trimmed.left, top: trimmed.top, right: trimmed.right, bottom: trimmed.bottom }]);
    expect([...(out.img as Pixels).data]).toEqual([...trimmed.img.data]);
  });

  it("tells the extension how much of the picture is room, and at what scale it is", async () => {
    await installExtension("probe.js", filterExtension("probe", "image.data[0] = context.margin; image.data[1] = context.scale * 10; image.data[2] = context.preview ? 1 : 0; return image;"));
    const probe: ExtensionFilterSettings = { kind: "extension", extension: "probe", filter: "f", name: "F", values: {} };
    const out = await renderPixels({ img: picture(), grow: 4, stack: [entry(probe)], pxScale: 2.5 });
    expect([...(out.img as Pixels).data.slice(0, 3)]).toEqual([4, 25, 0]);
    const preview = await runFilters({ img: picture(), stack: [entry(probe)], mask: null, pxScale: 1 }, { priority: "interactive" });
    expect(preview.data[2]).toBe(1);
  });

  it("answers with a PNG when asked to encode", async () => {
    const out = await renderPixels({ img: picture(), stack: [entry(invert())], pxScale: 1, encode: true });
    expect(out.url).toMatch(/^data:image\/png;base64,/);
    expect(out.img).toBeUndefined();
  });

  it("leaves out a filter whose extension is gone, and runs the rest", async () => {
    const img = picture();
    const gone: ExtensionFilterSettings = { kind: "extension", extension: "not.installed", filter: "x", name: "Lost", values: {} };
    const out = await runFilters({ img, stack: [entry(gone), entry(blur)], mask: null, pxScale: 1 });
    expect([...out.data]).toEqual([...applyFilterStack(img, [entry(blur)]).data]);
    const only = await runFilters({ img, stack: [entry(gone)], mask: null, pxScale: 1 });
    expect([...only.data]).toEqual([...img.data]);
  });

  it("fails with the extension's name when its filter does", async () => {
    await installExtension("bad.js", filterExtension("bad", "throw new Error('not today');"));
    const bad: ExtensionFilterSettings = { kind: "extension", extension: "bad", filter: "f", name: "F", values: {} };
    await expect(runFilters({ img: picture(), stack: [entry(blur), entry(bad)], mask: null, pxScale: 1 })).rejects.toThrow("bad: not today");
  });

  it("is refused where it can't run: a stack sent whole to a worker", () => {
    expect(() => applyFilter(picture(), invert())).toThrow(/“Invert” is an extension's filter: it can only run in the editor itself/);
  });

  it("stops when it is called off", async () => {
    await installExtension("slow.js", filterExtension("slow", "await new Promise((r) => setTimeout(r, 200)); return image;"));
    const slow: ExtensionFilterSettings = { kind: "extension", extension: "slow", filter: "f", name: "F", values: {} };
    const stop = new AbortController();
    const run = runFilters({ img: picture(), stack: [entry(slow)], mask: null, pxScale: 1 }, { signal: stop.signal });
    setTimeout(() => stop.abort(), 20);
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("a stroke of an extension's tool", () => {
  const red = (surface: StrokeSurface, x: number, y: number) => [...surface.read({ x, y, width: 1, height: 1 }).data];

  it("reads and writes the surface as the pointer moves, and nothing else", async () => {
    const surface = new StrokeSurface(10, 6, null);
    let paints = 0;
    const stroke = beginStroke({ extension: "test.invert", tool: "stamp", values: { size: 2 }, surface, scale: 1, color: "#ff8000", point: { x: 1, y: 1, pressure: 1 }, onPaint: () => (paints += 1) });
    stroke.move({ x: 5, y: 3, pressure: 1 });
    stroke.move({ x: 9, y: 5, pressure: 0.5 });
    await stroke.end();
    expect(red(surface, 1, 1)).toEqual([255, 128, 0, 255]);
    expect(red(surface, 2, 2)).toEqual([255, 128, 0, 255]);
    // The last press was at the corner: its square was cut to the surface.
    expect(red(surface, 9, 5)).toEqual([255, 128, 0, 255]);
    expect(red(surface, 3, 3)).toEqual([0, 0, 0, 0]);
    expect(surface.changed).toBe(true);
    expect(paints).toBeGreaterThanOrEqual(2);
  });

  it("fits the tool's values to its controls before it starts", async () => {
    const surface = new StrokeSurface(10, 6, null);
    const stroke = beginStroke({ extension: "test.invert", tool: "stamp", values: { size: 500, stray: 1 }, surface, scale: 1, color: "#000000", point: { x: 0, y: 0, pressure: 1 } });
    // Size is clamped to its most, 8 — at which the tool's last step fails.
    await expect(stroke.end()).rejects.toThrow("Invert kit: too big to finish");
    expect(red(surface, 7, 5)).toEqual([0, 0, 0, 255]);
  });

  it("stays inside the selection", async () => {
    const clip = new Uint8ClampedArray(10 * 6);
    clip[0] = 255;
    const surface = new StrokeSurface(10, 6, null, clip);
    const stroke = beginStroke({ extension: "test.invert", tool: "stamp", values: { size: 3 }, surface, scale: 1, color: "#ffffff", point: { x: 0, y: 0, pressure: 1 } });
    await stroke.end();
    expect(red(surface, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(red(surface, 1, 0)).toEqual([0, 0, 0, 0]);
  });

  it("fails as a whole when the extension writes outside the surface, and when it stops answering", async () => {
    await installExtension(
      "rogue.js",
      `labelStudio.register({ api: 1, id: "rogue", name: "Rogue", tools: [
        { id: "outside", onStart(stroke) { return stroke.write({ x: -5, y: 0, width: 2, height: 1, data: new Uint8ClampedArray(8) }); } },
        { id: "silent", onStart() { return new Promise(() => {}); } },
        { id: "elsewhere", async onStart(stroke) { stroke.state.other = await stroke.read(0, 0, 4, 4); }, onMove() {} },
      ] });`
    );
    const start = (tool: string) => beginStroke({ extension: "rogue", tool, values: {}, surface: new StrokeSurface(4, 4, null), scale: 1, color: "#000000", point: { x: 0, y: 0, pressure: 1 } });
    await expect(start("outside").end()).rejects.toThrow(/Rogue: The tool tried to write outside the layer's pixels/);
    LIMITS.step = 200;
    await expect(start("silent").end()).rejects.toThrow(/Rogue: It did not finish within 1 seconds and was stopped/);
    // It comes back for the next stroke.
    await expect(start("elsewhere").end()).resolves.toBeUndefined();
  });

  it("tells the extension nothing more once it is called off", async () => {
    const surface = new StrokeSurface(10, 6, null);
    const stroke = beginStroke({ extension: "test.invert", tool: "stamp", values: { size: 1 }, surface, scale: 1, color: "#ffffff", point: { x: 0, y: 0, pressure: 1 } });
    stroke.cancel();
    stroke.move({ x: 5, y: 5, pressure: 1 });
    await expect(stroke.end()).resolves.toBeUndefined();
    expect(red(surface, 5, 5)).toEqual([0, 0, 0, 0]);
  });
});

describe("an extension's filter in a saved design", () => {
  it("comes back as it was saved", () => {
    const saved = { kind: "extension", extension: "test.invert", filter: "glow", name: "Glow", values: { radius: 10, mode: "hard", tint: "#ff0000", on: true }, reach: 20 };
    expect(normalizeFilterSettings(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(filterReach(saved as ExtensionFilterSettings, 2, 100, 100)).toBe(40);
    expect(settingsSummary(saved as ExtensionFilterSettings)).toBe("radius: 10 · mode: hard · tint: #ff0000 · on: true");
  });

  it("is cleaned where the file is damaged, and dropped where it names nothing", () => {
    expect(
      normalizeFilterSettings({ kind: "extension", extension: "test.invert", filter: "invert", name: 7, values: { strength: 40, "Bad Key": 1, nested: { a: 1 }, list: [1], nan: NaN, long: "x".repeat(5000) }, reach: -5 })
    ).toEqual({ kind: "extension", extension: "test.invert", filter: "invert", name: "", values: { strength: 40, long: "x".repeat(2000) } });
    expect(normalizeFilterSettings({ kind: "extension", extension: "../../etc", filter: "invert", values: {} })).toBeNull();
    expect(normalizeFilterSettings({ kind: "extension", extension: "test.invert", values: {} })).toBeNull();
    expect(settingsSummary({ kind: "extension", extension: "a", filter: "b", name: "B", values: {} })).toBe("No settings");
  });
});
