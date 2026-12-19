/**
 * A focus stack from start to finish, as the editor runs it: the frames —
 * picture files, or picture and pixel layers already on the label — read at
 * the size the stack needs, stacked in the job pool, and each layer and its
 * mask encoded for the design.
 */
import type { LabelDesign } from "../../types";
import type { Rgba } from "../panorama/features";
import { loadPhoto } from "../panorama/load";
import type { MergedLayer } from "../panorama/place";
import type { PhotoSource } from "../panorama/sources";
import { UnreadablePhoto, greyPng } from "../panorama/sources";
import { runJob } from "../jobs";
import { encodePng } from "../jobs/render";
import { RASTER_MAX_PX } from "../raster";
import type { StackOptions, StackResult } from "./index";
import { frameSide } from "./index";

/** A stack ready to place: a layer per frame, bottom first, each with its mask. */
export interface Stacked {
  width: number;
  height: number;
  layers: MergedLayer[];
  /** Names of the frames that could not be lined up and were used where they were. */
  unaligned: string[];
  /** Each frame's name and the share of the picture it supplies (0–1), in the order given. */
  usage: { name: string; share: number }[];
  cropped: boolean;
}

export type StackStep = "reading" | "stacking" | "saving";

/** The frames in the order a camera numbers them: by name, digits compared as numbers. */
export const inShootingOrder = <T extends { name: string }>(frames: readonly T[]): T[] =>
  [...frames].sort((p, q) => p.name.localeCompare(q.name, undefined, { numeric: true, sensitivity: "base" }));

/** `onProgress` hears 0…1 and what is being done. */
export const stackPhotos = async (
  sources: readonly PhotoSource[],
  design: LabelDesign,
  options: StackOptions,
  run: { signal?: AbortSignal; onProgress?: (fraction: number, step: StackStep) => void } = {}
): Promise<Stacked> => {
  const { signal, onProgress } = run;
  const side = frameSide(sources.length, RASTER_MAX_PX);
  const photos: Rgba[] = [];
  for (let i = 0; i < sources.length; i += 1) {
    onProgress?.((0.1 * i) / sources.length, "reading");
    const px = await loadPhoto(sources[i], design, side, signal);
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    if (!px) throw new UnreadablePhoto(sources[i].name);
    photos.push(px);
  }
  const result: StackResult = await runJob("focusStack", { photos, ...options }, { signal, onProgress: (f) => onProgress?.(0.1 + 0.75 * f, "stacking") });
  const layers: MergedLayer[] = [];
  for (let k = 0; k < result.layers.length; k += 1) {
    onProgress?.(0.85 + (0.15 * k) / result.layers.length, "saving");
    const l = result.layers[k];
    layers.push({
      name: sources[l.index].name,
      x: l.x,
      y: l.y,
      width: l.img.width,
      height: l.img.height,
      src: await encodePng(l.img, { signal }),
      mask: { src: await greyPng(l.mask, signal), pxWidth: l.mask.width, pxHeight: l.mask.height },
    });
  }
  onProgress?.(1, "saving");
  return {
    width: result.width,
    height: result.height,
    layers,
    unaligned: result.unaligned.map((i) => sources[i].name),
    usage: result.usage.map((share, i) => ({ name: sources[i].name, share })),
    cropped: result.cropped,
  };
};
