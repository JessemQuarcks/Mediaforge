/**
 * Writing an animated GIF. Pure — no document, no canvas — so a pool worker
 * runs the slow part (`encodeGifFrame`: fitting a frame's colours into 256
 * and compressing it) and the page only joins the pieces.
 *
 * Each frame carries its own colour table, so frames are encoded one at a
 * time, independently, on whichever workers are free, and no more than a few
 * frames' pixels are ever held at once. A frame with 256 colours or fewer —
 * most labels: flat fills, type, shapes — keeps every colour exactly. One
 * with more (photographs, gradients, soft shadows) is reduced by median cut.
 */
import type { Pixels } from "../filters/noise";
import { progressSpan, reportProgress } from "../jobs/progress";
import { tr } from "../../i18n";

/** The largest a GIF's side can be. */
export const MAX_GIF_SIDE = 65535;

/* -------------------------------------------------------------------------
 * Colours
 * ---------------------------------------------------------------------- */

export interface IndexedFrame {
  width: number;
  height: number;
  /** R, G, B for each colour in use. */
  palette: Uint8Array;
  /** How many colours `palette` holds (1…256). */
  colors: number;
  /** One palette index per pixel, row by row. */
  indices: Uint8Array;
  /** The index that means "nothing here", or -1 when every pixel is drawn. */
  transparent: number;
}

/** Marks a pixel that isn't drawn, among packed 0xRRGGBB colours. */
const CLEAR = 0xffffffff;

/**
 * Every pixel as one opaque colour, or CLEAR. A GIF pixel is drawn or it
 * isn't: with `keepTransparency`, pixels less than half opaque are left
 * out; everything else is drawn as it looks on white.
 */
const flatten = (img: Pixels, keepTransparency: boolean): Uint32Array => {
  const n = img.width * img.height;
  const d = img.data;
  const out = new Uint32Array(n);
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    const a = d[p + 3];
    if (a === 255) out[i] = (d[p] << 16) | (d[p + 1] << 8) | d[p + 2];
    else if (keepTransparency && a < 128) out[i] = CLEAR;
    else {
      const back = 255 - a;
      const r = Math.round((d[p] * a + 255 * back) / 255);
      const g = Math.round((d[p + 1] * a + 255 * back) / 255);
      const b = Math.round((d[p + 2] * a + 255 * back) / 255);
      out[i] = (r << 16) | (g << 8) | b;
    }
  }
  return out;
};

/** The frame as it is, when it has few enough colours to keep them all. */
const exact = (colors: Uint32Array, limit: number): { palette: number[]; indices: Uint8Array } | null => {
  const seen = new Map<number, number>();
  const palette: number[] = [];
  const indices = new Uint8Array(colors.length);
  let last = -1;
  let lastIndex = 0;
  for (let i = 0; i < colors.length; i += 1) {
    const c = colors[i];
    if (c === CLEAR) continue;
    // Runs of one colour are most of a label: skip the lookup.
    if (c !== last) {
      let at = seen.get(c);
      if (at === undefined) {
        if (palette.length === limit) return null;
        at = palette.length;
        seen.set(c, at);
        palette.push(c);
      }
      last = c;
      lastIndex = at;
    }
    indices[i] = lastIndex;
  }
  return { palette, indices };
};

/** Colours are counted in cells of 8 × 8 × 8: 32 steps a channel. */
const BINS = 32768;
const binOf = (c: number) => ((c >> 19) << 10) | (((c >> 11) & 31) << 5) | ((c >> 3) & 31);

interface Box {
  /** The cells in it that hold pixels. */
  bins: number[];
  pixels: number;
  /** Its longest side, in cells, and along which channel (0 red, 1 green, 2 blue). */
  span: number;
  axis: number;
}

const channelOf = (bin: number, axis: number) => (axis === 0 ? bin >> 10 : axis === 1 ? (bin >> 5) & 31 : bin & 31);

const boxOf = (bins: number[], count: Uint32Array): Box => {
  const lo = [31, 31, 31];
  const hi = [0, 0, 0];
  let pixels = 0;
  for (const bin of bins) {
    pixels += count[bin];
    for (let axis = 0; axis < 3; axis += 1) {
      const v = channelOf(bin, axis);
      if (v < lo[axis]) lo[axis] = v;
      if (v > hi[axis]) hi[axis] = v;
    }
  }
  // Green first on a tie: the eye tells greens apart best.
  let axis = 1;
  for (const other of [0, 2]) if (hi[other] - lo[other] > hi[axis] - lo[axis]) axis = other;
  return { bins, pixels, span: hi[axis] - lo[axis], axis };
};

/**
 * Median cut: the colours in use are split, again and again, across the
 * longest side of the fullest box that can still be split, until there are
 * `limit` boxes; each box becomes the average of the pixels in it.
 */
const reduce = (colors: Uint32Array, limit: number): { palette: number[]; indices: Uint8Array } => {
  const count = new Uint32Array(BINS);
  const sumR = new Float64Array(BINS);
  const sumG = new Float64Array(BINS);
  const sumB = new Float64Array(BINS);
  for (let i = 0; i < colors.length; i += 1) {
    const c = colors[i];
    if (c === CLEAR) continue;
    const bin = binOf(c);
    count[bin] += 1;
    sumR[bin] += c >> 16;
    sumG[bin] += (c >> 8) & 255;
    sumB[bin] += c & 255;
  }
  const used: number[] = [];
  for (let bin = 0; bin < BINS; bin += 1) if (count[bin]) used.push(bin);

  const boxes: Box[] = [boxOf(used, count)];
  while (boxes.length < limit) {
    let pick = -1;
    for (let i = 0; i < boxes.length; i += 1) {
      const b = boxes[i];
      if (b.bins.length < 2) continue;
      if (pick < 0 || b.pixels * (b.span + 1) > boxes[pick].pixels * (boxes[pick].span + 1)) pick = i;
    }
    if (pick < 0) break;
    const box = boxes[pick];
    const { axis } = box;
    const sorted = [...box.bins].sort((p, q) => channelOf(p, axis) - channelOf(q, axis) || p - q);
    // Half the pixels on each side, with at least one cell on both.
    let cut = 1;
    for (let run = count[sorted[0]]; cut < sorted.length - 1 && run < box.pixels / 2; cut += 1) run += count[sorted[cut]];
    boxes[pick] = boxOf(sorted.slice(0, cut), count);
    boxes.push(boxOf(sorted.slice(cut), count));
  }

  const palette = boxes.map((box) => {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const bin of box.bins) {
      r += sumR[bin];
      g += sumG[bin];
      b += sumB[bin];
    }
    return (Math.round(r / box.pixels) << 16) | (Math.round(g / box.pixels) << 8) | Math.round(b / box.pixels);
  });

  // Each cell goes to the palette colour nearest its own average, which is not always its box's.
  const nearest = new Uint8Array(BINS);
  for (const bin of used) {
    const r = sumR[bin] / count[bin];
    const g = sumG[bin] / count[bin];
    const b = sumB[bin] / count[bin];
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < palette.length; i += 1) {
      const p = palette[i];
      const dr = r - (p >> 16);
      const dg = g - ((p >> 8) & 255);
      const db = b - (p & 255);
      const dist = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
      if (dist < bestD) {
        bestD = dist;
        best = i;
      }
    }
    nearest[bin] = best;
  }
  const indices = new Uint8Array(colors.length);
  for (let i = 0; i < colors.length; i += 1) if (colors[i] !== CLEAR) indices[i] = nearest[binOf(colors[i])];
  return { palette, indices };
};

/** A frame's pixels as up to 256 colours and an index for every pixel. */
export const quantizeFrame = (img: Pixels, keepTransparency: boolean): IndexedFrame => {
  const colors = flatten(img, keepTransparency);
  let clear = false;
  if (keepTransparency) {
    for (let i = 0; i < colors.length; i += 1) {
      if (colors[i] === CLEAR) {
        clear = true;
        break;
      }
    }
  }
  reportProgress(0.2);
  const limit = clear ? 255 : 256;
  const { palette, indices } = exact(colors, limit) ?? reduce(colors, limit);
  let transparent = -1;
  if (clear) {
    transparent = palette.length;
    palette.push(0);
    for (let i = 0; i < colors.length; i += 1) if (colors[i] === CLEAR) indices[i] = transparent;
  }
  // A frame with nothing drawn at all still needs a colour to point at.
  if (!palette.length) palette.push(0xffffff);
  const table = new Uint8Array(palette.length * 3);
  palette.forEach((c, i) => {
    table[i * 3] = c >> 16;
    table[i * 3 + 1] = (c >> 8) & 255;
    table[i * 3 + 2] = c & 255;
  });
  return { width: img.width, height: img.height, palette: table, colors: palette.length, indices, transparent };
};

/* -------------------------------------------------------------------------
 * Compression
 * ---------------------------------------------------------------------- */

/** Bytes that grow as they are written. */
class Bytes {
  private buf = new Uint8Array(4096);
  length = 0;
  push(byte: number) {
    if (this.length === this.buf.length) {
      const next = new Uint8Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.length++] = byte;
  }
  /** What was written (a view: copy it to keep it). */
  view(): Uint8Array {
    return this.buf.subarray(0, this.length);
  }
}

/** Slots in the string table: a prime comfortably above the 4096 codes there can be. */
const HASH = 9973;

/**
 * GIF's LZW: the indices as variable-width codes, least significant bit
 * first, starting at `minCodeSize + 1` bits and growing to 12, with the
 * table cleared whenever it fills. Returns the raw code stream (not yet cut
 * into the format's 255-byte blocks).
 */
export const lzwEncode = (indices: Uint8Array, minCodeSize: number): Uint8Array => {
  const out = new Bytes();
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;
  let acc = 0;
  let bits = 0;
  const emit = (code: number) => {
    acc |= code << bits;
    bits += codeSize;
    while (bits >= 8) {
      out.push(acc & 255);
      acc >>>= 8;
      bits -= 8;
    }
  };

  // The strings seen so far: (the code of all but the last index, the last index) → their code.
  const keys = new Int32Array(HASH).fill(-1);
  const codes = new Uint16Array(HASH);

  emit(clearCode);
  if (indices.length) {
    let prefix = indices[0];
    const rows = Math.max(1, indices.length >> 6);
    for (let i = 1; i < indices.length; i += 1) {
      if (i % rows === 0) reportProgress(i / indices.length);
      const k = indices[i];
      const key = (prefix << 8) | k;
      let slot = ((k << 5) ^ prefix) % HASH;
      let found = -1;
      while (keys[slot] !== -1) {
        if (keys[slot] === key) {
          found = codes[slot];
          break;
        }
        slot = slot + 1 === HASH ? 0 : slot + 1;
      }
      if (found >= 0) {
        prefix = found;
        continue;
      }
      emit(prefix);
      if (nextCode === 4096) {
        // The table is full: start it again.
        emit(clearCode);
        keys.fill(-1);
        nextCode = endCode + 1;
        codeSize = minCodeSize + 1;
      } else {
        // The reader adds this string one code later than we do, so the width grows here.
        if (nextCode >= 1 << codeSize) codeSize += 1;
        keys[slot] = key;
        codes[slot] = nextCode;
        nextCode += 1;
      }
      prefix = k;
    }
    emit(prefix);
  }
  emit(endCode);
  if (bits > 0) out.push(acc & 255);
  return out.view().slice();
};

/* -------------------------------------------------------------------------
 * The file
 * ---------------------------------------------------------------------- */

/** A delay in ms as the file holds it: hundredths of a second. Under 2 is played as 10 by browsers. */
export const gifDelay = (ms: number): number => Math.min(65535, Math.max(2, Math.round(ms / 10)));

/** How many bits index a table of `colors` colours (1…8): tables come in powers of two. */
const tableBits = (colors: number) => {
  let bits = 1;
  while (1 << bits < colors) bits += 1;
  return bits;
};

/**
 * One frame of the file, complete: how long it shows and what happens to it
 * afterwards, where it sits (the whole picture), its colour table and its
 * compressed pixels.
 */
export const frameBlock = (frame: IndexedFrame, delayMs: number): Uint8Array => {
  const bits = tableBits(frame.colors);
  const minCodeSize = Math.max(2, bits);
  const data = lzwEncode(frame.indices, minCodeSize);
  const tableSize = (1 << bits) * 3;
  const blocks = Math.ceil(data.length / 255);
  const out = new Uint8Array(8 + 10 + tableSize + 1 + data.length + blocks + 1);
  let at = 0;
  const delay = gifDelay(delayMs);
  const clear = frame.transparent >= 0;
  // Graphic control: a frame with holes is wiped before the next one (2), a solid one is simply drawn over (1).
  out.set([0x21, 0xf9, 0x04, ((clear ? 2 : 1) << 2) | (clear ? 1 : 0), delay & 255, delay >> 8, clear ? frame.transparent : 0, 0x00], at);
  at += 8;
  // Image descriptor: the whole picture, with a colour table of its own.
  out.set([0x2c, 0, 0, 0, 0, frame.width & 255, frame.width >> 8, frame.height & 255, frame.height >> 8, 0x80 | (bits - 1)], at);
  at += 10;
  out.set(frame.palette, at);
  at += tableSize;
  out[at++] = minCodeSize;
  for (let from = 0; from < data.length; from += 255) {
    const size = Math.min(255, data.length - from);
    out[at++] = size;
    out.set(data.subarray(from, from + size), at);
    at += size;
  }
  out[at] = 0x00;
  return out;
};

/** A frame's pixels as its part of the file. The slow part: run it in a worker. */
export const encodeGifFrame = (img: Pixels, delayMs: number, keepTransparency: boolean): Uint8Array => {
  if (img.width < 1 || img.height < 1 || img.width > MAX_GIF_SIDE || img.height > MAX_GIF_SIDE) throw new Error(tr("animation.gif.aGifFrameHasToBe"));
  const indexed = progressSpan(0, 0.45, () => quantizeFrame(img, keepTransparency));
  return progressSpan(0.45, 1, () => frameBlock(indexed, delayMs));
};

/**
 * The start of the file: the signature, the picture's size and — unless it
 * plays just once — how often it repeats. `plays` is the number of times
 * the whole animation shows; 0 is forever.
 */
export const gifHeader = (width: number, height: number, plays: number): Uint8Array => {
  const head = [
    ...[..."GIF89a"].map((c) => c.charCodeAt(0)),
    width & 255,
    width >> 8,
    height & 255,
    height >> 8,
    // No shared colour table (each frame has its own); 8 bits a channel.
    0x70,
    0,
    0,
  ];
  if (plays === 1) return Uint8Array.from(head);
  // The file says how many times to *repeat*, after the first showing; 0 there too is forever.
  const repeats = plays <= 0 ? 0 : Math.min(65535, plays - 1);
  return Uint8Array.from([...head, 0x21, 0xff, 0x0b, ...[..."NETSCAPE2.0"].map((c) => c.charCodeAt(0)), 0x03, 0x01, repeats & 255, repeats >> 8, 0x00]);
};

export const GIF_TRAILER = Uint8Array.of(0x3b);
