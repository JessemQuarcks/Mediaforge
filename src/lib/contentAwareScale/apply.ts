/**
 * Applying Content-Aware Scale: the layer's pixels — and its mask, through
 * the same seams — carved to the new size in the job pool, and written back
 * as the layer's new pixels with its new box, as one undo step.
 */
import type { ImageElement, LabelDesign, LabelElement, RasterElement } from "../../types";
import { runJob } from "../jobs";
import { encodePng } from "../jobs/render";
import type { Selection } from "../selection/mask";
import { layerPixels } from "../selection/compose";
import { decodeToGray } from "../selection/pixels";
import type { ContentAwareSettings } from "./settings";
import { commitPxPerMm, maskPlane, protectionPlane } from "./source";
import { protectionSource } from "./useContentAwareScale";
import { tr } from "../../i18n";

export interface ContentAwareApply {
  design: LabelDesign;
  element: LabelElement;
  /** The layer's new box, as the transform frame left it. */
  geometry: Partial<LabelElement>;
  settings: ContentAwareSettings;
  selection: Selection | null;
  /** The serial number the canvas previews (for layers that show it: none here, but drawing wants one). */
  number: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/** A one-byte mask as an opaque grey PNG, as layer masks are stored. */
const greyPng = async (data: Uint8ClampedArray, width: number, height: number, signal?: AbortSignal) => {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 1) {
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = data[i];
    rgba[i * 4 + 3] = 255;
  }
  return encodePng({ width, height, data: rgba }, { signal });
};

/** The patch that gives the layer its carved pixels and new box. Throws an Error said for the user. */
export const applyContentAwareScale = async ({ design, element: el, geometry, settings, selection, number, signal, onProgress }: ContentAwareApply): Promise<Partial<LabelElement>> => {
  const newWidth = geometry.width ?? el.width;
  const newHeight = geometry.height ?? el.height;
  const pxPerMm = commitPxPerMm(el, design, newWidth, newHeight);
  const px = await layerPixels(el, design, pxPerMm, number);
  if (!px) throw new Error(tr("contentAwareScale.couldntReadPixels", { name: el.name }));
  const W = px.width;
  const H = px.height;
  const width = Math.max(1, Math.round((W * newWidth) / el.width));
  const height = Math.max(1, Math.round((H * newHeight) / el.height));

  // The mask goes through the same seams, so it still lines up.
  let extra: Uint8ClampedArray | null = null;
  if (el.mask?.src) {
    const grey = await decodeToGray(el.mask.src, el.mask.pxWidth, el.mask.pxHeight);
    if (grey) extra = maskPlane(el, { width: el.mask.pxWidth, height: el.mask.pxHeight, data: grey }, W, H);
  }
  const plane = await protectionSource(design, settings.protect, selection);
  const protect = plane ? protectionPlane(plane, el, W, H) : null;
  if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");

  const out = await runJob(
    "contentAwareScale",
    { planes: { width: W, height: H, rgba: px.data, extra, protect }, width, height, amount: settings.amount / 100, skin: settings.skin },
    // Copied, not handed over: the pool may have to run the job again here if a worker fails.
    { signal, onProgress }
  );
  const src = await encodePng(out.img, { signal });
  const mask = el.mask && out.mask ? { ...el.mask, src: await greyPng(out.mask, out.img.width, out.img.height, signal), pxWidth: out.img.width, pxHeight: out.img.height } : el.mask;

  if (el.type === "raster") {
    return { ...geometry, src, pxWidth: out.img.width, pxHeight: out.img.height, mask } as Partial<RasterElement>;
  }
  // A picture's crop, fit and flips are in the pixels now: it becomes a plain picture filling its box.
  return { ...geometry, src, fit: "fill", crop: undefined, flipX: undefined, flipY: undefined, mask } as Partial<ImageElement>;
};
