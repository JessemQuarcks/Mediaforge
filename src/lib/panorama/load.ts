/**
 * Reading a panorama's photos at the size the merge needs: a picture file
 * decoded (in a worker where that works), or a layer drawn at its own
 * resolution. A module of its own, so tests can stand in for the browser's
 * decoder.
 */
import type { LabelDesign } from "../../types";
import type { Rgba } from "./features";
import { fitRgba } from "./features";
import type { PhotoSource } from "./sources";
import { measureImage } from "../imageFiles";
import { decodePixels } from "../jobs/render";
import { layerPixels } from "../selection/compose";
import { nativePxPerMm } from "../contentAwareScale/source";

/** A photo's pixels, its longer side at most `side` px. Null when it can't be read here. */
export const loadPhoto = async (source: PhotoSource, design: LabelDesign, side: number, signal?: AbortSignal): Promise<Rgba | null> => {
  if (source.kind === "layer") {
    const el = design.elements.find((e) => e.id === source.layerId);
    if (!el) return null;
    // At the layer's own resolution, or less.
    const fit = side / Math.max(el.width, el.height, 0.01);
    const px = await layerPixels(el, design, Math.min(nativePxPerMm(el) ?? fit, fit));
    return px ? fitRgba(px, side) : null;
  }
  const natural = await measureImage(source.src);
  const k = natural ? Math.min(1, side / Math.max(natural.width, natural.height)) : 1;
  const px = await decodePixels(
    source.src,
    natural ? Math.max(1, Math.round(natural.width * k)) : undefined,
    natural ? Math.max(1, Math.round(natural.height * k)) : undefined,
    { signal }
  );
  return px ? fitRgba(px, side) : null;
};
