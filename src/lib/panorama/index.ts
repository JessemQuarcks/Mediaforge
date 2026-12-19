/**
 * Photomerge: overlapping photos made into one panorama — matched, aligned
 * in the chosen layout, evened out, seamed, blended and cropped — as a layer
 * per photo with a layer mask (see align.ts and compose.ts).
 *
 * `stitch` is the whole job, as the worker pool runs it; it pauses between
 * steps so it can be cancelled.
 */
import type { Features, Rgba } from "./features";
import { detectFeatures } from "./features";
import type { Layout, ResolvedLayout } from "./align";
import { align, matchPairs } from "./align";
import type { Composite } from "./compose";
import { compose } from "./compose";
import { progressSpan } from "../jobs/progress";

export type { Layout, ResolvedLayout } from "./align";
export { LAYOUTS } from "./align";

/** The most photos one panorama is made from. */
export const MAX_PHOTOS = 16;
/** Said by a failed merge, for the editor to put into words. */
export const NO_OVERLAP = "panorama:no-overlap";
export const TOO_FEW = "panorama:too-few";

export interface StitchRequest {
  photos: Rgba[];
  layout: Layout;
  blend: boolean;
  tones: boolean;
  crop: boolean;
  /** The panorama's longer side, at most (px). */
  maxSide: number;
}

export interface StitchResult extends Composite {
  layout: ResolvedLayout;
  /** Photos (by index) that overlap none of the others and were left out. */
  dropped: number[];
  notes: ("perspectiveTooWide" | "perspectiveFailed")[];
}

/**
 * A long side, in px, each photo is read at: enough for a panorama of
 * `maxSide` px made of `count` overlapping photos, never needlessly more.
 */
export const photoSide = (count: number, maxSide: number): number => Math.round(Math.min(2400, Math.max(1200, (maxSide * 2.2) / Math.max(1, count))));

export const stitch = async (req: StitchRequest, checkpoint: () => Promise<void> = async () => {}): Promise<StitchResult> => {
  const { photos } = req;
  if (photos.length < 2) throw new Error(TOO_FEW);
  const features: Features[] = [];
  for (let i = 0; i < photos.length; i += 1) {
    await checkpoint();
    features.push(progressSpan((0.3 * i) / photos.length, (0.3 * (i + 1)) / photos.length, () => detectFeatures(photos[i])));
  }
  await checkpoint();
  const sizes = photos.map((p) => ({ width: p.width, height: p.height }));
  const pairs = progressSpan(0.3, 0.45, () => matchPairs(features, sizes));
  await checkpoint();
  const alignment = progressSpan(0.45, 0.5, () => align(features, sizes, req.layout, pairs));
  if (!alignment) throw new Error(NO_OVERLAP);
  await checkpoint();
  const composite = progressSpan(0.5, 1, () => compose(photos, alignment, { blend: req.blend, tones: req.tones, crop: req.crop, maxSide: req.maxSide }));
  return { ...composite, layout: alignment.layout, dropped: alignment.dropped, notes: alignment.notes };
};
