/**
 * Colour vision deficiency: what a colour looks like to someone missing one
 * kind of cone — protanopia (no long-wave, "red" cones), deuteranopia (no
 * medium-wave, "green") and tritanopia (no short-wave, "blue") — and, with a
 * severity below 100 %, the milder anomalous forms (protanomaly,
 * deuteranomaly, tritanomaly), which are far more common.
 *
 * The model is Brettel, Viénot & Mollon (1997), the reference the others are
 * measured against. A dichromat sees only two of the three cone signals, so
 * every colour along a line where only the missing cone's signal changes (a
 * "confusion line") looks the same. Which colour it looks like is fixed by
 * what dichromats with one normal eye report: neutrals look neutral, and two
 * spectral colours look as they do to everyone else — 475 and 575 nm (a blue
 * and a yellow) for the red–green deficiencies, 485 and 660 nm (a cyan and a
 * red) for tritanopia. Those span two half-planes in cone space; a colour is
 * moved along its confusion line onto the one on its side.
 *
 * The matrices are worked out here from those anchors and the cone
 * fundamentals rather than copied from somewhere, so the properties the
 * model rests on can be checked (see color.test.ts): anchors and neutrals
 * map to themselves, a confusion line collapses to one colour, simulating
 * twice changes nothing.
 *
 * The neutral is the display's white (D65), not the equal-energy white of
 * the paper, so that white stays exactly white on screen. Milder forms are
 * the simulation mixed with normal vision in linear light, as severity says
 * — the usual approximation, close to Machado et al. (2009) for the
 * red–green forms.
 *
 * Everything is in the editor's working space, sRGB.
 */
import type { Vec3 } from "./spaces";
import { toEncoded, toLinear } from "./spaces";
import { tr } from "../../i18n";

export type Deficiency = "protanopia" | "deuteranopia" | "tritanopia";
/** What the canvas is seen as: normal colour vision or one of the deficiencies. */
export type Vision = "normal" | Deficiency;

export const DEFICIENCIES: readonly Deficiency[] = ["protanopia", "deuteranopia", "tritanopia"];
export const VISIONS: readonly Vision[] = ["normal", ...DEFICIENCIES];

export const isVision = (v: unknown): v is Vision => typeof v === "string" && (VISIONS as readonly string[]).includes(v);

/** The viewers' names, short ("Deuteranopia"). */
export const VISION_LABELS: Record<Vision, string> = {
  get normal() { return tr("cvd.normalVision"); },
  get protanopia() { return tr("cvd.protanopia"); },
  get deuteranopia() { return tr("cvd.deuteranopia"); },
  get tritanopia() { return tr("cvd.tritanopia"); },
};

/** …and as the menu lists them, saying what each is. */
export const VISION_MENU_LABELS: Record<Vision, string> = {
  get normal() { return tr("cvd.menuNormalVision"); },
  get protanopia() { return tr("cvd.menuProtanopia"); },
  get deuteranopia() { return tr("cvd.menuDeuteranopia"); },
  get tritanopia() { return tr("cvd.menuTritanopia"); },
};

/** The next viewer in turn, for View ▸ Color Vision ▸ Next. */
export const nextVision = (v: Vision): Vision => VISIONS[(VISIONS.indexOf(v) + 1) % VISIONS.length];

type Mat3 = readonly number[];

const mul = (a: Mat3, b: Mat3): number[] => {
  const out = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) for (let k = 0; k < 3; k += 1) out[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return out;
};

const apply = (m: Mat3, v: Vec3): Vec3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];

const invert = (m: Mat3): number[] => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
};

const cross = (p: Vec3, q: Vec3): Vec3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];

/** Linear sRGB → CIE 1931 XYZ, D65 (IEC 61966-2-1). */
const RGB_TO_XYZ: Mat3 = [0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.072175, 0.0193339, 0.119192, 0.9503041];
/** XYZ → cone excitations L, M, S: Smith & Pokorny's fundamentals, the ones Brettel and Viénot used. */
const XYZ_TO_LMS: Mat3 = [0.15514, 0.54312, -0.03286, -0.15514, 0.45684, 0.03286, 0, 0, 0.00801];

/** Linear sRGB → LMS, and back. */
export const RGB_TO_LMS: Mat3 = mul(XYZ_TO_LMS, RGB_TO_XYZ);
export const LMS_TO_RGB: Mat3 = invert(RGB_TO_LMS);

/** Points of the spectrum locus, CIE 1931 x, y: the colours a dichromat sees as everyone does. */
const SPECTRUM: Record<number, [number, number]> = {
  475: [0.1096, 0.0868],
  485: [0.0687, 0.2007],
  575: [0.4788, 0.5202],
  660: [0.73, 0.27],
};

const lmsOfWavelength = (nm: number): Vec3 => {
  const [x, y] = SPECTRUM[nm];
  return apply(XYZ_TO_LMS, [x / y, 1, (1 - x - y) / y]);
};

/** Which cone each deficiency lacks (0 L, 1 M, 2 S) and the wavelengths it still sees truly. */
const MODEL: Record<Deficiency, { missing: 0 | 1 | 2; anchors: [number, number] }> = {
  protanopia: { missing: 0, anchors: [475, 575] },
  deuteranopia: { missing: 1, anchors: [475, 575] },
  tritanopia: { missing: 2, anchors: [485, 660] },
};

/**
 * A dichromat's view as two linear maps in linear sRGB, one for each side of
 * the plane through the neutral axis and the missing cone's axis: `side`
 * says which (positive: the first anchor's).
 */
export interface Dichromat {
  deficiency: Deficiency;
  /** Linear sRGB → linear sRGB, row-major, for the first anchor's side and the second's. */
  first: number[];
  second: number[];
  /** Normal of the plane between the sides, in linear sRGB. */
  side: Vec3;
}

const WHITE_LMS: Vec3 = apply(RGB_TO_LMS, [1, 1, 1]);

/** The projection onto the plane through the origin, white and `anchor`, along the missing cone's axis, in LMS. */
const projection = (missing: 0 | 1 | 2, anchor: Vec3): number[] => {
  const n = cross(WHITE_LMS, anchor);
  const p = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  // The missing signal becomes whatever puts the colour on the plane: n · q = 0.
  for (let j = 0; j < 3; j += 1) p[missing * 3 + j] = j === missing ? 0 : -n[j] / n[missing];
  return p;
};

export const dichromat = (deficiency: Deficiency): Dichromat => {
  const { missing, anchors } = MODEL[deficiency];
  const a1 = lmsOfWavelength(anchors[0]);
  const a2 = lmsOfWavelength(anchors[1]);
  const axis: Vec3 = [0, 0, 0];
  axis[missing] = 1;
  // The plane between the two half-planes holds the neutral axis and the missing cone's axis.
  let sep = cross(WHITE_LMS, axis);
  if (dot(sep, a1) < 0) sep = [-sep[0], -sep[1], -sep[2]];
  const toRgb = (p: number[]) => mul(LMS_TO_RGB, mul(p, RGB_TO_LMS));
  // n · (T rgb) = (Tᵀ n) · rgb.
  const T = RGB_TO_LMS;
  const side: Vec3 = [T[0] * sep[0] + T[3] * sep[1] + T[6] * sep[2], T[1] * sep[0] + T[4] * sep[1] + T[7] * sep[2], T[2] * sep[0] + T[5] * sep[1] + T[8] * sep[2]];
  return { deficiency, first: toRgb(projection(missing, a1)), second: toRgb(projection(missing, a2)), side };
};

const DICHROMATS: Record<Deficiency, Dichromat> = {
  protanopia: dichromat("protanopia"),
  deuteranopia: dichromat("deuteranopia"),
  tritanopia: dichromat("tritanopia"),
};

/** A simulation ready to run: the two maps already mixed with normal vision by severity. */
export interface VisionSim {
  deficiency: Deficiency;
  /** 0–1. */
  severity: number;
  first: number[];
  second: number[];
  side: Vec3;
}

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** The simulation of a deficiency at a severity (0–1; 1, the default, is the full dichromacy). */
export const visionSim = (deficiency: Deficiency, severity = 1): VisionSim => {
  const s = Math.min(1, Math.max(0, severity));
  const d = DICHROMATS[deficiency];
  const blend = (m: number[]) => m.map((v, i) => IDENTITY[i] * (1 - s) + v * s);
  return { deficiency, severity: s, first: blend(d.first), second: blend(d.second), side: d.side };
};

const simCache = new Map<string, VisionSim>();

/** `visionSim`, kept: the same deficiency and severity (to the percent) give the same object back. Null for normal vision. */
export const simFor = (vision: Vision, severity = 1): VisionSim | null => {
  if (vision === "normal") return null;
  const key = `${vision}|${Math.round(severity * 100)}`;
  let sim = simCache.get(key);
  if (!sim) simCache.set(key, (sim = visionSim(vision, Math.round(severity * 100) / 100)));
  return sim;
};

/** Linear sRGB as the deficiency sees it, unclipped. */
export const simulateLinear = (sim: VisionSim, lin: Vec3): Vec3 => apply(dot(sim.side, lin) >= 0 ? sim.first : sim.second, lin);

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Encoded sRGB (0–1 each) as the deficiency sees it, clipped to what the screen shows. */
export const simulate = (sim: VisionSim, rgb: Vec3): Vec3 => {
  const out = simulateLinear(sim, [toLinear(rgb[0]), toLinear(rgb[1]), toLinear(rgb[2])]);
  return [toEncoded(clamp01(out[0])), toEncoded(clamp01(out[1])), toEncoded(clamp01(out[2]))];
};

/* -------------------------------------------------------------------------
 * Pictures
 * ---------------------------------------------------------------------- */

/** An encoded byte as light. */
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
/** Light, in 4096 steps, as an encoded byte. */
const ENCODE_STEPS = 4096;
const ENCODED = Uint8ClampedArray.from({ length: ENCODE_STEPS + 1 }, (_, i) => Math.round(toEncoded(i / ENCODE_STEPS) * 255));

/**
 * RGBA pixels (straight alpha) as the deficiency sees them, in place.
 * Transparency is left as it is. Labels are mostly flat colour, so the last
 * pixel's answer is kept for the next.
 */
export const simulatePixels = (data: Uint8ClampedArray, sim: VisionSim): void => {
  const { first, second, side } = sim;
  let last = -1;
  let or = 0;
  let og = 0;
  let ob = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    if (key !== last) {
      last = key;
      const r = LINEAR[data[i]];
      const g = LINEAR[data[i + 1]];
      const b = LINEAR[data[i + 2]];
      const m = side[0] * r + side[1] * g + side[2] * b >= 0 ? first : second;
      const step = (v: number) => ENCODED[Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * ENCODE_STEPS)];
      or = step(m[0] * r + m[1] * g + m[2] * b);
      og = step(m[3] * r + m[4] * g + m[5] * b);
      ob = step(m[6] * r + m[7] * g + m[8] * b);
    }
    data[i] = or;
    data[i + 1] = og;
    data[i + 2] = ob;
  }
};

/* -------------------------------------------------------------------------
 * Telling colours apart
 * ---------------------------------------------------------------------- */

/**
 * CIEDE2000 colour difference (Sharma, Wu & Dalal's formulation). Unlike the
 * plain L*a*b* distance it weighs hue, chroma and lightness as the eye does:
 * about 1 is the smallest difference seen side by side, and two colours
 * meant to say different things want 10 or more.
 */
export const deltaE2000 = (p: Vec3, q: Vec3): number => {
  const [L1, a1, b1] = p;
  const [L2, a2, b2] = q;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hue = (b: number, a: number) => {
    if (a === 0 && b === 0) return 0;
    const h = Math.atan2(b, a) / rad;
    return h < 0 ? h + 360 : h;
  };
  const h1p = hue(b1, a1p);
  const h2p = hue(b2, a2p);
  const dL = L2 - L1;
  const dC = C2p - C1p;
  let dh = 0;
  if (C1p * C2p !== 0) {
    dh = h2p - h1p;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh / 2) * rad);
  const Lm = (L1 + L2) / 2;
  const Cmp = (C1p + C2p) / 2;
  let hm = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hm = (h1p + h2p) / 2;
    else hm = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  }
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hm - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2);
  const Sc = 1 + 0.045 * Cmp;
  const Sh = 1 + 0.015 * Cmp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh));
};

/** WCAG relative luminance of an encoded sRGB colour (0–1 each). */
export const luminance = (rgb: Vec3): number => 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);

/** WCAG contrast ratio, 1–21. */
export const contrastRatio = (p: Vec3, q: Vec3): number => {
  const a = luminance(p);
  const b = luminance(q);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

/* -------------------------------------------------------------------------
 * Oklab: for moving a colour's lightness without moving its hue
 * ---------------------------------------------------------------------- */

/** Encoded sRGB → Oklab (L 0–1). */
export const srgbToOklab = (rgb: Vec3): Vec3 => {
  const r = toLinear(rgb[0]);
  const g = toLinear(rgb[1]);
  const b = toLinear(rgb[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};

/** Oklab → linear sRGB, unclipped (so whether it is inside sRGB can be told). */
export const oklabToLinear = (lab: Vec3): Vec3 => {
  const [L, a, b] = lab;
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
};
