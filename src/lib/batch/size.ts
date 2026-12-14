/**
 * How big a batch picture comes out. On its own, with nothing imported: the
 * pool's workers work the size out themselves once they have opened the
 * picture, and should load nothing else of the batch to do it.
 */

export type ResizeMode = "original" | "scale" | "fit" | "width" | "height" | "longEdge";

export interface ResizeSettings {
  mode: ResizeMode;
  /** "scale": percent of the original, 100 = unchanged. */
  percent: number;
  /** "fit" (the box the picture must fit inside), "width" and "height": pixels. */
  width: number;
  height: number;
  /** "longEdge": pixels along the longer side. */
  edge: number;
  /** Off: a picture already smaller than asked for is left at its size. */
  enlarge: boolean;
}

/** The most a canvas holds along one side. */
export const MAX_OUTPUT_PX = 16384;

export interface PxSize {
  width: number;
  height: number;
}

/** The size a picture of `src` pixels comes out at. Proportions are always kept. */
export const targetSize = (src: PxSize, resize: ResizeSettings): PxSize => {
  const w = Math.max(1, src.width);
  const h = Math.max(1, src.height);
  let k = 1;
  switch (resize.mode) {
    case "original":
      break;
    case "scale":
      k = resize.percent / 100;
      break;
    case "fit":
      k = Math.min(resize.width / w, resize.height / h);
      break;
    case "width":
      k = resize.width / w;
      break;
    case "height":
      k = resize.height / h;
      break;
    case "longEdge":
      k = resize.edge / Math.max(w, h);
      break;
  }
  if (!Number.isFinite(k) || k <= 0) k = 1;
  // "Scale" says how big outright; the others say a size to reach, which a small picture may already be inside.
  if (k > 1 && !resize.enlarge && resize.mode !== "scale") k = 1;
  // Never more than a canvas holds.
  k = Math.min(k, MAX_OUTPUT_PX / w, MAX_OUTPUT_PX / h);
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
};
