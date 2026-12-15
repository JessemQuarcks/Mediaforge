import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement } from "../../types";
import type { Pixels } from "../filters/noise";
import { isCancelled } from "../jobs";
import { addFrame, framesOf, setFrameDelay, setLoop, startAnimation } from "./frames";
import { GifExportError, exportGif, gifProblem, gifShots, gifSize, sanitizeGifSettings } from "./export";

/**
 * The export from the design to the bytes of the file. jsdom has no canvas,
 * so the rasteriser is stood in for by one that paints each visible layer's
 * box in its colour; the frames then go through the real job pool (which
 * runs jobs on this thread where there are no workers) and the real encoder.
 */

/** A blob's bytes (jsdom's Blob has no arrayBuffer()). */
const bytesOf = (blob: Blob) =>
  new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

const box = (id: string, x: number, fill: [number, number, number]): LabelElement =>
  ({
    id,
    type: "shape",
    name: id,
    x,
    y: 0,
    width: 2,
    height: 2,
    rotation: 0,
    visible: true,
    fill: `rgb(${fill.join(",")})`,
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
  }) as LabelElement;

const base = (): LabelDesign => ({
  id: "d1",
  name: "My label: v2",
  width: 10,
  height: 4,
  unit: "mm",
  background: "#ffffff",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
  elements: [box("red", 0, [255, 0, 0]), box("blue", 6, [0, 0, 255])],
});

const edit = (d: LabelDesign, id: string, patch: Partial<LabelElement>): LabelDesign => ({
  ...d,
  elements: d.elements.map((e) => (e.id === id ? ({ ...e, ...patch } as LabelElement) : e)),
});

/** One pixel per millimetre: each visible layer's box, in its colour, on transparent. */
const drawn: LabelDesign[] = [];
const rasterize = async (design: LabelDesign, { width, height }: { width: number; height: number }): Promise<Pixels> => {
  drawn.push(design);
  const k = width / design.width;
  const data = new Uint8ClampedArray(width * height * 4);
  for (const e of design.elements) {
    if (!e.visible || e.type !== "shape") continue;
    const rgb = (e.fill.match(/\d+/g) ?? []).map(Number);
    for (let y = Math.round(e.y * k); y < Math.round((e.y + e.height) * k); y += 1) {
      for (let x = Math.round(e.x * k); x < Math.round((e.x + e.width) * k); x += 1) {
        if (x >= 0 && y >= 0 && x < width && y < height) data.set([rgb[0], rgb[1], rgb[2], 255], (y * width + x) * 4);
      }
    }
  }
  return { width, height, data };
};

/** 1 px per mm. */
const SCALE = (25.4 / 96) * 100;
const settings = { scale: SCALE, transparent: false };

/** The frame blocks of a file: where each starts (its graphic control extension) and its delay in hundredths of a second. */
const delaysIn = (bytes: Uint8Array) => {
  const out: number[] = [];
  for (let i = 0; i < bytes.length - 8; i += 1) {
    if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 0x04 && bytes[i + 7] === 0x00 && bytes[i + 8] === 0x2c) out.push(bytes[i + 4] | (bytes[i + 5] << 8));
  }
  return out;
};

const threeFrames = () => {
  let d = startAnimation(base());
  d = addFrame(d);
  d = edit(d, "red", { x: 4 });
  d = addFrame(d);
  d = edit(d, "blue", { visible: false });
  return d;
};

describe("exporting a GIF", () => {
  it("draws every frame posed as the frame has it, in order, and writes one file", async () => {
    const d = threeFrames();
    drawn.length = 0;
    const progress: number[] = [];
    const result = await exportGif(d, 1, settings, { rasterize, onProgress: (f) => progress.push(f) });
    expect(result).toMatchObject({ filename: "My label v2.gif", width: 10, height: 4, frames: 3, pictures: 3 });
    expect(result.blob.type).toBe("image/gif");
    expect(drawn.map((p) => p.elements.map((e) => [e.x, e.visible]))).toEqual([
      [
        [0, true],
        [6, true],
      ],
      [
        [4, true],
        [6, true],
      ],
      [
        [4, true],
        [6, false],
      ],
    ]);
    const bytes = await bytesOf(result.blob);
    expect(String.fromCharCode(...bytes.subarray(0, 6))).toBe("GIF89a");
    expect([bytes[6] | (bytes[7] << 8), bytes[8] | (bytes[9] << 8)]).toEqual([10, 4]);
    expect(bytes[bytes.length - 1]).toBe(0x3b);
    expect(delaysIn(bytes)).toEqual([20, 20, 20]);
    // Progress only ever moves forward, and ends complete.
    expect(progress.every((f, i) => i === 0 || f >= progress[i - 1])).toBe(true);
    expect(progress[progress.length - 1]).toBe(1);
  });

  it("carries each frame's delay and the loop count into the file", async () => {
    let d = threeFrames();
    const [one, two] = framesOf(d).map((f) => f.id);
    d = setFrameDelay(d, one, 1000);
    d = setFrameDelay(d, two, 50);
    d = setLoop(d, 4);
    const bytes = await bytesOf((await exportGif(d, 1, settings, { rasterize })).blob);
    expect(delaysIn(bytes)).toEqual([100, 5, 20]);
    // Four plays: three repeats after the first.
    const at = String.fromCharCode(...bytes).indexOf("NETSCAPE2.0");
    expect(at).toBeGreaterThan(0);
    expect(bytes[at + 13] | (bytes[at + 14] << 8)).toBe(3);
    // Played once, the file says nothing about repeating.
    const once = await bytesOf((await exportGif(setLoop(d, 1), 1, settings, { rasterize })).blob);
    expect(String.fromCharCode(...once).includes("NETSCAPE2.0")).toBe(false);
  });

  it("draws neighbouring frames that look the same once, shown for as long as both", async () => {
    let d = startAnimation(base());
    d = addFrame(d);
    d = addFrame(d);
    d = edit(d, "red", { x: 4 });
    expect(gifShots(d).map((s) => s.delay)).toEqual([400, 200]);
    drawn.length = 0;
    const result = await exportGif(d, 1, settings, { rasterize });
    expect(drawn).toHaveLength(2);
    expect(result).toMatchObject({ frames: 3, pictures: 2 });
    expect(delaysIn(await bytesOf(result.blob))).toEqual([40, 20]);
  });

  it("exports the design as it stands now, the current frame included", async () => {
    // The move is made after the frame was added and never 'saved' anywhere: the layers are the frame.
    const d = edit(addFrame(startAnimation(base())), "red", { y: 2 });
    drawn.length = 0;
    await exportGif(d, 1, settings, { rasterize });
    expect(drawn.map((p) => p.elements[0].y)).toEqual([0, 2]);
  });

  it("is the same file however many frames are encoded at once", async () => {
    const d = threeFrames();
    const bytes = async (inFlight: number) => Array.from(await bytesOf((await exportGif(d, 1, settings, { rasterize, inFlight })).blob));
    expect(await bytes(1)).toEqual(await bytes(8));
  });

  it("stops when cancelled, without drawing the rest", async () => {
    const d = threeFrames();
    const abort = new AbortController();
    let calls = 0;
    const slow = async (design: LabelDesign, opts: { width: number; height: number }) => {
      calls += 1;
      if (calls === 2) abort.abort();
      return rasterize(design, opts);
    };
    const error = await exportGif(d, 1, settings, { rasterize: slow, signal: abort.signal }).catch((e: unknown) => e);
    expect(isCancelled(error)).toBe(true);
    expect(calls).toBe(2);
  });

  it("refuses what it can't do, in words", async () => {
    await expect(exportGif(base(), 1, settings, { rasterize })).rejects.toBeInstanceOf(GifExportError);
    expect(gifProblem(base(), settings)).toMatch(/no frames/i);
    const big = startAnimation({ ...base(), width: 400, height: 300 });
    expect(gifProblem(big, { scale: 400, transparent: false })).toMatch(/4096 px a side: 2\d\d% or less/);
    expect(gifProblem(big, { scale: 100, transparent: false })).toBeNull();
    const failing = exportGif(threeFrames(), 1, settings, { rasterize: async () => null });
    await expect(failing).rejects.toThrow(/could not draw/);
  });

  it("sizes frames like the image export: 100% is 96 DPI", () => {
    expect(gifSize({ width: 25.4, height: 50.8 }, 100)).toEqual({ width: 96, height: 192 });
    expect(gifSize({ width: 25.4, height: 50.8 }, 50)).toEqual({ width: 48, height: 96 });
    expect(sanitizeGifSettings({ scale: 9999, transparent: "yes" })).toEqual({ scale: 400, transparent: false });
    expect(sanitizeGifSettings(null)).toEqual({ scale: 100, transparent: false });
  });
});
