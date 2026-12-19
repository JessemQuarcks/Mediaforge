/**
 * The pixel work of a filter graph's joining nodes: two pictures blended,
 * two pictures mixed through a mask. Pure — a pool worker runs it, so a
 * 16-megapixel blend never stalls the interface.
 */
import type { BlendMode } from "../../types";
import { blendPixels } from "../filters/blend";
import type { Pixels } from "../filters/noise";

export type CombineRequest =
  | { op: "blend"; base: Pixels; top: Pixels; mode: BlendMode; /** 0–100 */ opacity: number }
  /** A smart filter's blending options: `top` is what the filter made of `base`. For a filter run outside the stack (an extension's). */
  | { op: "fade"; base: Pixels; top: Pixels; mode: BlendMode; /** 0–100 */ opacity: number; seed: number }
  | {
      op: "mix";
      width: number;
      height: number;
      /** Shows where the mask is black. Null: nothing (transparent). */
      a: Pixels | null;
      /** Shows where the mask is white. Null: nothing. */
      b: Pixels | null;
      /** Any picture: its brightness (through its own transparency) is the mask. Null: white everywhere. */
      mask: Pixels | null;
      invert: boolean;
    };

const hash01 = (i: number) => {
  let h = (i ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/**
 * `top` laid over `base` like a layer over the layers beneath it: its
 * colours blended with what is under them in `mode`, then composited by its
 * own transparency times `opacity`. Where the top is empty the base shows.
 */
export const blendOver = (base: Pixels, top: Pixels, mode: BlendMode, opacity: number): Pixels => {
  const t = Math.min(Math.max(opacity, 0), 100) / 100;
  const b = base.data;
  const s = top.data;
  const out = new Uint8ClampedArray(b.length);
  if (mode === "dissolve") {
    // Each pixel is the top's or the base's, never a mix: more of them the top's the more opaque it is.
    for (let i = 0; i < b.length; i += 4) {
      const src = hash01(i >> 2) < (s[i + 3] / 255) * t ? s : b;
      out[i] = src[i];
      out[i + 1] = src[i + 1];
      out[i + 2] = src[i + 2];
      out[i + 3] = src === s ? 255 : b[i + 3];
    }
    return { width: base.width, height: base.height, data: out };
  }
  // The blend function's colour for every pixel, as if both were opaque.
  const mixed = mode === "normal" ? s : blendPixels(base, top, mode, 100).data;
  for (let i = 0; i < b.length; i += 4) {
    const as = (s[i + 3] / 255) * t;
    const ab = b[i + 3] / 255;
    const ao = as + ab * (1 - as);
    if (ao <= 0) continue;
    for (let c = 0; c < 3; c += 1) {
      // Where the base is see-through there is nothing to blend with: the top's own colour shows.
      const cs = (1 - ab) * s[i + c] + ab * mixed[i + c];
      out[i + c] = Math.round((as * cs + (1 - as) * ab * b[i + c]) / ao);
    }
    out[i + 3] = Math.round(ao * 255);
  }
  return { width: base.width, height: base.height, data: out };
};

/** `b` where the mask is white, `a` where it is black, mixed in between — without dark fringes where one of them is empty. */
export const mixThrough = (
  width: number,
  height: number,
  a: Pixels | null,
  b: Pixels | null,
  mask: Pixels | null,
  invert: boolean
): Pixels => {
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);
  const ad = a?.data;
  const bd = b?.data;
  const md = mask?.data;
  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    let m = md ? ((0.299 * md[p] + 0.587 * md[p + 1] + 0.114 * md[p + 2]) / 255) * (md[p + 3] / 255) : 1;
    if (invert) m = 1 - m;
    const wa = ad ? (ad[p + 3] / 255) * (1 - m) : 0;
    const wb = bd ? (bd[p + 3] / 255) * m : 0;
    const alpha = wa + wb;
    if (alpha <= 0) continue;
    for (let c = 0; c < 3; c += 1) out[p + c] = Math.round(((ad ? ad[p + c] * wa : 0) + (bd ? bd[p + c] * wb : 0)) / alpha);
    out[p + 3] = Math.round(alpha * 255);
  }
  return { width, height, data: out };
};

export const combine = (req: CombineRequest): Pixels =>
  req.op === "blend"
    ? blendOver(req.base, req.top, req.mode, req.opacity)
    : req.op === "fade"
      ? blendPixels(req.base, req.top, req.mode, req.opacity, req.seed)
      : mixThrough(req.width, req.height, req.a, req.b, req.mask, req.invert);
