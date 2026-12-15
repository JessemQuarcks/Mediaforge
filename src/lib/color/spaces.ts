/**
 * Colour management: the numbers.
 *
 * The editor's working space is sRGB (IEC 61966-2-1) — every colour in a
 * design, every pixel a layer stores and every canvas the editor draws on is
 * sRGB. Everything colour management does goes through the profile
 * connection space the ICC uses: CIE XYZ and CIE L*a*b* under D50, with the
 * working space's D65 white brought to D50 by the Bradford transform.
 */

export type Vec3 = [number, number, number];

/** Linear sRGB → XYZ (D50, Bradford-adapted): the colorants an sRGB ICC profile carries. */
export const SRGB_TO_XYZ: readonly number[] = [
  0.4360747, 0.3850649, 0.1430804,
  0.2225045, 0.7168786, 0.0606169,
  0.0139322, 0.0971045, 0.7141733,
];

const invert3 = (m: readonly number[]): number[] => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
};

export const XYZ_TO_SRGB: readonly number[] = invert3(SRGB_TO_XYZ);

/** The PCS white: what working-space white (1, 1, 1) is, so that it is exactly L* 100. */
export const WHITE: Vec3 = [
  SRGB_TO_XYZ[0] + SRGB_TO_XYZ[1] + SRGB_TO_XYZ[2],
  SRGB_TO_XYZ[3] + SRGB_TO_XYZ[4] + SRGB_TO_XYZ[5],
  SRGB_TO_XYZ[6] + SRGB_TO_XYZ[7] + SRGB_TO_XYZ[8],
];

/** sRGB's transfer curve: an encoded value (0–1) as light. */
export const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** …and light as an encoded value. */
export const toEncoded = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

const EPS = 216 / 24389;
const KAPPA = 24389 / 27;
const f = (t: number) => (t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116);
const fInv = (t: number) => (t ** 3 > EPS ? t ** 3 : (116 * t - 16) / KAPPA);

export const xyzToLab = (x: number, y: number, z: number): Vec3 => {
  const fx = f(x / WHITE[0]);
  const fy = f(y / WHITE[1]);
  const fz = f(z / WHITE[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
};

export const labToXyz = (L: number, a: number, b: number): Vec3 => {
  const fy = (L + 16) / 116;
  return [WHITE[0] * fInv(fy + a / 500), WHITE[1] * fInv(fy), WHITE[2] * fInv(fy - b / 200)];
};

/** Encoded sRGB (0–1 each) → XYZ. */
export const srgbToXyz = (r: number, g: number, b: number): Vec3 => {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const m = SRGB_TO_XYZ;
  return [m[0] * lr + m[1] * lg + m[2] * lb, m[3] * lr + m[4] * lg + m[5] * lb, m[6] * lr + m[7] * lg + m[8] * lb];
};

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** XYZ → encoded sRGB, clipped to what sRGB can hold. */
export const xyzToSrgb = (x: number, y: number, z: number): Vec3 => {
  const m = XYZ_TO_SRGB;
  return [
    toEncoded(clamp01(m[0] * x + m[1] * y + m[2] * z)),
    toEncoded(clamp01(m[3] * x + m[4] * y + m[5] * z)),
    toEncoded(clamp01(m[6] * x + m[7] * y + m[8] * z)),
  ];
};

export const srgbToLab = (r: number, g: number, b: number): Vec3 => {
  const [x, y, z] = srgbToXyz(r, g, b);
  return xyzToLab(x, y, z);
};

/**
 * XYZ → Oklab, scaled so its lightness runs 0–100 like L*. Hue is far more
 * even here than in L*a*b* — a blue losing chroma stays blue instead of
 * drifting purple — which is what bringing a colour into gamut needs.
 */
export const xyzToOklab = (x: number, y: number, z: number): Vec3 => {
  const t = XYZ_TO_SRGB;
  const r = t[0] * x + t[1] * y + t[2] * z;
  const g = t[3] * x + t[4] * y + t[5] * z;
  const b = t[6] * x + t[7] * y + t[8] * z;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s),
    100 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s),
    100 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s),
  ];
};

/** CIE 1976 colour difference: about 1 is the smallest step an eye sees side by side. */
export const deltaE = (p: Vec3, q: Vec3): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** "#rrggbb" (or "#rgb") as encoded sRGB, 0–1 each. Null for anything else — "transparent", a gradient, a name. */
export const parseHex = (value: string): Vec3 | null => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
  const n = parseInt(h, 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export const toHex = (rgb: Vec3): string =>
  `#${rgb.map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0")).join("")}`;
