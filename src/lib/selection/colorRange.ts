/**
 * Select ▸ Color Range: a selection of every pixel whose colour is like the
 * colours sampled — or every red, every highlight, every skin tone — with a
 * soft edge instead of the magic wand's hard one.
 *
 * Colours are compared the way eyes compare them, in CIE L*a*b*: a distance
 * of about 2 is the smallest difference most people can see, whatever the
 * colour. `tolerance` is how far a colour may be from a sampled one and still
 * be selected outright; `fuzziness` is how far beyond that the selection
 * fades out, so the edge between selected and not follows the picture's own
 * colour transitions instead of a hard line.
 *
 * Pure: no document, no React. The picture is read once (`prepareColorRange`)
 * and every slider move only re-runs `colorRangeMask`.
 */
import type { Rgba } from "./wand";
import { tr } from "../../i18n";

/** What a colour range selects. */
export type ColorRangeKind =
  | "sampled"
  | "reds"
  | "yellows"
  | "greens"
  | "cyans"
  | "blues"
  | "magentas"
  | "highlights"
  | "midtones"
  | "shadows"
  | "skin";

export const COLOR_RANGE_KINDS: { value: ColorRangeKind; label: string }[] = [
  { value: "sampled", get label() { return tr("selection.colorRange.sampledColors"); } },
  { value: "reds", get label() { return tr("common.reds"); } },
  { value: "yellows", get label() { return tr("common.yellows"); } },
  { value: "greens", get label() { return tr("common.greens"); } },
  { value: "cyans", get label() { return tr("common.cyans"); } },
  { value: "blues", get label() { return tr("common.blues"); } },
  { value: "magentas", get label() { return tr("common.magentas"); } },
  { value: "highlights", get label() { return tr("common.highlights"); } },
  { value: "midtones", get label() { return tr("common.midtones"); } },
  { value: "shadows", get label() { return tr("common.shadows"); } },
  { value: "skin", get label() { return tr("selection.colorRange.skinTones"); } },
];

export const isToneKind = (k: ColorRangeKind) => k === "highlights" || k === "midtones" || k === "shadows";
export const isHueKind = (k: ColorRangeKind) => k === "reds" || k === "yellows" || k === "greens" || k === "cyans" || k === "blues" || k === "magentas";

/** A sampled colour: to select (`add`) or to keep out (`subtract`), and where on the label it was picked. */
export interface ColorSample {
  rgb: [number, number, number];
  subtract: boolean;
  /** Where it was picked, as fractions of the label's width and height (0–1). For localized clusters. */
  at: { u: number; v: number };
}

export interface ColorRangeSettings {
  kind: ColorRangeKind;
  /** Sampled colors only. */
  samples: ColorSample[];
  /** Colour distance (ΔE) selected outright around each sampled colour, 0–100. */
  tolerance: number;
  /** How far beyond the tolerance the selection fades out (ΔE), 0–200. For tones, the fade in levels. */
  fuzziness: number;
  /** Only select near where each colour was sampled. */
  localized: boolean;
  /** With `localized`: how far from its sample a colour is still selected, % of the label's diagonal. */
  range: number;
  /** Tones: levels (0–255) at or below which a pixel is a shadow, and at or above which a highlight. */
  shadows: number;
  highlights: number;
  invert: boolean;
}

export const DEFAULT_COLOR_RANGE: ColorRangeSettings = {
  kind: "sampled",
  samples: [],
  tolerance: 10,
  fuzziness: 40,
  localized: false,
  range: 30,
  shadows: 65,
  highlights: 190,
  invert: false,
};

export const MAX_SAMPLES = 64;

/* ---------------------------------------------------------------------
 * Colour
 * ------------------------------------------------------------------ */

/** sRGB 0–255 → linear light, as a 256-entry table. */
const LINEAR = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    const c = i / 255;
    t[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return t;
})();

const labF = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (t * 24389) / 27 / 116 + 16 / 116);

/** sRGB (D65) → CIE L*a*b*. */
export const rgbToLab = (r: number, g: number, b: number): [number, number, number] => {
  const R = LINEAR[r & 255];
  const G = LINEAR[g & 255];
  const B = LINEAR[b & 255];
  const x = labF((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047);
  const y = labF(0.2126729 * R + 0.7151522 * G + 0.072175 * B);
  const z = labF((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};

/** Hue (0–360), saturation and value (0–1), as in HSB. */
export const rgbToHsv = (r: number, g: number, b: number): [number, number, number] => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, max === 0 ? 0 : d / max, max / 255];
};

export const toHex = ([r, g, b]: [number, number, number]) => `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** Rec. 709 luma, 0–255. */
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/* ---------------------------------------------------------------------
 * Sampling
 * ------------------------------------------------------------------ */

/** The eyedropper's sample: one pixel, or the average of a square around it. */
export type SampleSize = 1 | 3 | 5 | 11 | 31;

export const SAMPLE_SIZES: { value: SampleSize; label: string }[] = [
  { value: 1, get label() { return tr("selection.colorRange.pointSample"); } },
  { value: 3, get label() { return tr("selection.colorRange.n3ByAverage"); } },
  { value: 5, get label() { return tr("selection.colorRange.n5ByAverage"); } },
  { value: 11, get label() { return tr("selection.colorRange.n11ByAverage"); } },
  { value: 31, get label() { return tr("selection.colorRange.n31ByAverage"); } },
];

/**
 * The colour at pixel (x, y): the pixel itself, or the average of the
 * `size` × `size` square around it, weighted by opacity so the transparent
 * pixels at an edge don't pull it towards black. Null where there is nothing
 * there (outside the picture, or wholly transparent).
 */
export const sampleColor = (img: Rgba, x: number, y: number, size: SampleSize = 1): [number, number, number] | null => {
  const px = Math.floor(x);
  const py = Math.floor(y);
  if (px < 0 || py < 0 || px >= img.width || py >= img.height) return null;
  const half = (size - 1) >> 1;
  let r = 0;
  let g = 0;
  let b = 0;
  let w = 0;
  for (let yy = Math.max(0, py - half); yy <= Math.min(img.height - 1, py + half); yy += 1) {
    for (let xx = Math.max(0, px - half); xx <= Math.min(img.width - 1, px + half); xx += 1) {
      const i = (yy * img.width + xx) * 4;
      const a = img.data[i + 3];
      r += img.data[i] * a;
      g += img.data[i + 1] * a;
      b += img.data[i + 2] * a;
      w += a;
    }
  }
  if (w === 0) return null;
  return [Math.round(r / w), Math.round(g / w), Math.round(b / w)];
};

/* ---------------------------------------------------------------------
 * The picture, read once
 * ------------------------------------------------------------------ */

export interface PreparedImage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  /** Which of `colors` each pixel is. */
  index: Uint32Array;
  /** The picture's distinct colours: r, g, b each. */
  colors: Uint8Array;
  /** …and the same in L*, a*, b*. */
  lab: Float32Array;
}

/**
 * Everything colour range needs from a picture, worked out once: its
 * distinct colours, in L*a*b*, and which of them each pixel is. Artwork has
 * a few thousand colours over millions of pixels, so every later step works
 * out each colour once and looks the pixels up.
 */
export const prepareColorRange = (img: Rgba): PreparedImage => {
  const n = img.width * img.height;
  const d = img.data;
  const index = new Uint32Array(n);
  const seen = new Map<number, number>();
  const rgb: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const key = (d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2];
    let at = seen.get(key);
    if (at === undefined) {
      at = seen.size;
      seen.set(key, at);
      rgb.push(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    }
    index[i] = at;
  }
  const colors = Uint8Array.from(rgb);
  const lab = new Float32Array(colors.length);
  for (let c = 0; c < colors.length; c += 3) lab.set(rgbToLab(colors[c], colors[c + 1], colors[c + 2]), c);
  return { width: img.width, height: img.height, rgba: d, index, colors, lab };
};

/* ---------------------------------------------------------------------
 * The mask
 * ------------------------------------------------------------------ */

/** 1 inside `inner`, fading smoothly to 0 at `inner + soft`. */
const falloff = (d: number, inner: number, soft: number): number => {
  if (d <= inner) return 1;
  if (soft <= 0 || d >= inner + soft) return 0;
  const t = (d - inner) / soft;
  return 1 - t * t * (3 - 2 * t);
};

/** How far apart two hues are, degrees (0–180). */
const hueGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

const HUE_CENTRES: Partial<Record<ColorRangeKind, number>> = { reds: 0, yellows: 60, greens: 120, cyans: 180, blues: 240, magentas: 300 };

/** How much a pixel belongs to a colour family: its hue near the family's, and enough colour to have one. */
const hueScore = (centre: number, r: number, g: number, b: number) => {
  const [h, s, v] = rgbToHsv(r, g, b);
  const byHue = falloff(hueGap(h, centre), 15, 30);
  if (byHue === 0) return 0;
  // Greys have no hue to speak of; nor has near-black.
  return byHue * Math.min(1, s * 2.5) * Math.min(1, v * 5);
};

/** How much a pixel is a shadow, a midtone or a highlight. */
const toneScore = (kind: ColorRangeKind, l: number, s: ColorRangeSettings) => {
  const soft = Math.max(0, s.fuzziness) / 2;
  const lo = Math.min(s.shadows, s.highlights);
  const hi = Math.max(s.shadows, s.highlights);
  if (kind === "shadows") return falloff(l - lo, 0, soft);
  if (kind === "highlights") return falloff(hi - l, 0, soft);
  // Midtones: everything between the two, fading out past each.
  return Math.min(falloff(lo - l, 0, soft), falloff(l - hi, 0, soft));
};

/** Skin of any shade: the chroma box (YCbCr) skin falls in, with soft walls that fuzziness widens. */
const skinScore = (r: number, g: number, b: number, fuzziness: number) => {
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  const soft = 4 + fuzziness / 8;
  const inBox = (v: number, lo: number, hi: number) => (v < lo ? falloff(lo - v, 0, soft) : v > hi ? falloff(v - hi, 0, soft) : 1);
  const y = luma(r, g, b);
  return inBox(cb, 80, 125) * inBox(cr, 136, 170) * falloff(40 - y, 0, 20);
};

interface PreparedSample {
  L: number;
  a: number;
  b: number;
  /** Pixel position, for localized clusters. */
  x: number;
  y: number;
}

const prepareSamples = (samples: ColorSample[], subtract: boolean, img: PreparedImage, localized: boolean): PreparedSample[] => {
  const out: PreparedSample[] = [];
  for (const s of samples.slice(0, MAX_SAMPLES)) {
    if (s.subtract !== subtract) continue;
    // Rounded as the picture's own colours are stored, so a sampled colour matches its own pixels exactly.
    const [L, a, b] = rgbToLab(s.rgb[0], s.rgb[1], s.rgb[2]).map(Math.fround);
    const p = { L, a, b, x: s.at.u * img.width, y: s.at.v * img.height };
    // The same colour twice is one test, unless where it was picked matters.
    if (!localized && out.some((q) => (q.L - L) ** 2 + (q.a - a) ** 2 + (q.b - b) ** 2 < 0.25)) continue;
    out.push(p);
  }
  return out;
};

/** How strongly a colour at distance² `d2` from a sample is selected. */
const colorScore = (d2: number, inner: number, soft: number) => falloff(Math.sqrt(d2), inner, soft);

/** For each of the picture's colours, how much the sampled colours (the nearest of them) select it. */
const scoreColors = (img: PreparedImage, list: PreparedSample[], inner: number, soft: number): Float32Array => {
  const { lab } = img;
  const out = new Float32Array(lab.length / 3);
  if (list.length === 0) return out;
  for (let c = 0; c < out.length; c += 1) {
    const L = lab[c * 3];
    const A = lab[c * 3 + 1];
    const B = lab[c * 3 + 2];
    let best = Infinity;
    for (const s of list) {
      const d2 = (L - s.L) ** 2 + (A - s.a) ** 2 + (B - s.b) ** 2;
      if (d2 < best) best = d2;
    }
    out[c] = colorScore(best, inner, soft);
  }
  return out;
};

/** For each of the picture's colours, how much one sample selects it. */
const scoreColorsFor = (img: PreparedImage, s: PreparedSample, inner: number, soft: number): Float32Array => scoreColors(img, [s], inner, soft);

/** With localized clusters: the strongest pull of any sample on pixel (x, y) of colour `c`, its colour match times its nearness. */
const localScore = (list: PreparedSample[], tables: Float32Array[], c: number, x: number, y: number, reach: number): number => {
  let score = 0;
  for (let k = 0; k < list.length; k += 1) {
    const m = tables[k][c];
    if (m <= score) continue;
    const s = list[k];
    const dist = Math.hypot(x - s.x, y - s.y);
    if (dist >= reach) continue;
    // Full strength near the sample, fading to nothing at the edge of its reach.
    const v = m * falloff(dist, reach * 0.5, reach * 0.5);
    if (v > score) score = v;
  }
  return score;
};

/** For each of the picture's colours, how much a preset (a colour family, a tone, skin) selects it. */
const presetColors = (img: PreparedImage, s: ColorRangeSettings): Float32Array => {
  const { colors } = img;
  const out = new Float32Array(colors.length / 3);
  const centre = HUE_CENTRES[s.kind];
  for (let c = 0; c < out.length; c += 1) {
    const r = colors[c * 3];
    const g = colors[c * 3 + 1];
    const b = colors[c * 3 + 2];
    out[c] = centre !== undefined ? hueScore(centre, r, g, b) : isToneKind(s.kind) ? toneScore(s.kind, luma(r, g, b), s) : skinScore(r, g, b, Math.max(0, s.fuzziness));
  }
  return out;
};

/**
 * The colour range of `img`, as coverage 0–255 per pixel. Transparent pixels
 * count as having no colour: they are never selected (and always selected
 * when inverted).
 */
export const colorRangeMask = (img: PreparedImage, s: ColorRangeSettings): Uint8ClampedArray => {
  const { width, height, rgba, index } = img;
  const n = width * height;
  const out = new Uint8ClampedArray(n);
  const inner = Math.max(0, s.tolerance);
  const soft = Math.max(0, s.fuzziness);
  const sampled = s.kind === "sampled";
  const adds = sampled ? prepareSamples(s.samples, false, img, s.localized) : [];
  const subs = sampled ? prepareSamples(s.samples, true, img, s.localized) : [];

  // Sampled colours with nothing sampled select nothing.
  if (sampled && adds.length === 0) return s.invert ? out.fill(255) : out;

  const reach = sampled && s.localized ? (Math.max(0, s.range) / 100) * Math.hypot(width, height) : 0;
  if (reach > 0) {
    const addTables = adds.map((x) => scoreColorsFor(img, x, inner, soft));
    const subTables = subs.map((x) => scoreColorsFor(img, x, inner, soft));
    for (let i = 0; i < n; i += 1) {
      const alpha = rgba[i * 4 + 3];
      let v = 0;
      if (alpha > 0) {
        const c = index[i];
        const x = i % width;
        const y = (i - x) / width;
        v = localScore(adds, addTables, c, x, y, reach);
        if (v > 0 && subs.length) v *= 1 - localScore(subs, subTables, c, x, y, reach);
        v *= alpha / 255;
      }
      const q = Math.round(v * 255);
      out[i] = s.invert ? 255 - q : q;
    }
    return out;
  }

  // Everywhere alike: each colour is worked out once, then looked up per pixel.
  const table = sampled ? scoreColors(img, adds, inner, soft) : presetColors(img, s);
  if (subs.length) {
    const away = scoreColors(img, subs, inner, soft);
    for (let c = 0; c < table.length; c += 1) table[c] *= 1 - away[c];
  }
  const levels = new Uint8Array(table.length);
  for (let c = 0; c < table.length; c += 1) levels[c] = Math.round(table[c] * 255);
  for (let i = 0; i < n; i += 1) {
    const alpha = rgba[i * 4 + 3];
    const q = alpha === 255 ? levels[index[i]] : Math.round((levels[index[i]] * alpha) / 255);
    out[i] = s.invert ? 255 - q : q;
  }
  return out;
};

/** How much of a mask is selected, 0–1. */
export const maskCoverage = (mask: Uint8ClampedArray): number => {
  let sum = 0;
  for (let i = 0; i < mask.length; i += 1) sum += mask[i];
  return mask.length ? sum / (mask.length * 255) : 0;
};

/* ---------------------------------------------------------------------
 * Settings read back (actions)
 * ------------------------------------------------------------------ */

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** Settings from storage or a file, made safe. */
export const normalizeColorRange = (v: unknown): ColorRangeSettings => {
  const d = DEFAULT_COLOR_RANGE;
  if (!isRec(v)) return { ...d, samples: [] };
  const kind = COLOR_RANGE_KINDS.some((k) => k.value === v.kind) ? (v.kind as ColorRangeKind) : d.kind;
  const samples: ColorSample[] = [];
  for (const raw of Array.isArray(v.samples) ? v.samples.slice(0, MAX_SAMPLES) : []) {
    if (!isRec(raw) || !Array.isArray(raw.rgb) || raw.rgb.length !== 3 || !raw.rgb.every((c) => typeof c === "number" && Number.isFinite(c))) continue;
    const at = isRec(raw.at) ? raw.at : {};
    samples.push({
      rgb: raw.rgb.map((c: number) => Math.round(Math.min(255, Math.max(0, c)))) as [number, number, number],
      subtract: raw.subtract === true,
      at: { u: num(at.u, 0.5, 0, 1), v: num(at.v, 0.5, 0, 1) },
    });
  }
  return {
    kind,
    samples,
    tolerance: num(v.tolerance, d.tolerance, 0, 100),
    fuzziness: num(v.fuzziness, d.fuzziness, 0, 200),
    localized: v.localized === true,
    range: num(v.range, d.range, 0, 100),
    shadows: num(v.shadows, d.shadows, 0, 255),
    highlights: num(v.highlights, d.highlights, 0, 255),
    invert: v.invert === true,
  };
};

/** The settings in words, for the Actions panel and History. */
export const describeColorRange = (s: ColorRangeSettings): string => {
  const kind = COLOR_RANGE_KINDS.find((k) => k.value === s.kind)?.label ?? s.kind;
  const parts: string[] = [];
  if (s.kind === "sampled") {
    const add = s.samples.filter((x) => !x.subtract).length;
    const sub = s.samples.length - add;
    parts.push(tr("selection.colorRange.addColourSubTakenOutColours", { add, sub: sub ? sub : "", sub2: !!(sub) }), `tolerance ${Math.round(s.tolerance)}`, `fuzziness ${Math.round(s.fuzziness)}`);
    if (s.localized) parts.push(`localized ${Math.round(s.range)} %`);
  } else if (isToneKind(s.kind)) {
    parts.push(s.kind === "midtones" ? `${Math.round(s.shadows)}–${Math.round(s.highlights)}` : s.kind === "shadows" ? tr("selection.colorRange.upToShadows", { shadows: Math.round(s.shadows) }) : tr("selection.colorRange.fromHighlights", { highlights: Math.round(s.highlights) }), tr("selection.colorRange.fuzzinessFuzziness", { fuzziness: Math.round(s.fuzziness) }));
  } else if (s.kind === "skin") parts.push(tr("selection.colorRange.fuzzinessFuzziness", { fuzziness: Math.round(s.fuzziness) }));
  if (s.invert) parts.push("inverted");
  return tr("selection.colorRange.colorRangePartsKind", { kind: s.kind === "sampled" ? "" : kind, isSampled: s.kind === "sampled", parts: parts.length ? parts.join(", ") : "", count: !!(parts.length) });
};
