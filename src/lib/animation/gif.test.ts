import { describe, expect, it } from "vitest";
import type { Pixels } from "../filters/noise";
import { GIF_TRAILER, encodeGifFrame, gifDelay, gifHeader, lzwEncode, quantizeFrame } from "./gif";

/**
 * The encoder is checked against a decoder written from the GIF89a
 * specification, kept here and sharing no code with it: what comes back out
 * of the bytes has to be the picture that went in.
 */

interface DecodedFrame {
  width: number;
  height: number;
  delay: number;
  disposal: number;
  transparent: number;
  palette: number[][];
  indices: number[];
}

interface Decoded {
  width: number;
  height: number;
  /** Repeats after the first showing; null when the file doesn't say (plays once). */
  repeats: number | null;
  frames: DecodedFrame[];
}

const lzwDecode = (data: number[], minCodeSize: number, pixels: number): number[] => {
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  let size = minCodeSize + 1;
  let table: number[][] = [];
  const reset = () => {
    table = [];
    for (let i = 0; i < clear; i += 1) table.push([i]);
    table.push([], []);
    size = minCodeSize + 1;
  };
  reset();
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  let at = 0;
  let prev: number[] | null = null;
  for (;;) {
    while (bits < size) {
      if (at >= data.length) throw new Error("ran out of data before the end code");
      acc |= data[at++] << bits;
      bits += 8;
    }
    const code = acc & ((1 << size) - 1);
    acc >>= size;
    bits -= size;
    if (code === clear) {
      reset();
      prev = null;
      continue;
    }
    if (code === end) break;
    let entry: number[];
    if (code < table.length) entry = table[code];
    else if (code === table.length && prev) entry = [...prev, prev[0]];
    else throw new Error(`code ${code} is not in the table (${table.length})`);
    out.push(...entry);
    if (prev && table.length < 4096) table.push([...prev, entry[0]]);
    if (table.length === 1 << size && size < 12) size += 1;
    prev = entry;
  }
  if (out.length !== pixels) throw new Error(`decoded ${out.length} pixels, expected ${pixels}`);
  return out;
};

const decodeGif = (bytes: Uint8Array): Decoded => {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  const u16 = (i: number) => bytes[i] | (bytes[i + 1] << 8);
  expect(text(0, 6)).toBe("GIF89a");
  const out: Decoded = { width: u16(6), height: u16(8), repeats: null, frames: [] };
  // No global colour table.
  expect(bytes[10] & 0x80).toBe(0);
  let at = 13;
  let control = { delay: 0, disposal: 0, transparent: -1 };
  const subBlocks = () => {
    const data: number[] = [];
    while (bytes[at] !== 0) {
      const size = bytes[at];
      data.push(...bytes.subarray(at + 1, at + 1 + size));
      at += 1 + size;
    }
    at += 1;
    return data;
  };
  for (;;) {
    const kind = bytes[at];
    if (kind === 0x3b) {
      expect(at).toBe(bytes.length - 1);
      return out;
    }
    if (kind === 0x21 && bytes[at + 1] === 0xf9) {
      expect(bytes[at + 2]).toBe(4);
      const packed = bytes[at + 3];
      control = { delay: u16(at + 4), disposal: (packed >> 2) & 7, transparent: packed & 1 ? bytes[at + 6] : -1 };
      expect(bytes[at + 7]).toBe(0);
      at += 8;
    } else if (kind === 0x21 && bytes[at + 1] === 0xff) {
      expect(bytes[at + 2]).toBe(11);
      expect(text(at + 3, at + 14)).toBe("NETSCAPE2.0");
      at += 14;
      const data = subBlocks();
      expect(data[0]).toBe(1);
      out.repeats = data[1] | (data[2] << 8);
    } else if (kind === 0x2c) {
      expect([u16(at + 1), u16(at + 3)]).toEqual([0, 0]);
      const width = u16(at + 5);
      const height = u16(at + 7);
      const packed = bytes[at + 9];
      expect(packed & 0x80).toBe(0x80);
      const colors = 1 << ((packed & 7) + 1);
      at += 10;
      const palette: number[][] = [];
      for (let i = 0; i < colors; i += 1) palette.push([bytes[at + i * 3], bytes[at + i * 3 + 1], bytes[at + i * 3 + 2]]);
      at += colors * 3;
      const minCodeSize = bytes[at++];
      const indices = lzwDecode(subBlocks(), minCodeSize, width * height);
      out.frames.push({ width, height, ...control, palette, indices });
    } else throw new Error(`unexpected block 0x${kind.toString(16)} at ${at}`);
  }
};

const whole = (width: number, height: number, plays: number, frames: Uint8Array[]): Uint8Array => {
  const parts = [gifHeader(width, height, plays), ...frames, GIF_TRAILER];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** A frame's pixels as the file shows them: RGB, or null where it is see-through. */
const shown = (f: DecodedFrame) => f.indices.map((i) => (i === f.transparent ? null : f.palette[i]));

const picture = (width: number, height: number, at: (x: number, y: number) => [number, number, number, number?]): Pixels => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a = 255] = at(x, y);
      data.set([r, g, b, a], (y * width + x) * 4);
    }
  }
  return { width, height, data };
};

const rgbOf = (img: Pixels) => Array.from({ length: img.width * img.height }, (_, i) => [img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]]);

describe("the GIF encoder", () => {
  it("keeps every colour of a picture with few of them, exactly", () => {
    const img = picture(23, 17, (x, y) => (x < 8 ? [255, 0, 0] : y < 5 ? [0, 128, 255] : (x + y) % 3 ? [255, 255, 255] : [12, 34, 56]));
    const gif = decodeGif(whole(23, 17, 0, [encodeGifFrame(img, 200, false)]));
    expect([gif.width, gif.height]).toEqual([23, 17]);
    expect(gif.frames).toHaveLength(1);
    expect(shown(gif.frames[0])).toEqual(rgbOf(img));
    expect(gif.frames[0].delay).toBe(20);
    // Solid frames are simply drawn over.
    expect(gif.frames[0].disposal).toBe(1);
    expect(gif.frames[0].transparent).toBe(-1);
  });

  it("round-trips pictures of one colour, two colours and exactly 256", () => {
    for (const colors of [1, 2, 3, 16, 17, 255, 256]) {
      const img = picture(40, 30, (x, y) => {
        const c = (x * 7 + y * 13) % colors;
        return [c, 255 - c, (c * 5) % 256];
      });
      const gif = decodeGif(whole(40, 30, 0, [encodeGifFrame(img, 100, false)]));
      expect(shown(gif.frames[0]), `${colors} colours`).toEqual(rgbOf(img));
    }
  });

  it("survives the code table filling up and starting again (noise is the worst case for LZW)", () => {
    let seed = 12345;
    const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16;
    const img = picture(160, 120, () => {
      const c = next() % 256;
      return [c, c, c];
    });
    const gif = decodeGif(whole(160, 120, 0, [encodeGifFrame(img, 100, false)]));
    expect(shown(gif.frames[0])).toEqual(rgbOf(img));
  });

  it("compresses: a flat picture is a small fraction of its pixels", () => {
    const indices = new Uint8Array(200 * 200).fill(3);
    expect(lzwEncode(indices, 2).length).toBeLessThan(600);
  });

  it("reduces a picture with thousands of colours to 256 that stay close to it", () => {
    const img = picture(128, 128, (x, y) => [x * 2, y * 2, (x + y) & 255]);
    const frame = decodeGif(whole(128, 128, 0, [encodeGifFrame(img, 100, false)])).frames[0];
    expect(frame.palette).toHaveLength(256);
    const out = shown(frame) as number[][];
    const src = rgbOf(img);
    let worst = 0;
    let total = 0;
    for (let i = 0; i < src.length; i += 1) {
      const d = Math.max(Math.abs(out[i][0] - src[i][0]), Math.abs(out[i][1] - src[i][1]), Math.abs(out[i][2] - src[i][2]));
      worst = Math.max(worst, d);
      total += d;
    }
    expect(worst).toBeLessThan(48);
    expect(total / src.length).toBeLessThan(16);
  });

  it("draws see-through pixels on white unless asked to keep them", () => {
    const img = picture(4, 1, (x) => (x === 0 ? [0, 0, 0, 0] : x === 1 ? [255, 0, 0, 51] : x === 2 ? [0, 0, 255, 204] : [0, 255, 0]));
    const flat = decodeGif(whole(4, 1, 0, [encodeGifFrame(img, 100, false)])).frames[0];
    expect(shown(flat)).toEqual([
      [255, 255, 255],
      [255, 204, 204],
      [51, 51, 255],
      [0, 255, 0],
    ]);
    const kept = decodeGif(whole(4, 1, 0, [encodeGifFrame(img, 100, true)])).frames[0];
    // Less than half there is left out; the rest is drawn as it looks on white.
    expect(shown(kept)).toEqual([null, null, [51, 51, 255], [0, 255, 0]]);
    // A frame with holes is wiped before the next, or the last one would show through them.
    expect(kept.disposal).toBe(2);
  });

  it("keeps a hole in a frame that already has 256 colours", () => {
    const img = picture(32, 16, (x, y) => (x === 0 && y === 0 ? [0, 0, 0, 0] : [(y * 32 + x) % 256, 7, 9]));
    const indexed = quantizeFrame(img, true);
    expect(indexed.colors).toBeLessThanOrEqual(256);
    expect(indexed.indices[0]).toBe(indexed.transparent);
    expect(Array.from(indexed.indices.subarray(1)).includes(indexed.transparent)).toBe(false);
  });

  it("says how long each frame shows and how often the animation repeats", () => {
    const a = picture(2, 2, () => [255, 0, 0]);
    const b = picture(2, 2, () => [0, 0, 255]);
    const frames = () => [encodeGifFrame(a, 100, false), encodeGifFrame(b, 1500, false)];
    const forever = decodeGif(whole(2, 2, 0, frames()));
    expect(forever.frames.map((f) => f.delay)).toEqual([10, 150]);
    expect(forever.repeats).toBe(0);
    // The file counts repeats after the first showing: three plays is two repeats, one play is no entry at all.
    expect(decodeGif(whole(2, 2, 3, frames())).repeats).toBe(2);
    expect(decodeGif(whole(2, 2, 1, frames())).repeats).toBeNull();
  });

  it("never writes a delay browsers would slow down", () => {
    expect(gifDelay(0)).toBe(2);
    expect(gifDelay(20)).toBe(2);
    expect(gifDelay(250)).toBe(25);
    expect(gifDelay(10_000_000)).toBe(65535);
  });
});
