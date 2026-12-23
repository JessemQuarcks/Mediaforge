/**
 * The photos a panorama is made from — picture files, or picture and pixel
 * layers already on the label — read at the size the merge needs, the merge
 * run in the job pool, and its layers encoded for the design.
 */
import type { LabelDesign, LabelElement } from "../../types";
import type { Rgba } from "./features";
import type { Layout, StitchResult } from "./index";
import { photoSide } from "./index";
import type { Merged } from "./place";
import { loadPhoto } from "./load";
import { imageNameOf } from "../imageFiles";
import { readPicture } from "../pictureFiles";
import { runJob } from "../jobs";
import { encodePng } from "../jobs/render";
import { RASTER_MAX_PX } from "../raster";
import { MASK_MAX_PX } from "../masks";

export type PhotoSource =
  | { kind: "file"; key: string; name: string; src: string }
  | { kind: "layer"; key: string; name: string; layerId: string; src: string };

let keys = 0;
const nextKey = () => `photo-${(keys += 1)}`;

/** A picture file, read into the design's own kind of picture (a data URL). Rejects with a message fit to show. */
export const sourceFromFile = async (file: File): Promise<PhotoSource> => ({ kind: "file", key: nextKey(), name: imageNameOf(file), src: (await readPicture(file)).src });

/** Whether a layer can be a photo of a panorama: a picture or a pixel layer with something in it. */
export const isPhotoLayer = (el: LabelElement | null | undefined): el is Extract<LabelElement, { type: "image" | "raster" }> =>
  !!el && (el.type === "image" || el.type === "raster") && !!el.src;

export const sourceFromLayer = (el: LabelElement): PhotoSource | null =>
  isPhotoLayer(el) ? { kind: "layer", key: nextKey(), name: el.name, layerId: el.id, src: el.src } : null;

/** A mask plane as an opaque grey PNG, as layer masks are stored. */
export const greyPng = (plane: { width: number; height: number; data: Uint8ClampedArray }, signal?: AbortSignal) => {
  const rgba = new Uint8ClampedArray(plane.width * plane.height * 4);
  for (let i = 0; i < plane.data.length; i += 1) {
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = plane.data[i];
    rgba[i * 4 + 3] = 255;
  }
  return encodePng({ width: plane.width, height: plane.height, data: rgba }, { signal });
};

export interface MergeOptions {
  layout: Layout;
  blend: boolean;
  tones: boolean;
  crop: boolean;
}

/** Said when a photo can't be read; `detail` names it. */
export class UnreadablePhoto extends Error {
  constructor(readonly photo: string) {
    super(`unreadable:${photo}`);
  }
}

/**
 * The whole merge: the photos read, stitched in the job pool, and each layer
 * and mask encoded. `onProgress` hears 0…1 and what is being done.
 */
export const mergePhotos = async (
  sources: readonly PhotoSource[],
  design: LabelDesign,
  options: MergeOptions,
  run: { signal?: AbortSignal; onProgress?: (fraction: number, step: "reading" | "aligning" | "saving") => void } = {}
): Promise<Merged> => {
  const { signal, onProgress } = run;
  const maxSide = RASTER_MAX_PX;
  const side = photoSide(sources.length, maxSide);
  const photos: Rgba[] = [];
  for (let i = 0; i < sources.length; i += 1) {
    onProgress?.((0.1 * i) / sources.length, "reading");
    const px = await loadPhoto(sources[i], design, side, signal);
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    if (!px) throw new UnreadablePhoto(sources[i].name);
    photos.push(px);
  }
  const result: StitchResult = await runJob(
    "panorama",
    { photos, layout: options.layout, blend: options.blend, tones: options.tones, crop: options.crop, maxSide },
    { signal, onProgress: (f) => onProgress?.(0.1 + 0.8 * f, "aligning") }
  );
  const layers = [];
  for (let k = 0; k < result.layers.length; k += 1) {
    onProgress?.(0.9 + (0.1 * k) / result.layers.length, "saving");
    const l = result.layers[k];
    // A mask is stored at most MASK_MAX_PX a side: the grid it was worked out on is always within that.
    const mask = l.mask && Math.max(l.mask.width, l.mask.height) <= MASK_MAX_PX ? l.mask : null;
    layers.push({
      name: sources[l.index].name,
      x: l.x,
      y: l.y,
      width: l.img.width,
      height: l.img.height,
      src: await encodePng(l.img, { signal }),
      mask: mask ? { src: await greyPng(mask, signal), pxWidth: mask.width, pxHeight: mask.height } : null,
    });
  }
  onProgress?.(1, "saving");
  return {
    width: result.width,
    height: result.height,
    layers,
    layout: result.layout,
    dropped: result.dropped.map((i) => sources[i].name),
    notes: result.notes,
    cropped: result.cropped,
  };
};
