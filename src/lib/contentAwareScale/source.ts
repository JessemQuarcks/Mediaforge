/**
 * What Content-Aware Scale works on: the layer's pixels at a resolution
 * worth the work, and the protection and mask planes laid over them.
 * Pure — no canvas — so it is tested as it is.
 */
import type { LabelDesign, LabelElement } from "../../types";
import { cropOf } from "../imageEdit";
import { MM_PER_INCH } from "../imageSize/model";
import { imageSize } from "../memory";
import { layerPoint, localToLabel } from "../transform";

/** The preview is carved at most this many px along the layer's longer side. */
export const PREVIEW_PX = 360;
/** The result is carved at most this many px along the longer side, before or after. */
export const COMMIT_MAX_PX = 2400;
const DEFAULT_PPI = 300;

/** The layer's own pixels per mm, where it has a pixel size of its own. */
export const nativePxPerMm = (el: LabelElement): number | null => {
  if (el.type === "raster" && el.pxWidth > 0 && el.width > 0) return el.pxWidth / el.width;
  if (el.type === "image" && el.src) {
    const size = imageSize(el.src);
    if (!size || el.width <= 0 || el.height <= 0) return null;
    const c = cropOf(el);
    return Math.max((size.width * (1 - c.left - c.right)) / el.width, (size.height * (1 - c.top - c.bottom)) / el.height);
  }
  return null;
};

/** The resolution the live preview carves at: small enough to follow the handles. */
export const previewPxPerMm = (el: LabelElement): number => {
  const fit = PREVIEW_PX / Math.max(el.width, el.height, 0.01);
  const native = nativePxPerMm(el);
  return native ? Math.min(fit, native) : fit;
};

/**
 * The resolution the result is carved at. A pixel layer keeps its own; a
 * placed picture is carved at what the document's resolution calls for (its
 * own, if that is less) — it becomes a picture of that many pixels. Either
 * way within COMMIT_MAX_PX along the longer side, before or after.
 */
export const commitPxPerMm = (el: LabelElement, design: Pick<LabelDesign, "resolution">, newWidth: number, newHeight: number): number => {
  const doc = (design.resolution ?? DEFAULT_PPI) / MM_PER_INCH;
  const native = nativePxPerMm(el);
  let k = el.type === "raster" && native ? native : Math.min(native ?? doc, doc);
  const longest = Math.max(el.width, el.height, newWidth, newHeight, 0.01);
  k = Math.min(k, COMMIT_MAX_PX / longest);
  // At least a few pixels across the narrower side.
  return Math.max(k, 3 / Math.max(Math.min(el.width, el.height), 0.01));
};

/** A greyscale picture laid over the label: an alpha channel, or the selection. */
export interface LabelPlane {
  width: number;
  height: number;
  /** Its pixels per label mm, across and down. */
  pxPerMmX: number;
  pxPerMmY: number;
  data: Uint8ClampedArray;
}

/**
 * How protected each of the layer's pixels is (0…1), read off a plane over
 * the label where each pixel lands — through the layer's position,
 * rotation and flips. Null when nothing at all is protected.
 */
export const protectionPlane = (plane: LabelPlane, el: LabelElement, width: number, height: number): Float32Array | null => {
  const out = new Float32Array(width * height);
  const m = localToLabel(el);
  let any = false;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = layerPoint(el, (x + 0.5) / width, (y + 0.5) / height, m);
      const gx = Math.floor(p.x * plane.pxPerMmX);
      const gy = Math.floor(p.y * plane.pxPerMmY);
      if (gx < 0 || gy < 0 || gx >= plane.width || gy >= plane.height) continue;
      const v = plane.data[gy * plane.width + gx];
      if (v === 0) continue;
      out[y * width + x] = v / 255;
      any = true;
    }
  }
  return any ? out : null;
};

/**
 * A layer's mask on the grid of its pixels as Content-Aware Scale reads them.
 * A picture's mask lies over the whole uncropped picture and flips with it,
 * while the pixels read are the visible part, already flipped: the mask is
 * cut and flipped to match. Sampled bilinearly.
 */
export const maskPlane = (el: LabelElement, mask: { width: number; height: number; data: Uint8ClampedArray }, width: number, height: number): Uint8ClampedArray => {
  let x0 = 0;
  let y0 = 0;
  let x1 = 1;
  let y1 = 1;
  let flipX = false;
  let flipY = false;
  if (el.type === "image") {
    const c = cropOf(el);
    x0 = c.left;
    y0 = c.top;
    x1 = 1 - c.right;
    y1 = 1 - c.bottom;
    flipX = !!el.flipX;
    flipY = !!el.flipY;
  }
  const out = new Uint8ClampedArray(width * height);
  const { width: MW, height: MH, data } = mask;
  for (let y = 0; y < height; y += 1) {
    let v = y0 + ((y + 0.5) / height) * (y1 - y0);
    // The visible pixels are flipped already; the mask is not.
    if (flipY) v = 1 - v;
    const sy = Math.min(MH - 1, Math.max(0, v * MH - 0.5));
    const ya = Math.floor(sy);
    const yb = Math.min(MH - 1, ya + 1);
    const fy = sy - ya;
    for (let x = 0; x < width; x += 1) {
      let u = x0 + ((x + 0.5) / width) * (x1 - x0);
      if (flipX) u = 1 - u;
      const sx = Math.min(MW - 1, Math.max(0, u * MW - 0.5));
      const xa = Math.floor(sx);
      const xb = Math.min(MW - 1, xa + 1);
      const fx = sx - xa;
      const top = data[ya * MW + xa] * (1 - fx) + data[ya * MW + xb] * fx;
      const bottom = data[yb * MW + xa] * (1 - fx) + data[yb * MW + xb] * fx;
      out[y * width + x] = Math.round(top * (1 - fy) + bottom * fy);
    }
  }
  return out;
};
