/**
 * Reading pixels for Sky Replacement: the photo layer drawn over the
 * rectangle its mask covers, and picture files decoded. A module of its own,
 * so tests can stand in for the browser's decoder.
 */
import type { LabelDesign, LabelElement } from "../../types";
import type { Rgba } from "../panorama/features";
import { fitRgba } from "../panorama/features";
import { measureImage } from "../imageFiles";
import { decodePixels } from "../jobs/render";
import { layerPixels } from "../selection/compose";
import { nativePxPerMm } from "../contentAwareScale/source";
import { maskFrame } from "../masks";

/**
 * The photo's own pixels over its mask frame (an image's whole uncropped
 * picture, a pixel layer's box), unrotated and unflipped — the way its layer
 * mask is laid out — the longer side at most `side` px.
 */
export const loadPhotoFrame = async (el: Extract<LabelElement, { type: "image" | "raster" }>, design: LabelDesign, side: number): Promise<Rgba | null> => {
  const frame = maskFrame(el);
  const bare = {
    ...el,
    ...frame,
    rotation: 0,
    crop: undefined,
    flipX: false,
    flipY: false,
    distort: undefined,
    warp: undefined,
    mask: undefined,
    vectorMask: undefined,
    layerStyle: undefined,
    opacity: 100,
  } as LabelElement;
  const fit = side / Math.max(frame.width, frame.height, 0.01);
  const px = await layerPixels(bare, design, Math.min(nativePxPerMm(el) ?? fit, fit));
  return px ? fitRgba(px, side) : null;
};

/** A picture (data URL) decoded, the longer side at most `side` px. */
export const loadPicture = async (src: string, side: number): Promise<Rgba | null> => {
  const natural = await measureImage(src);
  const k = natural ? Math.min(1, side / Math.max(natural.width, natural.height)) : 1;
  const px = await decodePixels(
    src,
    natural ? Math.max(1, Math.round(natural.width * k)) : undefined,
    natural ? Math.max(1, Math.round(natural.height * k)) : undefined
  );
  return px ? fitRgba(px, side) : null;
};
