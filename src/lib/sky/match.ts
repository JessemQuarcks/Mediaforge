/**
 * Matching the foreground to a new sky, so it doesn't look pasted in.
 *
 * The sky is a large part of the light falling on a scene: swap a midday
 * blue for a sunset and the land should go warmer and darker. The change is
 * measured as the ratio of the new sky's average colour to the old one's
 * (in linear light, where light multiplies), damped — the sun and the
 * ground light the scene too — and split into what the editor already has
 * as adjustment layers, so it stays editable:
 *
 *  - a Photo Filter (colour and density, luminosity preserved) for the cast;
 *  - an Exposure for the brightness, in stops.
 *
 * `composite` is the dialog's preview of the result, with those two applied
 * the way their SVG filters apply them.
 */
import type { Gray, Rgba } from "../panorama/features";
import { exposureFn } from "../adjustments";

export interface LightingMatch {
  /** Photo Filter colour, #rrggbb. */
  color: string;
  /** Photo Filter density, 0–100. */
  density: number;
  /** Exposure, stops. */
  exposure: number;
}

/** No change: what Lighting at 0 gives. */
export const NO_MATCH: LightingMatch = { color: "#ffffff", density: 0, exposure: 0 };

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const toHex = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");

/** Average linear colour of `img` weighted by `weight` (or everywhere), and the total weight. */
const meanLinear = (img: Rgba, weight: Gray | null): { rgb: [number, number, number]; total: number } => {
  let r = 0;
  let g = 0;
  let b = 0;
  let total = 0;
  const n = img.width * img.height;
  for (let i = 0; i < n; i += 1) {
    const w = weight ? weight.data[i] : 1;
    if (w <= 0) continue;
    r += LINEAR[img.data[i * 4]] * w;
    g += LINEAR[img.data[i * 4 + 1]] * w;
    b += LINEAR[img.data[i * 4 + 2]] * w;
    total += w;
  }
  return total > 0 ? { rgb: [r / total, g / total, b / total], total } : { rgb: [0.5, 0.5, 0.5], total: 0 };
};

/**
 * The adjustments that move the foreground's light toward the new sky's.
 * `photo`, `skyMask` and `sky` (the new sky as placed over the photo) are the
 * same size; `strength` is 0–100.
 */
export const matchLighting = (photo: Rgba, skyMask: Gray, sky: Rgba, strength: number): LightingMatch => {
  const s = Math.min(1, Math.max(0, strength / 100));
  if (s === 0) return NO_MATCH;
  const n = photo.width * photo.height;
  const old = meanLinear(photo, skyMask);
  const fresh = meanLinear(sky, skyMask);
  const enoughSky = old.total >= n * 0.01;
  // With hardly any sky in the photo, compare with the new sky as a whole and
  // assume the old light was neutral at the same brightness: colour only.
  const next = enoughSky ? fresh.rgb : meanLinear(sky, null).rgb;
  const prevLuma = enoughSky ? Math.max(1e-4, luma(...old.rgb)) : Math.max(1e-4, luma(...next));
  const nextLuma = Math.max(1e-4, luma(...next));
  const prev: [number, number, number] = enoughSky ? old.rgb : [prevLuma, prevLuma, prevLuma];

  // Brightness: the sky is only part of the light, so only part of the change.
  const exposure = Math.round(Math.min(1, Math.max(-2, Math.log2(nextLuma / prevLuma) * 0.6 * s)) * 100) / 100;

  // Colour: the change in the sky's hue, damped, as ratios in the sRGB values the filter multiplies.
  const ratio = [0, 1, 2].map((c) => {
    const chromaNext = Math.max(1e-4, next[c]) / nextLuma;
    const chromaPrev = Math.max(1e-4, prev[c]) / prevLuma;
    return Math.pow(Math.pow(chromaNext / chromaPrev, 0.5 * s), 1 / 2.2);
  });
  const top = Math.max(...ratio);
  const q = ratio.map((v) => v / top);
  // The filter is diag(1 − d + d·colour): the most saturated colour that
  // gives these ratios, and the density that goes with it.
  const density = Math.round(Math.min(1, 1 - Math.min(...q)) * 100);
  if (density < 1) return { color: "#ffffff", density: 0, exposure };
  const d = density / 100;
  const color = `#${q.map((v) => toHex(1 - (1 - v) / d)).join("")}`;
  return { color, density, exposure };
};

/** What the dialog shows. */
export type PreviewView = "result" | "mask";

/**
 * The photo with the new sky behind it, the foreground adjusted as the two
 * adjustment layers will adjust it — or, in "mask" view, the photo with the
 * sky tinted, to judge the edge.
 */
export const composite = (photo: Rgba, skyMask: Gray, sky: Rgba, match: LightingMatch, view: PreviewView = "result"): Rgba => {
  const n = photo.width * photo.height;
  const out = new Uint8ClampedArray(n * 4);
  const d = match.density / 100;
  const col = [1, 3, 5].map((k) => parseInt(match.color.slice(k, k + 2), 16) / 255);
  const mult = col.map((c) => 1 - d + d * c);
  const expose = exposureFn(match.exposure, 0, 1);
  const lut = Uint8ClampedArray.from({ length: 256 }, (_, i) => Math.round(expose(i / 255) * 255));
  for (let i = 0; i < n; i += 1) {
    const m = Math.min(1, Math.max(0, skyMask.data[i]));
    const p = i * 4;
    if (view === "mask") {
      // The sky in a red wash, as Quick Mask shows a selection.
      out[p] = photo.data[p] * (1 - m * 0.5) + 255 * m * 0.5;
      out[p + 1] = photo.data[p + 1] * (1 - m * 0.5);
      out[p + 2] = photo.data[p + 2] * (1 - m * 0.5);
      out[p + 3] = 255;
      continue;
    }
    let r = photo.data[p] / 255;
    let g = photo.data[p + 1] / 255;
    let b = photo.data[p + 2] / 255;
    if (d > 0) {
      const lo = 0.299 * r + 0.587 * g + 0.114 * b;
      r = Math.min(1, r * mult[0]);
      g = Math.min(1, g * mult[1]);
      b = Math.min(1, b * mult[2]);
      const la = 0.299 * r + 0.587 * g + 0.114 * b;
      r = Math.min(1, Math.max(0, r + lo - la));
      g = Math.min(1, Math.max(0, g + lo - la));
      b = Math.min(1, Math.max(0, b + lo - la));
    }
    const fr = lut[Math.round(r * 255)];
    const fg = lut[Math.round(g * 255)];
    const fb = lut[Math.round(b * 255)];
    out[p] = fr * (1 - m) + sky.data[p] * m;
    out[p + 1] = fg * (1 - m) + sky.data[p + 1] * m;
    out[p + 2] = fb * (1 - m) + sky.data[p + 2] * m;
    out[p + 3] = 255;
  }
  return { width: photo.width, height: photo.height, data: out };
};
