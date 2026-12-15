import { tr } from "../../i18n";
/**
 * QR Code (ISO/IEC 18004, model 2) encoder: text in, a square grid of dark
 * and light modules out. Versions 1–40, all four error-correction levels,
 * numeric / alphanumeric / byte (UTF-8) modes, and the mask chosen by the
 * standard's penalty rules. Pure.
 */

export type QrErrorLevel = "L" | "M" | "Q" | "H";

export const QR_ERROR_LEVELS: { value: QrErrorLevel; label: string }[] = [
  { value: "L", get label() { return tr("barcode.qr.low7"); } },
  { value: "M", get label() { return tr("barcode.qr.medium15"); } },
  { value: "Q", get label() { return tr("barcode.qr.quartile25"); } },
  { value: "H", get label() { return tr("barcode.qr.high30"); } },
];

export interface QrCode {
  version: number;
  /** Modules per side: 17 + 4 × version. */
  size: number;
  /** Row-major, 1 = dark. */
  modules: Uint8Array;
}

const LEVEL_INDEX: Record<QrErrorLevel, number> = { L: 0, M: 1, Q: 2, H: 3 };
/** The two bits the format information carries for each level. */
const FORMAT_BITS: Record<QrErrorLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };

/** Error-correction codewords per block, by level then version (index 0 unused). */
// prettier-ignore
const ECC_PER_BLOCK: number[][] = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];

/** Error-correction blocks, by level then version. */
// prettier-ignore
const BLOCKS: number[][] = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

export const QR_MAX_VERSION = 40;

/** Modules left for codewords once the function patterns are placed. */
const rawModules = (version: number): number => {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (version >= 7) n -= 36;
  }
  return n;
};

/** Data codewords a version holds at a level. */
export const qrDataCodewords = (version: number, level: QrErrorLevel): number => {
  const l = LEVEL_INDEX[level];
  return Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[l][version] * BLOCKS[l][version];
};

/* ---------- segments ---------- */

type Mode = "numeric" | "alphanumeric" | "byte";
const ALPHANUMERIC = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
const MODE_BITS: Record<Mode, number> = { numeric: 1, alphanumeric: 2, byte: 4 };
const COUNT_BITS: Record<Mode, [number, number, number]> = { numeric: [10, 12, 14], alphanumeric: [9, 11, 13], byte: [8, 16, 16] };
const countBits = (mode: Mode, version: number) => COUNT_BITS[mode][version <= 9 ? 0 : version <= 26 ? 1 : 2];

/** The most compact single mode that can hold all of `text`. */
export const qrMode = (text: string): Mode =>
  /^\d+$/.test(text) ? "numeric" : [...text].every((c) => ALPHANUMERIC.includes(c)) && text !== "" ? "alphanumeric" : "byte";

const utf8 = (text: string): number[] => {
  const out: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0) as number;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
};

class Bits {
  readonly bits: number[] = [];
  put(value: number, length: number) {
    for (let i = length - 1; i >= 0; i -= 1) this.bits.push((value >>> i) & 1);
  }
}

interface Segment {
  mode: Mode;
  /** Characters (numeric, alphanumeric) or bytes. */
  count: number;
  data: number[];
}

const segmentOf = (text: string): Segment => {
  const mode = qrMode(text);
  const b = new Bits();
  if (mode === "numeric") {
    for (let i = 0; i < text.length; i += 3) {
      const part = text.slice(i, i + 3);
      b.put(Number(part), part.length * 3 + 1);
    }
    return { mode, count: text.length, data: b.bits };
  }
  if (mode === "alphanumeric") {
    for (let i = 0; i + 1 < text.length; i += 2) b.put(ALPHANUMERIC.indexOf(text[i]) * 45 + ALPHANUMERIC.indexOf(text[i + 1]), 11);
    if (text.length % 2) b.put(ALPHANUMERIC.indexOf(text[text.length - 1]), 6);
    return { mode, count: text.length, data: b.bits };
  }
  const bytes = utf8(text);
  for (const v of bytes) b.put(v, 8);
  return { mode, count: bytes.length, data: b.bits };
};

/** Bits the segment takes in a version, or Infinity when its length doesn't fit the count field. */
const segmentBits = (seg: Segment, version: number): number => {
  const cc = countBits(seg.mode, version);
  return seg.count >= 2 ** cc ? Infinity : 4 + cc + seg.data.length;
};

/** The smallest version that holds `text` at `level`, or null when even version 40 can't. */
export const qrVersionFor = (text: string, level: QrErrorLevel): number | null => {
  const seg = segmentOf(text);
  for (let v = 1; v <= QR_MAX_VERSION; v += 1) {
    if (segmentBits(seg, v) <= qrDataCodewords(v, level) * 8) return v;
  }
  return null;
};

/* ---------- Reed–Solomon over GF(256), polynomial 0x11D ---------- */

const gfMul = (x: number, y: number): number => {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
};

const rsDivisor = (degree: number): number[] => {
  const out = new Array<number>(degree).fill(0);
  out[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      out[j] = gfMul(out[j], root);
      if (j + 1 < degree) out[j] ^= out[j + 1];
    }
    root = gfMul(root, 2);
  }
  return out;
};

const rsRemainder = (data: number[], divisor: number[]): number[] => {
  const out = divisor.map(() => 0);
  for (const b of data) {
    const factor = b ^ (out.shift() as number);
    out.push(0);
    divisor.forEach((coef, i) => {
      out[i] ^= gfMul(coef, factor);
    });
  }
  return out;
};

/** Data codewords → all codewords: split into blocks, each given its error correction, then interleaved. */
const withErrorCorrection = (data: number[], version: number, level: QrErrorLevel): number[] => {
  const l = LEVEL_INDEX[level];
  const blocks = BLOCKS[l][version];
  const ecc = ECC_PER_BLOCK[l][version];
  const raw = Math.floor(rawModules(version) / 8);
  const short = blocks - (raw % blocks);
  const shortLen = Math.floor(raw / blocks);
  const divisor = rsDivisor(ecc);
  const parts: number[][] = [];
  for (let i = 0, k = 0; i < blocks; i += 1) {
    const dat = data.slice(k, k + shortLen - ecc + (i < short ? 0 : 1));
    k += dat.length;
    const rem = rsRemainder(dat, divisor);
    // A short block gets a placeholder so every block is the same length below.
    if (i < short) dat.push(0);
    parts.push(dat.concat(rem));
  }
  const out: number[] = [];
  for (let i = 0; i < parts[0].length; i += 1) {
    parts.forEach((block, j) => {
      if (i !== shortLen - ecc || j >= short) out.push(block[i]);
    });
  }
  return out;
};

/* ---------- the grid ---------- */

const alignmentPositions = (version: number, size: number): number[] => {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((size - 13) / (count * 2 - 2)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < count; pos -= step) out.splice(1, 0, pos);
  return out;
};

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** The standard's four penalty rules: how hard a masked grid is to read. */
const penalty = (m: Uint8Array, size: number): number => {
  let score = 0;
  const at = (x: number, y: number) => m[y * size + x];
  // The 1:1:3:1:1 finder look-alike with four light modules on one side, as 11-module windows.
  const A = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const B = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  for (let pass = 0; pass < 2; pass += 1) {
    const get = pass === 0 ? at : (x: number, y: number) => at(y, x);
    for (let y = 0; y < size; y += 1) {
      // Rule 1: runs of five or more of one colour.
      let run = 1;
      for (let x = 1; x <= size; x += 1) {
        if (x < size && get(x, y) === get(x - 1, y)) run += 1;
        else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      // Rule 3.
      for (let x = 0; x + 11 <= size; x += 1) {
        let a = true;
        let b = true;
        for (let k = 0; k < 11 && (a || b); k += 1) {
          const v = get(x + k, y);
          if (v !== A[k]) a = false;
          if (v !== B[k]) b = false;
        }
        if (a) score += 40;
        if (b) score += 40;
      }
    }
  }
  // Rule 2: 2 × 2 blocks of one colour.
  for (let y = 0; y + 1 < size; y += 1) {
    for (let x = 0; x + 1 < size; x += 1) {
      const v = at(x, y);
      if (v === at(x + 1, y) && v === at(x, y + 1) && v === at(x + 1, y + 1)) score += 3;
    }
  }
  // Rule 4: how far the dark share is from half.
  let dark = 0;
  for (let i = 0; i < m.length; i += 1) dark += m[i];
  score += Math.floor(Math.abs((dark * 20) / m.length - 10)) * 10;
  return score;
};

/**
 * Encode `text` as a QR Code at (at least) the given error-correction level,
 * in the smallest version that holds it. Null when it is too long for any.
 */
export const encodeQr = (text: string, level: QrErrorLevel = "M"): QrCode | null => {
  const seg = segmentOf(text);
  const version = qrVersionFor(text, level);
  if (version === null) return null;
  const size = version * 4 + 17;
  const capacity = qrDataCodewords(version, level) * 8;

  // The bit stream: mode, count, data, terminator, padding.
  const b = new Bits();
  b.put(MODE_BITS[seg.mode], 4);
  b.put(seg.count, countBits(seg.mode, version));
  b.bits.push(...seg.data);
  b.put(0, Math.min(4, capacity - b.bits.length));
  b.put(0, (8 - (b.bits.length % 8)) % 8);
  for (let pad = 0xec; b.bits.length < capacity; pad ^= 0xec ^ 0x11) b.put(pad, 8);
  const data: number[] = [];
  for (let i = 0; i < b.bits.length; i += 8) {
    let v = 0;
    for (let k = 0; k < 8; k += 1) v = (v << 1) | b.bits[i + k];
    data.push(v);
  }
  const codewords = withErrorCorrection(data, version, level);

  const modules = new Uint8Array(size * size);
  const reserved = new Uint8Array(size * size);
  const set = (x: number, y: number, dark: boolean | number) => {
    modules[y * size + x] = dark ? 1 : 0;
    reserved[y * size + x] = 1;
  };

  // Timing patterns, then the three finders (with their separators) over them.
  for (let i = 0; i < size; i += 1) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, d !== 2 && d !== 4);
      }
    }
  }
  const align = alignmentPositions(version, size);
  align.forEach((cx, i) => {
    align.forEach((cy, j) => {
      // Not where the finders are.
      const last = align.length - 1;
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    });
  });

  const drawFormat = (mask: number) => {
    const d = (FORMAT_BITS[level] << 3) | mask;
    let rem = d;
    for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((d << 10) | rem) ^ 0x5412;
    const bit = (i: number) => (bits >>> i) & 1;
    for (let i = 0; i <= 5; i += 1) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i += 1) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, bit(i));
    set(8, size - 8, 1);
  };
  drawFormat(0);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const a = size - 11 + (i % 3);
      const c = Math.floor(i / 3);
      set(a, c, (bits >>> i) & 1);
      set(c, a, (bits >>> i) & 1);
    }
  }

  // Codewords, zig-zagging up and down two-module columns from the bottom right.
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (reserved[y * size + x] || i >= codewords.length * 8) continue;
        modules[y * size + x] = (codewords[i >>> 3] >>> (7 - (i & 7))) & 1;
        i += 1;
      }
    }
  }

  const applyMask = (mask: number) => {
    const f = MASKS[mask];
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (!reserved[y * size + x] && f(x, y)) modules[y * size + x] ^= 1;
      }
    }
  };
  let best = 0;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    applyMask(mask);
    drawFormat(mask);
    const score = penalty(modules, size);
    if (score < bestScore) {
      bestScore = score;
      best = mask;
    }
    applyMask(mask); // XOR again: undone
  }
  applyMask(best);
  drawFormat(best);
  return { version, size, modules };
};
