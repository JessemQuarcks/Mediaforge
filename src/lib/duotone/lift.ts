/**
 * Showing spot inks beside a duotone.
 *
 * A duotone's look is a filter over the whole label: every colour becomes
 * its grey, through the inks' curves. A layer put in a spot ink of its own
 * does not print that way — it is solid on its ink's plate, knocking the
 * duotone out — so, where it can, it is drawn over the filtered label
 * rather than inside it, in its ink's own colour. That holds for a layer
 * with nothing above it that the filter still has to reach: lifting it then
 * changes nothing about what covers what. (The barcodes of Grayscale mode
 * step out of its filter the same way: see `barcode/print.ts`.)
 */
import type { LabelDesign, LabelElement } from "../../types";
import { isEffectivelyVisible } from "../layers";
import { findInk, spotFor } from "../spots/inks";
import { boxCorners } from "../transform";
import { isDuotone } from "./model";

const bounds = (el: LabelElement) => {
  const pts = boxCorners(el);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};

const overlaps = (a: LabelElement, b: LabelElement): boolean => {
  const p = bounds(a);
  const q = bounds(b);
  return p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1;
};

/** Layers whose own drawing is all there is to them: nothing of theirs depends on what lies beneath. */
const standsAlone = (el: LabelElement): boolean =>
  (el.type === "shape" || el.type === "text" || el.type === "number" || el.type === "barcode") && !el.layerStyle?.blendMode && !(el as { clip?: boolean }).clip;

const NONE: ReadonlySet<string> = new Set();

/**
 * In Duotone mode, the layers in a spot ink of their own that are drawn
 * over the duotone's look instead of through it: whole layers in an ink,
 * with no visible layer above them that is still inside the look and
 * touches them.
 */
export const liftedInkLayers = (design: LabelDesign): ReadonlySet<string> => {
  if (!isDuotone(design)) return NONE;
  let out: Set<string> | null = null;
  // From the top: what stays in the look above a layer keeps that layer in it too.
  const inside: LabelElement[] = [];
  for (let i = design.elements.length - 1; i >= 0; i -= 1) {
    const el = design.elements[i];
    if (!isEffectivelyVisible(el, design.groups)) continue;
    const spot = spotFor(el, "layer");
    if (spot && findInk(design, spot.inkId) && standsAlone(el) && !inside.some((above) => overlaps(el, above))) (out ??= new Set()).add(el.id);
    else inside.push(el);
  }
  return out ?? NONE;
};
