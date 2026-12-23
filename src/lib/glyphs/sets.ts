/**
 * Window ▸ Glyphs: the characters a label needs and a keyboard doesn't
 * type — the typographer's quotes and dashes, spaces of set widths,
 * fractions, currency, the symbols packaging carries (℮, ♻, ™, ©, °) — in
 * sets, each with its name so it can be found by searching. A font uploaded
 * to the design also lists everything it has (see `fontCharacters`).
 */
import { tr } from "../../i18n";

export type GlyphSetId = "font" | "recent" | "punctuation" | "spaces" | "symbols" | "math" | "currency" | "arrows" | "latin" | "latinExtended" | "greek" | "shapes";

export interface GlyphSet {
  id: GlyphSetId;
  label: string;
  /** Code points, in the order shown. Empty for the sets worked out when shown (the font's, the recent ones). */
  codes: number[];
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const chars = (s: string) => [...s].map((c) => c.codePointAt(0) as number);

/**
 * Names for the characters of the curated sets, by code point: what a search
 * finds them by. English: they are the characters' Unicode names, shortened
 * to what a designer would type.
 */
// i18n-ignore: Unicode character names.
export const GLYPH_NAMES: Record<number, string> = {
  0x0009: "tab",
  0x00a0: "no-break space",
  0x2002: "en space",
  0x2003: "em space",
  0x2007: "figure space",
  0x2008: "punctuation space",
  0x2009: "thin space",
  0x200a: "hair space",
  0x202f: "narrow no-break space",
  0x200b: "zero width space",
  0x00ad: "soft hyphen (discretionary hyphen)",
  0x2011: "non-breaking hyphen",
  0x2060: "word joiner",
  0x2018: "left single quotation mark",
  0x2019: "right single quotation mark, apostrophe",
  0x201a: "single low-9 quotation mark",
  0x201c: "left double quotation mark",
  0x201d: "right double quotation mark",
  0x201e: "double low-9 quotation mark",
  0x2039: "single left-pointing angle quotation mark (guillemet)",
  0x203a: "single right-pointing angle quotation mark (guillemet)",
  0x00ab: "left-pointing double angle quotation mark (guillemet)",
  0x00bb: "right-pointing double angle quotation mark (guillemet)",
  0x2010: "hyphen",
  0x2012: "figure dash",
  0x2013: "en dash",
  0x2014: "em dash",
  0x2015: "horizontal bar",
  0x2026: "horizontal ellipsis",
  0x00b7: "middle dot",
  0x2022: "bullet",
  0x2023: "triangular bullet",
  0x2043: "hyphen bullet",
  0x25e6: "white bullet",
  0x2032: "prime (minutes, feet)",
  0x2033: "double prime (seconds, inches)",
  0x2030: "per mille sign",
  0x2031: "per ten thousand sign",
  0x2020: "dagger",
  0x2021: "double dagger",
  0x00a7: "section sign",
  0x00b6: "pilcrow (paragraph sign)",
  0x00a1: "inverted exclamation mark",
  0x00bf: "inverted question mark",
  0x2044: "fraction slash",
  0x203d: "interrobang",
  0x00a9: "copyright sign",
  0x00ae: "registered sign",
  0x2122: "trade mark sign",
  0x2117: "sound recording copyright",
  0x2120: "service mark",
  0x2116: "numero sign",
  0x212e: "estimated sign (e-mark)",
  0x00b0: "degree sign",
  0x2103: "degree celsius",
  0x2109: "degree fahrenheit",
  0x00b5: "micro sign",
  0x2113: "script small l (litre)",
  0x2126: "ohm sign",
  0x2318: "place of interest sign (command)",
  0x2713: "check mark",
  0x2714: "heavy check mark",
  0x2717: "ballot x",
  0x2718: "heavy ballot x",
  0x2610: "ballot box",
  0x2611: "ballot box with check",
  0x2612: "ballot box with x",
  0x2605: "black star",
  0x2606: "white star",
  0x2665: "black heart suit",
  0x2661: "white heart suit",
  0x2666: "black diamond suit",
  0x2663: "black club suit",
  0x2660: "black spade suit",
  0x267b: "recycling symbol",
  0x2672: "universal recycling symbol",
  0x26a0: "warning sign",
  0x2622: "radioactive sign",
  0x2623: "biohazard sign",
  0x2620: "skull and crossbones (poison)",
  0x2744: "snowflake (keep frozen)",
  0x2602: "umbrella (keep dry)",
  0x2600: "sun (keep away from sunlight)",
  0x260e: "black telephone",
  0x2709: "envelope",
  0x2702: "scissors (cut here)",
  0x2704: "white scissors",
  0x270e: "pencil",
  0x2640: "female sign",
  0x2642: "male sign",
  0x267f: "wheelchair symbol",
  0x2615: "hot beverage",
  0x00b1: "plus-minus sign",
  0x00d7: "multiplication sign",
  0x00f7: "division sign",
  0x2212: "minus sign",
  0x2213: "minus-or-plus sign",
  0x2248: "almost equal to",
  0x2260: "not equal to",
  0x2261: "identical to",
  0x2264: "less-than or equal to",
  0x2265: "greater-than or equal to",
  0x221e: "infinity",
  0x221a: "square root",
  0x2211: "n-ary summation",
  0x220f: "n-ary product",
  0x2202: "partial differential",
  0x2206: "increment (delta)",
  0x2207: "nabla",
  0x2208: "element of",
  0x2229: "intersection",
  0x222a: "union",
  0x222b: "integral",
  0x2234: "therefore",
  0x2205: "empty set",
  0x2300: "diameter sign",
  0x00bc: "vulgar fraction one quarter",
  0x00bd: "vulgar fraction one half",
  0x00be: "vulgar fraction three quarters",
  0x2150: "vulgar fraction one seventh",
  0x2151: "vulgar fraction one ninth",
  0x2152: "vulgar fraction one tenth",
  0x2153: "vulgar fraction one third",
  0x2154: "vulgar fraction two thirds",
  0x2155: "vulgar fraction one fifth",
  0x2156: "vulgar fraction two fifths",
  0x2157: "vulgar fraction three fifths",
  0x2158: "vulgar fraction four fifths",
  0x2159: "vulgar fraction one sixth",
  0x215a: "vulgar fraction five sixths",
  0x215b: "vulgar fraction one eighth",
  0x215c: "vulgar fraction three eighths",
  0x215d: "vulgar fraction five eighths",
  0x215e: "vulgar fraction seven eighths",
  0x2070: "superscript zero",
  0x00b9: "superscript one",
  0x00b2: "superscript two",
  0x00b3: "superscript three",
  0x2074: "superscript four",
  0x2075: "superscript five",
  0x2076: "superscript six",
  0x2077: "superscript seven",
  0x2078: "superscript eight",
  0x2079: "superscript nine",
  0x207a: "superscript plus",
  0x207b: "superscript minus",
  0x2080: "subscript zero",
  0x2081: "subscript one",
  0x2082: "subscript two",
  0x2083: "subscript three",
  0x2084: "subscript four",
  0x2085: "subscript five",
  0x2086: "subscript six",
  0x2087: "subscript seven",
  0x2088: "subscript eight",
  0x2089: "subscript nine",
  0x00aa: "feminine ordinal indicator",
  0x00ba: "masculine ordinal indicator",
  0x0024: "dollar sign",
  0x00a2: "cent sign",
  0x00a3: "pound sign",
  0x00a4: "currency sign",
  0x00a5: "yen sign",
  0x20ac: "euro sign",
  0x20a3: "french franc sign",
  0x20a4: "lira sign",
  0x20a6: "naira sign",
  0x20a8: "rupee sign",
  0x20a9: "won sign",
  0x20aa: "new sheqel sign",
  0x20ab: "dong sign",
  0x20ad: "kip sign",
  0x20ae: "tugrik sign",
  0x20b1: "peso sign",
  0x20b2: "guarani sign",
  0x20b4: "hryvnia sign",
  0x20b5: "cedi sign",
  0x20b8: "tenge sign",
  0x20b9: "indian rupee sign",
  0x20ba: "turkish lira sign",
  0x20bd: "ruble sign",
  0x20be: "lari sign",
  0x20bf: "bitcoin sign",
  0x2190: "leftwards arrow",
  0x2191: "upwards arrow",
  0x2192: "rightwards arrow",
  0x2193: "downwards arrow",
  0x2194: "left right arrow",
  0x2195: "up down arrow",
  0x2196: "north west arrow",
  0x2197: "north east arrow",
  0x2198: "south east arrow",
  0x2199: "south west arrow",
  0x21a9: "leftwards arrow with hook (return)",
  0x21aa: "rightwards arrow with hook",
  0x21b5: "downwards arrow with corner leftwards (enter)",
  0x21bb: "clockwise open circle arrow",
  0x21ba: "anticlockwise open circle arrow",
  0x21d0: "leftwards double arrow",
  0x21d2: "rightwards double arrow (implies)",
  0x21d4: "left right double arrow",
  0x2794: "heavy wide-headed rightwards arrow",
  0x27a1: "black rightwards arrow",
  0x25a0: "black square",
  0x25a1: "white square",
  0x25aa: "black small square",
  0x25ab: "white small square",
  0x25b2: "black up-pointing triangle",
  0x25b3: "white up-pointing triangle",
  0x25b6: "black right-pointing triangle",
  0x25bc: "black down-pointing triangle",
  0x25c0: "black left-pointing triangle",
  0x25c6: "black diamond",
  0x25c7: "white diamond",
  0x25cb: "white circle",
  0x25cf: "black circle",
  0x25ce: "bullseye",
  0x25d0: "circle with left half black",
  0x2b24: "black large circle",
  0x2b1b: "black large square",
  0x2b1c: "white large square",
};

/** The invisible characters, shown in the panel by a short tag rather than as themselves. */
// i18n-ignore: typographers' abbreviations.
export const INVISIBLE: Record<number, string> = {
  0x0009: "TAB",
  0x00a0: "NBSP",
  0x2002: "EN",
  0x2003: "EM",
  0x2007: "FIG",
  0x2008: "PUNC",
  0x2009: "THIN",
  0x200a: "HAIR",
  0x202f: "NNBSP",
  0x200b: "ZWSP",
  0x00ad: "SHY",
  0x2060: "WJ",
};

const named = (from: number, to: number) => range(from, to).filter((c) => GLYPH_NAMES[c]);

export const GLYPH_SETS: GlyphSet[] = [
  { id: "font", get label() { return tr("glyphs.sets.entireFont"); }, codes: [] },
  { id: "recent", get label() { return tr("glyphs.sets.recent"); }, codes: [] },
  {
    id: "punctuation",
    get label() { return tr("glyphs.sets.punctuation"); },
    codes: chars("‘’‚“”„‹›«»‐‒–—―…·•‣⁃◦′″‰‱†‡§¶¡¿⁄‽"),
  },
  {
    id: "spaces",
    get label() { return tr("glyphs.sets.spaces"); },
    codes: [0x0009, 0x00a0, 0x202f, 0x2002, 0x2003, 0x2007, 0x2008, 0x2009, 0x200a, 0x200b, 0x2060, 0x00ad, 0x2011],
  },
  {
    id: "symbols",
    get label() { return tr("glyphs.sets.symbols"); },
    codes: chars("©®™℗℠№℮°℃℉µℓΩ✓✔✗✘☐☑☒★☆♥♡♦♣♠♻♲⚠☢☣☠❄☂☀☎✉✂✄✎♀♂♿☕⌘"),
  },
  {
    id: "math",
    get label() { return tr("glyphs.sets.mathAndFractions"); },
    codes: [
      ...chars("±×÷−∓≈≠≡≤≥∞√∑∏∂∆∇∈∩∪∫∴∅⌀"),
      ...chars("¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒"),
      ...chars("⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉ªº"),
    ],
  },
  { id: "currency", get label() { return tr("glyphs.sets.currency"); }, codes: [...chars("$¢£¤¥€"), ...named(0x20a0, 0x20c0).filter((c) => c !== 0x20ac)] },
  { id: "arrows", get label() { return tr("glyphs.sets.arrows"); }, codes: [...range(0x2190, 0x2199), ...chars("↩↪↵↻↺⇐⇒⇔➔➡")] },
  { id: "shapes", get label() { return tr("glyphs.sets.shapes"); }, codes: chars("■□▪▫▲△▶▼◀◆◇○●◎◐⬤⬛⬜") },
  { id: "latin", get label() { return tr("glyphs.sets.latin1"); }, codes: range(0x00c0, 0x00ff) },
  { id: "latinExtended", get label() { return tr("glyphs.sets.latinExtendedA"); }, codes: range(0x0100, 0x017f) },
  { id: "greek", get label() { return tr("glyphs.sets.greek"); }, codes: [...range(0x0391, 0x03a1), ...range(0x03a3, 0x03a9), ...range(0x03b1, 0x03c9)] },
];

export const hex = (code: number) => `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;

/** A character's name, as far as is known. */
export const glyphName = (code: number): string => GLYPH_NAMES[code] ?? "";

/**
 * Whether a character answers a search: its name, its code ("U+00E9",
 * "e9", "0xe9") or the character itself.
 */
export const matchesSearch = (code: number, query: string): boolean => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (String.fromCodePoint(code) === query.trim()) return true;
  const bare = q.replace(/^(u\+|0x|\\u)/, "");
  if (/^[0-9a-f]{2,6}$/.test(bare) && parseInt(bare, 16) === code) return true;
  return glyphName(code).toLowerCase().includes(q);
};

/** Every character searched, when the search runs over all sets: each once, in set order. */
export const allCuratedCodes = (): number[] => {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const set of GLYPH_SETS) for (const c of set.codes) if (!seen.has(c)) (seen.add(c), out.push(c));
  return out;
};

/* -------------------------------------------------------------------------
 * Recently used
 * ---------------------------------------------------------------------- */

const RECENT_KEY = "label-number-generator:glyphs:recent";
const MAX_RECENT = 32;

export const recentGlyphs = (): number[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((c): c is number => Number.isInteger(c) && c > 0 && c <= 0x10ffff).slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
};

/** The character first among the recent ones. */
export const rememberGlyph = (code: number): number[] => {
  const next = [code, ...recentGlyphs().filter((c) => c !== code)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Private browsing, full storage: the list lasts as long as the page.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("glyphs:recent"));
  return next;
};

/* -------------------------------------------------------------------------
 * A font's own characters
 * ---------------------------------------------------------------------- */

/**
 * Every character a font has a glyph for, in code order, from its character
 * map: the Basic Multilingual Plane (where type for labels lives), less the
 * control and private-use codes.
 */
export const fontCharacters = (glyphOf: (code: number) => number): number[] => {
  const out: number[] = [];
  for (let c = 0x20; c <= 0xfffd; c += 1) {
    if ((c >= 0x7f && c < 0xa0) || (c >= 0xd800 && c <= 0xf8ff)) continue;
    if (glyphOf(c) > 0) out.push(c);
  }
  return out;
};
