/**
 * OKLCH: lightness, chroma and hue in Björn Ottosson's Oklab, a colour space
 * made so that equal steps look equal. Turning a hue here keeps a colour as
 * light as it was (in HSL, yellow at "50%" is far lighter than blue at
 * "50%"), which is what makes generated colours sit together.
 *
 * L runs 0–1, chroma from 0 (grey) to about 0.37 at the most vivid a screen
 * shows, hue in degrees. Colours a screen cannot show are brought in by
 * lowering their chroma alone, keeping their lightness and hue.
 */
import type { Vec3 } from "./spaces";
import { parseHex, toEncoded, toHex, toLinear } from "./spaces";

export interface Oklch {
  l: number;
  c: number;
  h: number;
}

/** Linear sRGB → Oklab (L 0–1). */
export const linearToOklab = (r: number, g: number, b: number): Vec3 => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

/** Oklab → linear sRGB, unclamped: outside 0–1 the colour is out of the screen's gamut. */
export const oklabToLinear = (L: number, a: number, b: number): Vec3 => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};

const rad = Math.PI / 180;

/** Encoded sRGB (0–1 each) → Oklab. */
export const srgbToOklab = (rgb: Vec3): Vec3 => linearToOklab(toLinear(rgb[0]), toLinear(rgb[1]), toLinear(rgb[2]));

const labToLch = ([L, a, b]: Vec3): Oklch => {
  const c = Math.hypot(a, b);
  // A grey has no hue; 0 stands in.
  const h = c < 1e-6 ? 0 : ((Math.atan2(b, a) / rad) % 360 + 360) % 360;
  return { l: L, c, h };
};

/** "#rrggbb" → OKLCH. Null for anything that isn't a hex colour. */
export const hexToOklch = (hex: string): Oklch | null => {
  const rgb = parseHex(hex);
  return rgb ? labToLch(srgbToOklab(rgb)) : null;
};

const linearOf = ({ l, c, h }: Oklch): Vec3 => oklabToLinear(l, c * Math.cos(h * rad), c * Math.sin(h * rad));

/**
 * How far past 0 or 1 a channel may come out and still count as on screen.
 * The matrices are good to about eight digits, so a colour on a corner of
 * the gamut — pure blue — comes back a hair over 1; strict to that hair, it
 * would not count as showable, and the most chroma it can have would be
 * found well inside it.
 */
const EPS = 2e-5;
const inGamut = (rgb: Vec3) => rgb.every((v) => v >= -EPS && v <= 1 + EPS);

/**
 * The most chroma a screen can show at this lightness and hue, going out
 * from grey: where that line first leaves the gamut. (Near pure blue the
 * line bends out of the gamut just short of the corner, so pure blue itself
 * lies a little beyond this; see `hexToWheel`.)
 */
export const maxChroma = (l: number, h: number): number => {
  if (l <= 0 || l >= 1) return 0;
  let lo = 0;
  let hi = 0.4;
  for (let i = 0; i < 22; i += 1) {
    const mid = (lo + hi) / 2;
    if (inGamut(linearOf({ l, c: mid, h }))) lo = mid;
    else hi = mid;
  }
  return lo;
};

/** OKLCH → "#rrggbb", its chroma lowered (lightness and hue kept) if the screen can't show it. */
export const oklchToHex = (color: Oklch): string => {
  const l = Math.min(1, Math.max(0, color.l));
  let c = Math.max(0, color.c);
  let rgb = linearOf({ l, c, h: color.h });
  if (!inGamut(rgb)) {
    c = Math.min(c, maxChroma(l, color.h));
    rgb = linearOf({ l, c, h: color.h });
  }
  return toHex(rgb.map((v) => toEncoded(Math.min(1, Math.max(0, v)))) as Vec3);
};

/** How far apart two colours look in Oklab: about 0.02 is the smallest difference seen side by side. */
export const oklabDistance = (p: Vec3, q: Vec3): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
