/**
 * Photoshop's Filter ▸ Sharpen ▸ Smart Sharpen, on plain RGBA pixels, with
 * one thing Photoshop doesn't have: control over the halos sharpening draws
 * beside edges, light and dark apart.
 *
 * Pure functions of their input — no DOM, no canvas — so they run in a Web
 * Worker and are unit tested directly. Lengths are in pixels of the buffer.
 *
 * Only luminance is sharpened: the same change goes into R, G and B, so
 * edges get crisper without picking up coloured fringes. Every sample is
 * weighted by its alpha, so see-through pixels (stored as black) never draw
 * a dark rim round what is on the layer, and they are left as they are.
 */
import type { SharpenTonalFade, SmartSharpenRemove } from "../../types";
import type { Pixels } from "./noise";
import { blurPlane, planes } from "./noise";
import { reportProgress } from "../jobs/progress";

export interface SmartSharpenOptions {
  /** 1–500 % */
  amount: number;
  /** 0.1–64 px */
  radius: number;
  /** 0–100 % */
  reduceNoise: number;
  remove: SmartSharpenRemove;
  /** −180…180°, anticlockwise from horizontal (Motion Blur only). */
  angle: number;
  /** 0–100 % */
  lightHalos: number;
  /** 0–100 % */
  darkHalos: number;
  shadows: SharpenTonalFade;
  highlights: SharpenTonalFade;
  /** Buffer pixels per document pixel: every distance scales with it. Default 1. */
  scale?: number;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** How much detail contrast, in levels, Reduce Noise at 100 % leaves unsharpened. */
export const NOISE_THRESHOLD_MAX = 12;

/**
 * A disc blur (the blur of an out-of-focus lens) of radius `r`, weighted by
 * `weight`. Small discs are drawn with soft edges so a radius under a pixel
 * still blurs a little; large ones are summed a row at a time from running
 * totals, so the cost grows with the radius, not its square.
 */
export const discBlurPlane = (plane: Float32Array, weight: Float32Array, W: number, H: number, r: number): Float32Array => {
  const out = new Float32Array(W * H);
  if (r <= 3) {
    // Each neighbour counts by how much of it the disc covers.
    const R = Math.ceil(r + 0.5);
    const taps: [number, number, number][] = [];
    for (let dy = -R; dy <= R; dy += 1) {
      for (let dx = -R; dx <= R; dx += 1) {
        const w = clamp(r + 0.5 - Math.hypot(dx, dy), 0, 1);
        if (w > 0) taps.push([dx, dy, w]);
      }
    }
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        let sv = 0;
        let sw = 0;
        for (const [dx, dy, k] of taps) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const at = yy * W + xx;
          const w = k * weight[at];
          sv += plane[at] * w;
          sw += w;
        }
        out[y * W + x] = sw > 1e-6 ? sv / sw : plane[y * W + x];
      }
    }
    return out;
  }
  // Running totals of value × weight and of weight along each row.
  const sv = new Float64Array((W + 1) * H);
  const sw = new Float64Array((W + 1) * H);
  for (let y = 0; y < H; y += 1) {
    const row = y * (W + 1);
    for (let x = 0; x < W; x += 1) {
      const w = weight[y * W + x];
      sv[row + x + 1] = sv[row + x] + plane[y * W + x] * w;
      sw[row + x + 1] = sw[row + x] + w;
    }
  }
  const R = Math.floor(r);
  const half = new Int32Array(2 * R + 1);
  for (let dy = -R; dy <= R; dy += 1) half[dy + R] = Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)));
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      let v = 0;
      let w = 0;
      for (let dy = -R; dy <= R; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        const h = half[dy + R];
        const x0 = x - h < 0 ? 0 : x - h;
        const x1 = x + h + 1 > W ? W : x + h + 1;
        const row = yy * (W + 1);
        v += sv[row + x1] - sv[row + x0];
        w += sw[row + x1] - sw[row + x0];
      }
      out[y * W + x] = w > 1e-6 ? v / w : plane[y * W + x];
    }
    if ((y & 31) === 0) reportProgress((y / H) * 0.5);
  }
  return out;
};

/** A motion blur: the average along a line `2r` long through each pixel, at `angle` degrees anticlockwise from horizontal. */
export const motionBlurPlane = (plane: Float32Array, weight: Float32Array, W: number, H: number, r: number, angle: number): Float32Array => {
  const out = new Float32Array(W * H);
  const rad = (angle * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = -Math.sin(rad);
  const steps = Math.max(1, Math.ceil(r));
  const taps: [number, number][] = [];
  for (let i = -steps; i <= steps; i += 1) {
    const t = (i / steps) * r;
    taps.push([Math.round(t * ux), Math.round(t * uy)]);
  }
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      let sv = 0;
      let sw = 0;
      for (const [dx, dy] of taps) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const at = yy * W + xx;
        const w = weight[at];
        sv += plane[at] * w;
        sw += w;
      }
      out[y * W + x] = sw > 1e-6 ? sv / sw : plane[y * W + x];
    }
  }
  return out;
};

/**
 * The largest (or smallest) value within `r` pixels of each pixel, over a
 * square, ignoring see-through pixels. A running window along each row then
 * each column, so it costs the same whatever the radius.
 */
export const localExtreme = (plane: Float32Array, weight: Float32Array, W: number, H: number, r: number, max: boolean): Float32Array => {
  const none = max ? -Infinity : Infinity;
  const better = max ? (a: number, b: number) => a >= b : (a: number, b: number) => a <= b;
  const src = new Float32Array(W * H);
  for (let i = 0; i < src.length; i += 1) src[i] = weight[i] > 0 ? plane[i] : none;
  const pass = (from: Float32Array, len: number, count: number, stride: number, step: number): Float32Array => {
    const to = new Float32Array(from.length);
    const queue = new Int32Array(len);
    for (let line = 0; line < count; line += 1) {
      const base = line * stride;
      let head = 0;
      let tail = 0;
      // The window for position i is [i − r, i + r]: indices enter as i + r is reached.
      let next = 0;
      for (let i = 0; i < len; i += 1) {
        const enter = Math.min(len - 1, i + r);
        while (next <= enter) {
          const v = from[base + next * step];
          while (tail > head && better(v, from[base + queue[tail - 1] * step])) tail -= 1;
          queue[tail++] = next;
          next += 1;
        }
        while (queue[head] < i - r) head += 1;
        to[base + i * step] = from[base + queue[head] * step];
      }
    }
    return to;
  };
  const rows = pass(src, W, H, W, 1);
  return pass(rows, H, W, 1, W);
};

/**
 * How much of the sharpening each pixel gets after Shadows and Highlights:
 * 1 in the midtones, down to 1 − Fade in the deepest shadows (or brightest
 * highlights). A pixel's tone is judged by the area around it (Radius), so
 * a dark speck in a bright area still counts as bright.
 */
const tonalFactors = (Y: Float32Array, a: Float32Array, W: number, H: number, o: SmartSharpenOptions, scale: number): Float32Array | null => {
  const sh = o.shadows;
  const hi = o.highlights;
  const useS = sh.fade > 0 && sh.tonalWidth > 0;
  const useH = hi.fade > 0 && hi.tonalWidth > 0;
  if (!useS && !useH) return null;
  const f = new Float32Array(W * H).fill(1);
  if (useS) {
    const L = blurPlane(Y, a, W, H, Math.max(0.5, sh.radius * scale));
    const width = (clamp(sh.tonalWidth, 0, 100) / 100) * 255;
    const fade = clamp(sh.fade, 0, 100) / 100;
    for (let i = 0; i < f.length; i += 1) f[i] *= 1 - fade * clamp(1 - L[i] / width, 0, 1);
  }
  if (useH) {
    const L = blurPlane(Y, a, W, H, Math.max(0.5, hi.radius * scale));
    const width = (clamp(hi.tonalWidth, 0, 100) / 100) * 255;
    const fade = clamp(hi.fade, 0, 100) / 100;
    for (let i = 0; i < f.length; i += 1) f[i] *= 1 - fade * clamp(1 - (255 - L[i]) / width, 0, 1);
  }
  return f;
};

/**
 * Filter ▸ Sharpen ▸ Smart Sharpen.
 *  - Remove: the blur to undo — Gaussian Blur (classic unsharp masking),
 *    Lens Blur (a disc: finer edges, fewer halos) or Motion Blur (along a
 *    line, at Angle).
 *  - Amount and Radius: how strongly, and how wide the detail sharpened is.
 *  - Reduce Noise: detail of less contrast than this is left alone, so grain
 *    and flat areas don't turn gritty.
 *  - Light halos / Dark halos: sharpening overshoots — a bright rim on the
 *    light side of an edge, a dark one on the dark side. These hold the
 *    overshoot back, each on its own: at 100 % no pixel goes brighter than
 *    the brightest (or darker than the darkest) of its neighbours.
 *  - Shadows / Highlights: less sharpening in the darkest and lightest tones.
 */
export const smartSharpen = (img: Pixels, opts: SmartSharpenOptions): Pixels => {
  const { width: W, height: H } = img;
  const n = W * H;
  const scale = opts.scale && opts.scale > 0 ? opts.scale : 1;
  const amount = clamp(opts.amount, 0, 500) / 100;
  if (amount <= 0 || n === 0) return { ...img, data: new Uint8ClampedArray(img.data) };
  const { r, g, b, a } = planes(img);
  const Y = new Float32Array(n);
  for (let i = 0; i < n; i += 1) Y[i] = 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i];

  const radius = Math.max(0.1, clamp(opts.radius, 0.1, 64) * scale);
  const blurred =
    opts.remove === "gaussian"
      ? blurPlane(Y, a, W, H, radius)
      : opts.remove === "motion"
        ? motionBlurPlane(Y, a, W, H, radius, opts.angle)
        : discBlurPlane(Y, a, W, H, radius);
  reportProgress(0.5);

  const threshold = (clamp(opts.reduceNoise, 0, 100) / 100) * NOISE_THRESHOLD_MAX;
  const tonal = tonalFactors(Y, a, W, H, opts, scale);
  const sharp = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let d = Y[i] - blurred[i];
    // Soft threshold: small differences go, larger ones lose the same amount, so nothing jumps.
    if (threshold > 0) d = d > threshold ? d - threshold : d < -threshold ? d + threshold : 0;
    sharp[i] = Y[i] + amount * d * (tonal ? tonal[i] : 1);
  }
  reportProgress(0.7);

  const light = clamp(opts.lightHalos, 0, 100) / 100;
  const dark = clamp(opts.darkHalos, 0, 100) / 100;
  if (light > 0 || dark > 0) {
    // The neighbourhood an edge's halo is measured against: as wide as the sharpening.
    const reach = Math.max(1, Math.ceil(radius));
    const hiY = light > 0 ? localExtreme(Y, a, W, H, reach, true) : null;
    const loY = dark > 0 ? localExtreme(Y, a, W, H, reach, false) : null;
    for (let i = 0; i < n; i += 1) {
      const v = sharp[i];
      if (hiY && v > hiY[i]) sharp[i] = hiY[i] + (v - hiY[i]) * (1 - light);
      else if (loY && v < loY[i]) sharp[i] = loY[i] - (loY[i] - v) * (1 - dark);
    }
  }
  reportProgress(0.9);

  const out = new Uint8ClampedArray(img.data);
  for (let i = 0; i < n; i += 1) {
    if (img.data[i * 4 + 3] === 0) continue;
    const delta = sharp[i] - Y[i];
    out[i * 4] = r[i] + delta;
    out[i * 4 + 1] = g[i] + delta;
    out[i * 4 + 2] = b[i] + delta;
  }
  return { ...img, data: out };
};
