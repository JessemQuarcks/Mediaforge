/**
 * Image ▸ Canvas Size: a new working area, the artwork left at its size.
 *
 * The anchor says which part of the label stays put: anchored top-left, the
 * label grows (or is cut) on the right and at the bottom; anchored in the
 * middle, evenly on all sides. The result is a crop box in the old label's
 * millimetres — larger than the label where it grows — which the canvas
 * crop applies (see crop/canvasCrop.ts), so layers, guides, slices, paths,
 * alpha channels and the selection all stay where they were on the artwork.
 * Nothing is deleted unless asked: what ends up past the edges is hidden.
 */
import { MAX_SIZE_MM, MIN_SIZE_MM } from "../storage";
import type { Rect } from "../imageEdit";
import type { PrintUnit } from "./model";
import { mmForPixels, mmToUnit, pixelsFor, unitToMm } from "./model";
import { tr } from "../../i18n";

/** A canvas size field's unit: a print unit, pixels at the document's resolution, or a percentage of the current size. */
export type CanvasUnit = PrintUnit | "px" | "percent";

/** 0, ½ or 1 of the way across and down: which point of the label stays put. */
export interface Anchor {
  x: 0 | 0.5 | 1;
  y: 0 | 0.5 | 1;
}

export const CENTRE: Anchor = { x: 0.5, y: 0.5 };

export const ANCHORS: Anchor[] = [0, 0.5, 1].flatMap((y) => [0, 0.5, 1].map((x) => ({ x, y }) as Anchor));

/** A size in a unit → mm. `current` is what percent is of, and what relative adds to. */
export const canvasToMm = (value: number, unit: CanvasUnit, current: number, ppi: number, relative: boolean): number => {
  const mm = unit === "percent" ? (current * value) / 100 : unit === "px" ? mmForPixels(value, ppi) : unitToMm(value, unit);
  return relative ? current + mm : mm;
};

/** mm → a size in a unit (what the field shows). */
export const mmToCanvas = (mm: number, unit: CanvasUnit, current: number, ppi: number, relative: boolean): number => {
  const shown = relative ? mm - current : mm;
  if (unit === "percent") return (shown / current) * 100;
  if (unit === "px") return relative ? pixelsFor(mm, ppi) - pixelsFor(current, ppi) : pixelsFor(mm, ppi);
  return mmToUnit(shown, unit);
};

/** The crop box, in the old label's mm, that gives a `width` × `height` label anchored at `anchor`. */
export const canvasBox = (current: { width: number; height: number }, size: { width: number; height: number }, anchor: Anchor): Rect => ({
  // + 0: no -0 when anchored at the start.
  x: (current.width - size.width) * anchor.x + 0,
  y: (current.height - size.height) * anchor.y + 0,
  width: size.width,
  height: size.height,
});

/** Why this size can't be used, or null. */
export const canvasSizeProblem = (size: { width: number; height: number }): string | null => {
  const ok = (mm: number) => mm >= MIN_SIZE_MM - 1e-9 && mm <= MAX_SIZE_MM + 1e-9;
  return ok(size.width) && ok(size.height) ? null : tr("imageSize.printSizeRange", { min: MIN_SIZE_MM, max: MAX_SIZE_MM });
};

/**
 * The arrow each cell of the anchor grid shows: from the anchor outwards
 * where the label grows, inwards where it shrinks; none on the anchor
 * itself or on cells that aren't next to it. [dx, dy] in −1…1.
 */
export const anchorArrow = (cell: Anchor, anchor: Anchor, grow: { x: boolean; y: boolean }): [number, number] | null => {
  const dx = (cell.x - anchor.x) * 2;
  const dy = (cell.y - anchor.y) * 2;
  if ((dx === 0 && dy === 0) || Math.abs(dx) > 1 || Math.abs(dy) > 1) return null;
  return [dx * (grow.x ? 1 : -1), dy * (grow.y ? 1 : -1)];
};
