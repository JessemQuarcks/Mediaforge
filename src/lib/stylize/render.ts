/**
 * Filter ▸ Style Transfer, drawn: what the filter stack calls.
 *
 * With an AI rendering in the settings that still fits — made for this
 * style, of this picture — the rendering is shown, faded by Strength.
 * Otherwise the built-in engine draws the look from the settings alone,
 * which is what happens when the layer's contents have changed since, when
 * the style was changed, or when no model was ever used.
 *
 * The pictures in the settings (a reference, a rendering) are data: URLs,
 * and decoding one takes a moment — so it is done ahead
 * (prepareStyleTransfer) and kept here, where the filter finds it.
 */
import type { StyleSource, StyleTransferSettings } from "../../types";
import type { Pixels } from "../filters/noise";
import { decodeDataImage } from "../filters/vanishingPointRender";
import { boxPlane } from "./model";
import type { StyleModel } from "./model";
import { analyseStyle } from "./model";
import { keepColours, stylizeBuiltIn } from "./engine";
import { presetReference } from "./presets";
import { SAME_PICTURE, pictureSignature, referenceKey, renderFade, renderFits, signatureDistance } from "./settings";

const CACHE_MAX = 16;
const pictures = new Map<string, Pixels>();
const models = new Map<string, StyleModel>();

const keep = <T,>(cache: Map<string, T>, key: string, value: T) => {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
};

/** Hand over a picture's pixels directly (the dialog has them; tests have no decoder). */
export const registerStylePicture = (src: string, px: Pixels) => keep(pictures, src, px);

export const stylePicture = (src: string): Pixels | null => pictures.get(src) ?? null;

/** A style's reference picture, if it is at hand: a preset is painted on the spot, a reference must have been decoded. */
export const styleReference = (style: StyleSource): Pixels | null => (style.type === "preset" ? presetReference(style.preset) : stylePicture(style.src));

/** The measured look of a style (worked out once per reference), or null while its picture isn't decoded. */
export const styleModel = (style: StyleSource): StyleModel | null => {
  const key = referenceKey(style);
  const hit = models.get(key);
  if (hit) return hit;
  const ref = styleReference(style);
  if (!ref) return null;
  const model = analyseStyle(ref);
  keep(models, key, model);
  return model;
};

/** Decode the pictures these settings hold, so that `styleTransfer` can draw with them. */
export const prepareStyleTransfer = async (s: StyleTransferSettings): Promise<void> => {
  const wanted = [...(s.style.type === "reference" && !models.has(referenceKey(s.style)) ? [s.style.src] : []), ...(renderFits(s) ? [s.render.src] : [])];
  for (const src of wanted) {
    if (pictures.has(src)) continue;
    const px = await decodeDataImage(src);
    if (px) registerStylePicture(src, px);
  }
};

/* ---------- a kept rendering, on the picture ---------- */

/** One channel of a picture as a plane, 0–255. */
const channel = (img: Pixels, c: number): Float32Array => {
  const out = new Float32Array(img.width * img.height);
  for (let i = 0; i < out.length; i += 1) out[i] = img.data[i * 4 + c];
  return out;
};

/**
 * A rendering laid over the picture it was made of, at the picture's size.
 * Where the picture is larger than the rendering, the picture's own fine
 * detail — what the rendering's size could not hold — goes back on top, so
 * edges and small type are as sharp as the layer's.
 */
export const applyRender = (img: Pixels, render: Pixels, fade: number, preserveColor: boolean): Pixels => {
  const { width: W, height: H, data: d } = img;
  const kx = render.width / W;
  const ky = render.height / H;
  const out = new Uint8ClampedArray(d.length);
  // How many picture pixels one rendering pixel covers: above 1, there is detail to give back.
  const ratio = Math.max(1 / kx, 1 / ky);
  const radius = ratio > 1.25 ? Math.max(1, Math.round(ratio / 2)) : 0;
  const soft = radius ? [0, 1, 2].map((c) => boxPlane(channel(img, c), W, H, radius)) : null;
  const detail = radius ? 0.8 * (1 - 0.4 * fade) : 0;
  for (let y = 0; y < H; y += 1) {
    const fy = Math.min(render.height - 1, Math.max(0, (y + 0.5) * ky - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(render.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      out[i + 3] = d[i + 3];
      if (d[i + 3] === 0) continue;
      const fx = Math.min(render.width - 1, Math.max(0, (x + 0.5) * kx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(render.width - 1, x0 + 1);
      const tx = fx - x0;
      const a = (y0 * render.width + x0) * 4;
      const b = (y0 * render.width + x1) * 4;
      const c = (y1 * render.width + x0) * 4;
      const e = (y1 * render.width + x1) * 4;
      for (let ch = 0; ch < 3; ch += 1) {
        const top = render.data[a + ch] * (1 - tx) + render.data[b + ch] * tx;
        const bottom = render.data[c + ch] * (1 - tx) + render.data[e + ch] * tx;
        let v = top * (1 - ty) + bottom * ty;
        if (soft) v += detail * (d[i + ch] - soft[ch][y * W + x]);
        out[i + ch] = d[i + ch] + (v - d[i + ch]) * fade;
      }
    }
  }
  const result = { width: W, height: H, data: out };
  return preserveColor ? keepColours(img, result) : result;
};

/** The picture without `pad` px on every side (the same picture when there is none). */
const inner = (img: Pixels, pad: number): Pixels => {
  if (pad <= 0) return img;
  const w = Math.max(1, img.width - 2 * pad);
  const h = Math.max(1, img.height - 2 * pad);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) data.set(img.data.subarray(((y + pad) * img.width + pad) * 4, ((y + pad) * img.width + pad + w) * 4), y * w * 4);
  return { width: w, height: h, data };
};

/** Whether a kept rendering would be drawn for this picture — or the built-in engine, because it no longer fits. */
export const usesRender = (img: Pixels, s: StyleTransferSettings, pad = 0): boolean =>
  renderFits(s) && !!stylePicture(s.render.src) && signatureDistance(pictureSignature(img, pad), s.render.signature) <= SAME_PICTURE;

/**
 * Run the filter. The look is laid on the layer itself, not on any margin
 * (`pad` px per side) added around it for other filters to spread into.
 */
export const styleTransfer = (img: Pixels, s: StyleTransferSettings, pad = 0): Pixels => {
  if (s.strength <= 0) return img;
  const picture = inner(img, pad);
  let out: Pixels;
  const render = renderFits(s) && usesRender(img, s, pad) ? stylePicture(s.render.src) : null;
  if (render && renderFits(s)) out = applyRender(picture, render, renderFade(s), s.preserveColor);
  else {
    const model = styleModel(s.style);
    // A reference that could not be decoded here: nothing to go by, so nothing is changed.
    if (!model) return img;
    out = stylizeBuiltIn(picture, model, { strength: s.strength / 100, texture: s.texture / 100, simplify: s.simplify / 100, scale: s.scale / 100, preserveColor: s.preserveColor, seed: s.seed });
  }
  if (pad <= 0) return out;
  const data = new Uint8ClampedArray(img.data);
  for (let y = 0; y < out.height; y += 1) data.set(out.data.subarray(y * out.width * 4, (y + 1) * out.width * 4), ((y + pad) * img.width + pad) * 4);
  return { width: img.width, height: img.height, data };
};
