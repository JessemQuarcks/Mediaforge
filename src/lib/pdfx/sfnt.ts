/**
 * Reading a font file — TrueType or OpenType, plain or wrapped as WOFF — for
 * what a PDF needs to carry it: which glyph each character is, how far each
 * glyph advances, the handful of measurements a font descriptor states, and
 * whether its licence lets it be embedded at all.
 *
 * Nothing is drawn from it here: the file itself goes into the PDF, whole,
 * and the reader's own rasteriser draws its outlines.
 */

/** Why a font file can't be embedded. */
export type FontProblem =
  /** Not a font file this reads (a collection, WOFF2, something else). */
  | "format"
  /** Tables missing or cut short. */
  | "damaged"
  /** The font's licence bits forbid embedding. */
  | "license";

export class FontError extends Error {
  constructor(public readonly problem: FontProblem) {
    super(problem);
  }
}

export interface PressFont {
  /** The PostScript name, as a PDF name can hold it. */
  name: string;
  family: string;
  /** TrueType outlines (`glyf`) or PostScript ones (`CFF `): they are embedded differently. */
  flavor: "truetype" | "cff";
  /** The font program, as an sfnt file. */
  bytes: Uint8Array;
  unitsPerEm: number;
  /** Font units, above and below the baseline (descent is negative). */
  ascent: number;
  descent: number;
  capHeight: number;
  bbox: [number, number, number, number];
  /** Degrees, counter-clockwise from upright (negative for a face that leans right). */
  italicAngle: number;
  /** 100–900. */
  weight: number;
  italic: boolean;
  fixedPitch: boolean;
  /** A variable font: one file for a range of weights. A PDF draws only its default (`weight`). */
  variable: boolean;
  glyphs: number;
  /** The glyph a character is drawn with; 0 when the font has none for it. */
  glyphOf: (codePoint: number) => number;
  /** How far a glyph advances, font units. */
  advanceOf: (glyph: number) => number;
}

const tag = (bytes: Uint8Array, at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/* -------------------------------------------------------------------------
 * WOFF
 * ---------------------------------------------------------------------- */

export const isWoff = (bytes: Uint8Array) => bytes.length > 44 && tag(bytes, 0) === "wOFF";

/**
 * A WOFF file as the sfnt it wraps: each table inflated and put back in
 * place. `inflate` undoes zlib (the browser's DecompressionStream, or
 * node's zlib under test).
 */
export const woffToSfnt = async (bytes: Uint8Array, inflate: (data: Uint8Array) => Promise<Uint8Array>): Promise<Uint8Array> => {
  if (!isWoff(bytes)) throw new FontError("format");
  const view = viewOf(bytes);
  const count = view.getUint16(12);
  if (count === 0 || 44 + count * 20 > bytes.length) throw new FontError("damaged");
  const tables: { tag: string; data: Uint8Array; checksum: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = 44 + i * 20;
    const offset = view.getUint32(at + 4);
    const stored = view.getUint32(at + 8);
    const length = view.getUint32(at + 12);
    if (offset + stored > bytes.length) throw new FontError("damaged");
    const raw = bytes.subarray(offset, offset + stored);
    const data = stored < length ? await inflate(raw) : raw;
    if (data.length !== length) throw new FontError("damaged");
    tables.push({ tag: tag(bytes, at), data, checksum: view.getUint32(at + 16) });
  }
  const size = 12 + count * 16 + tables.reduce((n, t) => n + ((t.data.length + 3) & ~3), 0);
  const out = new Uint8Array(size);
  const o = viewOf(out);
  o.setUint32(0, view.getUint32(4));
  o.setUint16(4, count);
  const power = 2 ** Math.floor(Math.log2(count));
  o.setUint16(6, power * 16);
  o.setUint16(8, Math.log2(power));
  o.setUint16(10, count * 16 - power * 16);
  let at = 12 + count * 16;
  tables.forEach((t, i) => {
    const rec = 12 + i * 16;
    for (let k = 0; k < 4; k += 1) out[rec + k] = t.tag.charCodeAt(k);
    o.setUint32(rec + 4, t.checksum);
    o.setUint32(rec + 8, at);
    o.setUint32(rec + 12, t.data.length);
    out.set(t.data, at);
    at += (t.data.length + 3) & ~3;
  });
  return out;
};

/* -------------------------------------------------------------------------
 * Tables
 * ---------------------------------------------------------------------- */

interface Table {
  offset: number;
  length: number;
}

const directory = (bytes: Uint8Array, view: DataView): Map<string, Table> => {
  const count = view.getUint16(4);
  if (count === 0 || 12 + count * 16 > bytes.length) throw new FontError("damaged");
  const tables = new Map<string, Table>();
  for (let i = 0; i < count; i += 1) {
    const at = 12 + i * 16;
    const offset = view.getUint32(at + 8);
    const length = view.getUint32(at + 12);
    if (offset + length > bytes.length) throw new FontError("damaged");
    tables.set(tag(bytes, at), { offset, length });
  }
  return tables;
};

/** A character map: the glyph for a code point, 0 for none. */
type CharMap = (codePoint: number) => number;

const format4 = (view: DataView, at: number): CharMap => {
  const segments = view.getUint16(at + 6) / 2;
  const ends = at + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const ranges = deltas + segments * 2;
  return (cp) => {
    if (cp > 0xffff) return 0;
    let lo = 0;
    let hi = segments - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (view.getUint16(ends + mid * 2) < cp) lo = mid + 1;
      else hi = mid;
    }
    if (lo >= segments || view.getUint16(starts + lo * 2) > cp) return 0;
    const range = view.getUint16(ranges + lo * 2);
    const delta = view.getUint16(deltas + lo * 2);
    if (range === 0) return (cp + delta) & 0xffff;
    const where = ranges + lo * 2 + range + (cp - view.getUint16(starts + lo * 2)) * 2;
    if (where + 2 > view.byteLength) return 0;
    const glyph = view.getUint16(where);
    return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
  };
};

const format12 = (view: DataView, at: number): CharMap => {
  const groups = view.getUint32(at + 12);
  const first = at + 16;
  return (cp) => {
    let lo = 0;
    let hi = groups - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const g = first + mid * 12;
      if (cp < view.getUint32(g)) hi = mid - 1;
      else if (cp > view.getUint32(g + 4)) lo = mid + 1;
      else return view.getUint32(g + 8) + (cp - view.getUint32(g));
    }
    return 0;
  };
};

/** The best Unicode character map the font has: the full range first, then the basic plane, then a symbol font's. */
const charMap = (view: DataView, table: Table): CharMap => {
  const count = view.getUint16(table.offset + 2);
  let best: { rank: number; map: CharMap } | null = null;
  for (let i = 0; i < count; i += 1) {
    const rec = table.offset + 4 + i * 8;
    const platform = view.getUint16(rec);
    const encoding = view.getUint16(rec + 2);
    const at = table.offset + view.getUint32(rec + 4);
    if (at + 8 > view.byteLength) continue;
    const format = view.getUint16(at);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    const symbol = platform === 3 && encoding === 0;
    if (format === 12 && unicode) {
      if (!best || best.rank < 3) best = { rank: 3, map: format12(view, at) };
    } else if (format === 4 && unicode) {
      if (!best || best.rank < 2) best = { rank: 2, map: format4(view, at) };
    } else if (format === 4 && symbol && !best) {
      // A symbol font keeps its characters at U+F000 and up.
      const map = format4(view, at);
      best = { rank: 1, map: (cp) => map(cp) || (cp < 0x100 ? map(0xf000 + cp) : 0) };
    }
  }
  if (!best) throw new FontError("format");
  return best.map;
};

/** A name from the `name` table: Windows (UTF-16) first, then Macintosh. */
const nameOf = (bytes: Uint8Array, view: DataView, table: Table | undefined, id: number): string => {
  if (!table) return "";
  const count = view.getUint16(table.offset + 2);
  const strings = table.offset + view.getUint16(table.offset + 4);
  let mac = "";
  for (let i = 0; i < count; i += 1) {
    const rec = table.offset + 6 + i * 12;
    if (view.getUint16(rec + 6) !== id) continue;
    const platform = view.getUint16(rec);
    const length = view.getUint16(rec + 8);
    const at = strings + view.getUint16(rec + 10);
    if (at + length > bytes.length) continue;
    if (platform === 3 || platform === 0) {
      let out = "";
      for (let k = 0; k + 1 < length; k += 2) out += String.fromCharCode(view.getUint16(at + k));
      if (out) return out;
    } else if (platform === 1 && !mac) {
      for (let k = 0; k < length; k += 1) mac += String.fromCharCode(bytes[at + k]);
    }
  }
  return mac;
};

/** Whether a `CFF ` table is CID-keyed: its glyphs are then numbered by a character collection, not in file order. */
const cidKeyed = (bytes: Uint8Array, table: Table): boolean => {
  const end = table.offset + table.length;
  let at = table.offset + bytes[table.offset + 2];
  /** An INDEX: where its data starts, each item's offset in it, and where it ends. */
  const index = (start: number) => {
    const count = (bytes[start] << 8) | bytes[start + 1];
    if (count === 0) return { items: [] as [number, number][], next: start + 2 };
    const size = bytes[start + 2];
    const offset = (i: number) => {
      let v = 0;
      for (let k = 0; k < size; k += 1) v = (v << 8) | bytes[start + 3 + i * size + k];
      return v;
    };
    const base = start + 3 + (count + 1) * size - 1;
    const items: [number, number][] = [];
    for (let i = 0; i < count; i += 1) items.push([base + offset(i), base + offset(i + 1)]);
    return { items, next: base + offset(count) };
  };
  if (at + 2 > end) return false;
  const names = index(at);
  at = names.next;
  if (at + 2 > end) return false;
  const top = index(at).items[0];
  if (!top) return false;
  // The Top DICT: operands, then an operator; ROS (12 30) marks a CID-keyed font.
  for (let p = top[0]; p < top[1] && p < end; ) {
    const b = bytes[p];
    if (b === 12) {
      if (bytes[p + 1] === 30) return true;
      p += 2;
    } else if (b <= 21) p += 1;
    else if (b === 28) p += 3;
    else if (b === 29) p += 5;
    else if (b === 30) {
      p += 1;
      while (p < top[1] && (bytes[p] & 0x0f) !== 0x0f && bytes[p] >> 4 !== 0x0f) p += 1;
      p += 1;
    } else if (b >= 247 && b <= 254) p += 2;
    else p += 1;
  }
  return false;
};

/** A font's name as a PDF name holds it: letters, digits and hyphens. */
const pdfSafe = (name: string) => name.replace(/[^A-Za-z0-9-]+/g, "").slice(0, 100);

/**
 * The font in an sfnt file (a .ttf or .otf, or a WOFF already unwrapped).
 * Throws `FontError` for what can't be embedded, and why.
 */
export const parseFont = (bytes: Uint8Array): PressFont => {
  if (bytes.length < 12) throw new FontError("damaged");
  const view = viewOf(bytes);
  const signature = view.getUint32(0);
  const kind = tag(bytes, 0);
  // A collection holds several fonts; WOFF2 is a compression of its own.
  if (kind === "ttcf" || kind === "wOF2" || kind === "wOFF") throw new FontError("format");
  if (signature !== 0x00010000 && kind !== "true" && kind !== "OTTO") throw new FontError("format");
  const tables = directory(bytes, view);
  const need = (name: string): Table => {
    const t = tables.get(name);
    if (!t) throw new FontError("damaged");
    return t;
  };
  const head = need("head");
  const hhea = need("hhea");
  const hmtx = need("hmtx");
  const maxp = need("maxp");
  const cmap = need("cmap");
  const cff = tables.get("CFF ");
  if (!cff && !tables.has("glyf")) throw new FontError("format");
  if (cff && cidKeyed(bytes, cff)) throw new FontError("format");

  const unitsPerEm = view.getUint16(head.offset + 18);
  if (unitsPerEm < 16 || unitsPerEm > 16384) throw new FontError("damaged");
  const bbox: [number, number, number, number] = [view.getInt16(head.offset + 36), view.getInt16(head.offset + 38), view.getInt16(head.offset + 40), view.getInt16(head.offset + 42)];
  const macStyle = view.getUint16(head.offset + 44);
  const glyphs = view.getUint16(maxp.offset + 4);
  const metrics = view.getUint16(hhea.offset + 34);
  if (metrics === 0 || hmtx.length < metrics * 4) throw new FontError("damaged");

  const os2 = tables.get("OS/2");
  // Bit 1 alone: "restricted licence embedding" — the font may not travel inside a document.
  if (os2 && os2.length >= 10 && (view.getUint16(os2.offset + 8) & 0x000f) === 0x0002) throw new FontError("license");
  const typo = os2 && os2.length >= 72;
  const ascent = typo ? view.getInt16(os2.offset + 68) : view.getInt16(hhea.offset + 4);
  const descent = typo ? view.getInt16(os2.offset + 70) : view.getInt16(hhea.offset + 6);
  const capHeight = os2 && os2.length >= 90 && view.getUint16(os2.offset) >= 2 ? view.getInt16(os2.offset + 88) : Math.round(ascent * 0.7);
  const weight = os2 && os2.length >= 6 ? Math.min(900, Math.max(100, view.getUint16(os2.offset + 4))) : macStyle & 1 ? 700 : 400;
  const post = tables.get("post");
  const italicAngle = post && post.length >= 16 ? view.getInt32(post.offset + 4) / 65536 : 0;
  const italic = !!(macStyle & 2) || (os2 && os2.length >= 64 ? !!(view.getUint16(os2.offset + 62) & 1) : false) || italicAngle !== 0;

  const names = tables.get("name");
  const family = nameOf(bytes, view, names, 16) || nameOf(bytes, view, names, 1);
  // i18n-ignore: a made-up PostScript name, for a font that states none.
  const name = pdfSafe(nameOf(bytes, view, names, 6)) || pdfSafe(`${family}${weight >= 600 ? "-Bold" : ""}${italic ? "Italic" : ""}`) || "Font";
  const map = charMap(view, cmap);

  return {
    name,
    family,
    flavor: cff ? "cff" : "truetype",
    bytes,
    unitsPerEm,
    ascent,
    descent,
    capHeight,
    bbox,
    italicAngle,
    weight,
    italic,
    fixedPitch: !!post && post.length >= 16 && view.getUint32(post.offset + 12) !== 0,
    variable: tables.has("fvar"),
    glyphs,
    glyphOf: (cp) => {
      const g = map(cp);
      return g < glyphs ? g : 0;
    },
    advanceOf: (glyph) => view.getUint16(hmtx.offset + Math.min(Math.max(glyph, 0), metrics - 1) * 4),
  };
};

/**
 * Whether type can be set from the characters alone, one glyph each, left
 * to right — what this writer does. Scripts that join, reorder or stack
 * their letters (Arabic, Hebrew, the Indic scripts, Thai, combining marks)
 * are shaped by the browser, and are embedded as it drew them.
 */
export const simpleScript = (text: string): boolean => {
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number;
    if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) return false;
    if (cp >= 0x0300 && cp <= 0x036f) return false;
    if (cp >= 0x0590 && cp <= 0x08ff) return false;
    if (cp >= 0x0900 && cp <= 0x0fff) return false;
    if (cp >= 0x1000 && cp <= 0x109f) return false;
    if (cp >= 0x1780 && cp <= 0x18af) return false;
    if (cp >= 0x200b && cp <= 0x200f) return false;
    if (cp >= 0x202a && cp <= 0x202e) return false;
    if (cp >= 0xfb1d && cp <= 0xfdff) return false;
    if (cp >= 0xfe00 && cp <= 0xfe0f) return false;
    if (cp >= 0xfe70 && cp <= 0xfeff) return false;
    if (cp >= 0x1f000) return false;
  }
  return true;
};

/** Whether the font has a glyph for every character of the text. */
export const covers = (font: Pick<PressFont, "glyphOf">, text: string): boolean => {
  for (const ch of text) if (font.glyphOf(ch.codePointAt(0) as number) === 0) return false;
  return true;
};
