/**
 * For tests: a small TrueType font built in memory — a square for every
 * character asked for, each with an advance of its own — so the font
 * reader and the embedder are tested on a file whose right answers are
 * known, without a font file in the repository.
 */

export interface TestFontOptions {
  family?: string;
  /** The PostScript name. */
  name?: string;
  /** The characters it has glyphs for, in glyph order from 1 (0 is .notdef). */
  chars?: string;
  weight?: number;
  italic?: boolean;
  /** OS/2 fsType: 2 forbids embedding. */
  fsType?: number;
  unitsPerEm?: number;
  /** A variable font: it carries an (empty) `fvar` table. */
  variable?: boolean;
}

/** The advance of glyph `g` of a test font, font units. */
export const testAdvance = (glyph: number, unitsPerEm = 1000) => (glyph === 0 ? unitsPerEm / 2 : Math.round(unitsPerEm * (0.4 + (glyph % 5) * 0.1)));

const bytesOf = (size: number) => {
  const out = new Uint8Array(size);
  return { out, view: new DataView(out.buffer) };
};

const utf16 = (text: string) => {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i += 1) new DataView(out.buffer).setUint16(i * 2, text.charCodeAt(i));
  return out;
};

// i18n-ignore: font names inside a test font.
export const testFont = ({ family = "Test Sans", name = "TestSans-Regular", chars = " ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,-", weight = 400, italic = false, fsType = 0, unitsPerEm = 1000, variable = false }: TestFontOptions = {}): Uint8Array => {
  const codes = [...new Set([...chars].map((c) => c.codePointAt(0) as number))].filter((c) => c <= 0xffff).sort((a, b) => a - b);
  const glyphOf = new Map(codes.map((c, i) => [c, i + 1]));
  const glyphs = codes.length + 1;

  const head = bytesOf(54);
  head.view.setUint32(0, 0x00010000);
  head.view.setUint32(12, 0x5f0f3cf5);
  head.view.setUint16(18, unitsPerEm);
  head.view.setInt16(36, 0);
  head.view.setInt16(38, -200);
  head.view.setInt16(40, unitsPerEm);
  head.view.setInt16(42, 800);
  head.view.setUint16(44, (weight >= 600 ? 1 : 0) | (italic ? 2 : 0));
  head.view.setInt16(50, 1); // long offsets in `loca`

  const hhea = bytesOf(36);
  hhea.view.setUint32(0, 0x00010000);
  hhea.view.setInt16(4, 800);
  hhea.view.setInt16(6, -200);
  hhea.view.setUint16(34, glyphs);

  const maxp = bytesOf(32);
  maxp.view.setUint32(0, 0x00010000);
  maxp.view.setUint16(4, glyphs);

  const hmtx = bytesOf(glyphs * 4);
  for (let g = 0; g < glyphs; g += 1) hmtx.view.setUint16(g * 4, testAdvance(g, unitsPerEm));

  // One segment for each run of consecutive characters, and the closing one.
  const runs: [number, number][] = [];
  for (const c of codes) {
    const last = runs[runs.length - 1];
    if (last && last[1] === c - 1) last[1] = c;
    else runs.push([c, c]);
  }
  const segments = runs.length + 1;
  const sub = bytesOf(16 + segments * 8);
  sub.view.setUint16(0, 4);
  sub.view.setUint16(2, sub.out.length);
  sub.view.setUint16(6, segments * 2);
  runs.forEach(([start, end], i) => {
    sub.view.setUint16(14 + i * 2, end);
    sub.view.setUint16(16 + segments * 2 + i * 2, start);
    sub.view.setUint16(16 + segments * 4 + i * 2, ((glyphOf.get(start) as number) - start) & 0xffff);
  });
  sub.view.setUint16(14 + runs.length * 2, 0xffff);
  sub.view.setUint16(16 + segments * 2 + runs.length * 2, 0xffff);
  sub.view.setUint16(16 + segments * 4 + runs.length * 2, 1);
  const cmap = bytesOf(12 + sub.out.length);
  cmap.view.setUint16(2, 1);
  cmap.view.setUint16(4, 3);
  cmap.view.setUint16(6, 1);
  cmap.view.setUint32(8, 12);
  cmap.out.set(sub.out, 12);

  const os2 = bytesOf(96);
  os2.view.setUint16(0, 4);
  os2.view.setUint16(4, weight);
  os2.view.setUint16(8, fsType);
  os2.view.setUint16(62, italic ? 1 : 0x40);
  os2.view.setInt16(68, 750);
  os2.view.setInt16(70, -250);
  os2.view.setInt16(88, 700);

  const post = bytesOf(32);
  post.view.setUint32(0, 0x00030000);
  post.view.setInt32(4, italic ? -12 * 65536 : 0);

  const strings: [number, Uint8Array][] = [
    [1, utf16(family)],
    // i18n-ignore
    [4, utf16(`${family}${weight >= 600 ? " Bold" : ""}${italic ? " Italic" : ""}`)],
    [6, utf16(name)],
  ];
  const nameTable = bytesOf(6 + strings.length * 12 + strings.reduce((n, [, s]) => n + s.length, 0));
  nameTable.view.setUint16(2, strings.length);
  nameTable.view.setUint16(4, 6 + strings.length * 12);
  let at = 0;
  strings.forEach(([id, s], i) => {
    const rec = 6 + i * 12;
    nameTable.view.setUint16(rec, 3);
    nameTable.view.setUint16(rec + 2, 1);
    nameTable.view.setUint16(rec + 4, 0x409);
    nameTable.view.setUint16(rec + 6, id);
    nameTable.view.setUint16(rec + 8, s.length);
    nameTable.view.setUint16(rec + 10, at);
    nameTable.out.set(s, 6 + strings.length * 12 + at);
    at += s.length;
  });

  // Every glyph but .notdef: a square, as wide as its advance less a little.
  const GLYPH = 36;
  const glyf = bytesOf((glyphs - 1) * GLYPH);
  const loca = bytesOf((glyphs + 1) * 4);
  for (let g = 1; g < glyphs; g += 1) {
    const o = (g - 1) * GLYPH;
    const side = Math.round(testAdvance(g, unitsPerEm) * 0.8);
    glyf.view.setInt16(o, 1);
    glyf.view.setInt16(o + 2, 50);
    glyf.view.setInt16(o + 4, 0);
    glyf.view.setInt16(o + 6, 50 + side);
    glyf.view.setInt16(o + 8, 700);
    glyf.view.setUint16(o + 10, 3);
    glyf.view.setUint16(o + 12, 0);
    for (let k = 0; k < 4; k += 1) glyf.out[o + 14 + k] = 1;
    [50, side, 0, -side].forEach((dx, k) => glyf.view.setInt16(o + 18 + k * 2, dx));
    [0, 0, 700, 0].forEach((dy, k) => glyf.view.setInt16(o + 26 + k * 2, dy));
    loca.view.setUint32(g * 4, o);
    loca.view.setUint32((g + 1) * 4, o + GLYPH);
  }

  const tables: [string, Uint8Array][] = [
    ["OS/2", os2.out],
    ["cmap", cmap.out],
    ...(variable ? [["fvar", new Uint8Array(16)] as [string, Uint8Array]] : []),
    ["glyf", glyf.out],
    ["head", head.out],
    ["hhea", hhea.out],
    ["hmtx", hmtx.out],
    ["loca", loca.out],
    ["maxp", maxp.out],
    ["name", nameTable.out],
    ["post", post.out],
  ];
  const size = 12 + tables.length * 16 + tables.reduce((n, [, t]) => n + ((t.length + 3) & ~3), 0);
  const font = bytesOf(size);
  font.view.setUint32(0, 0x00010000);
  font.view.setUint16(4, tables.length);
  let offset = 12 + tables.length * 16;
  tables.forEach(([tag, data], i) => {
    const rec = 12 + i * 16;
    for (let k = 0; k < 4; k += 1) font.out[rec + k] = tag.charCodeAt(k);
    font.view.setUint32(rec + 8, offset);
    font.view.setUint32(rec + 12, data.length);
    font.out.set(data, offset);
    offset += (data.length + 3) & ~3;
  });
  return font.out;
};

/** A font file as the data: URL an uploaded font is kept as. */
export const fontDataUrl = (bytes: Uint8Array, mime = "font/ttf"): string => {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 1) raw += String.fromCharCode(bytes[i]);
  return `data:${mime};base64,${btoa(raw)}`;
};
