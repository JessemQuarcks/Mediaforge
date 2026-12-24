/**
 * Applying Image Size: the design scaled to its new print size (scale.ts),
 * given its new resolution, and — when resampling — every pixel layer and
 * mask given the pixels that resolution calls for, with the chosen filter,
 * in the job pool's workers. Alpha channels and the selection follow the
 * label onto its new size.
 *
 * Placed pictures and smart objects keep their own pixels: they are drawn
 * from their originals at whatever resolution the label is printed, so
 * shrinking them would only throw detail away (as Photoshop's smart objects).
 */
import type { LabelDesign, LabelElement, LayerMask } from "../../types";
import type { Selection } from "../selection/mask";
import { selectionSize } from "../selection/mask";
import { cropSelection } from "../crop/canvasCrop";
import { cropChannels } from "../crop/useCanvasCrop";
import { decodePixels, encodePng } from "../jobs/render";
import { runJob } from "../jobs";
import { RASTER_MAX_PX } from "../raster";
import type { ImageSizePlan } from "./model";
import { pixelsFor } from "./model";
import type { ResampleMethod } from "./resample";
import { scaleDesign } from "./scale";

/**
 * A pixel count scaled by f, at least 1, within the per-side limit (both
 * sides together). `exact` gives a side's count outright: a layer that sat
 * on the document's pixel grid stays on it.
 */
export const resampledSize = (w: number, h: number, fx: number, fy: number, exact: { width?: number; height?: number } = {}) => {
  let width = exact.width ?? Math.max(1, Math.round(w * fx));
  let height = exact.height ?? Math.max(1, Math.round(h * fy));
  const over = Math.max(width, height) / RASTER_MAX_PX;
  const capped = over > 1;
  if (capped) {
    width = Math.max(1, Math.floor(width / over));
    height = Math.max(1, Math.floor(height / over));
  }
  return { width, height, capped };
};

/** A picture (PNG data URL) resampled; null where it can't be read here. */
const resamplePicture = async (src: string, width: number, height: number, method: ResampleMethod): Promise<string | null> => {
  const img = await decodePixels(src);
  if (!img) return null;
  const out = await runJob("resample", { img, width, height, method });
  const url = await encodePng(out);
  return url.startsWith("data:image/png") ? url : null;
};

export interface ImageSizeResult {
  design: LabelDesign;
  /** The selection on the new size, when there was one. */
  selection: Selection | null;
  /** Layers whose pixels stopped at the per-side limit. */
  capped: string[];
  /** Layers whose pixels couldn't be read here, left as they were (the layer still scales). */
  failed: string[];
}

export const applyImageSize = async (design: LabelDesign, plan: ImageSizePlan, selection: Selection | null): Promise<ImageSizeResult> => {
  const { sx, sy, fx, fy, method } = plan;
  const scaled = scaleDesign(design, { sx, sy, scaleStyles: plan.scaleStyles });
  const capped = new Set<string>();
  const failed = new Set<string>();

  const resampleMask = async (el: LabelElement, mask: LayerMask, exact: { width?: number; height?: number } = {}): Promise<LayerMask> => {
    const size = resampledSize(mask.pxWidth, mask.pxHeight, fx, fy, exact);
    if (size.width === mask.pxWidth && size.height === mask.pxHeight) return mask;
    if (size.capped) capped.add(el.name);
    const src = await resamplePicture(mask.src, size.width, size.height, method);
    if (!src) {
      failed.add(el.name);
      return mask;
    }
    return { ...mask, src, pxWidth: size.width, pxHeight: size.height };
  };

  /**
   * A layer whose pixels lie exactly on the document's grid (one covering the
   * label, say: 100 mm at 300 ppi is 1181 px) gets exactly the new grid's
   * count, as Export will draw it — not the old count times the factor,
   * which would carry the old rounding along (591 × 2 = 1182, where 50 mm at
   * 600 ppi is 1181).
   */
  const onGrid = (before: LabelElement, after: LabelElement, px: { pxWidth: number; pxHeight: number }) => ({
    ...(!before.rotation && px.pxWidth === pixelsFor(before.width, plan.fromResolution) ? { width: pixelsFor(after.width, plan.resolution) } : {}),
    ...(!before.rotation && px.pxHeight === pixelsFor(before.height, plan.fromResolution) ? { height: pixelsFor(after.height, plan.resolution) } : {}),
  });

  const resampleElement = async (el: LabelElement, i: number): Promise<LabelElement> => {
    let next = el;
    const before = design.elements[i];
    if (next.type === "raster") {
      const size = resampledSize(next.pxWidth, next.pxHeight, fx, fy, onGrid(before, next, next));
      if (size.width !== next.pxWidth || size.height !== next.pxHeight) {
        if (size.capped) capped.add(next.name);
        if (!next.src) next = { ...next, pxWidth: size.width, pxHeight: size.height };
        else {
          const src = await resamplePicture(next.src, size.width, size.height, method);
          if (src) next = { ...next, src, pxWidth: size.width, pxHeight: size.height };
          else failed.add(next.name);
        }
      }
    }
    if (next.mask?.src) next = { ...next, mask: await resampleMask(next, next.mask, onGrid(before, next, next.mask)) };
    if (next.type === "smart" && next.filterMask?.src) next = { ...next, filterMask: await resampleMask(next, next.filterMask) };
    return next;
  };

  let next: LabelDesign = { ...scaled, resolution: plan.resolution };
  if (fx !== 1 || fy !== 1) next = { ...next, elements: await Promise.all(scaled.elements.map((el, i) => resampleElement(el, i))) };

  let nextSelection = selection;
  if (sx !== 1 || sy !== 1) {
    // Alpha channels and the selection lie over the whole label: they stretch onto the new size.
    const unmap = (p: { x: number; y: number }) => ({ x: p.x / sx, y: p.y / sy });
    if (design.channels?.length) next = { ...next, channels: await cropChannels(design.channels, design, next, unmap) };
    if (selection) nextSelection = cropSelection(selection, selectionSize(next.width, next.height), unmap);
  }
  return { design: next, selection: nextSelection, capped: [...capped], failed: [...failed] };
};
