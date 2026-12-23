/**
 * Keeping barcodes as vectors on paper.
 *
 * A browser prints vector shapes at the printer's own resolution — unless a
 * CSS filter is applied to them, when it prints a 300 dpi picture of that
 * part of the page instead (measured in Chrome). Bars then land on that
 * picture's pixels, a little uneven in width. Filters reach a barcode from
 * Grayscale mode, from adjustment layers above it and from its own layer
 * styles. This decides which codes can step out of the Grayscale filter
 * (they are black on white: grey already) and says why another can't
 * print as vectors.
 */
import type { BarcodeElement, LabelDesign, LabelElement } from "../../types";
import { isAdjustmentLayer } from "../adjustments";
import { isEffectivelyVisible } from "../layers";
import { needsBackdrop } from "../layerStyle";
import { boxCorners, hasWarp } from "../transform";
import { liftedInkLayers } from "../duotone/lift";
import { tr } from "../../i18n";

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

/** What of its own makes a barcode print as a picture, in words — or null. */
const ownFilter = (el: BarcodeElement): string | null => {
  const { blendMode: _mode, ...styles } = el.layerStyle ?? {};
  void _mode;
  if (Object.keys(styles).length > 0) return "its layer style";
  if (hasWarp(el)) return "its warp";
  if (el.mask?.enabled || el.vectorMask?.enabled) return "its mask";
  return null;
};

/** A barcode with nothing of its own between it and the paper: no styles, masks, warp or transparency. */
const isPlain = (el: BarcodeElement): boolean =>
  ownFilter(el) === null && !el.layerStyle?.blendMode && (el.opacity === undefined || el.opacity === 100);

const NONE: ReadonlySet<string> = new Set();

/**
 * In Grayscale mode, the barcodes that can be drawn over the greyed label
 * rather than inside it — looking exactly the same, but printed as vectors.
 * That holds for a plain code with no visible layer above it that touches
 * it (so lifting it changes nothing about what covers what).
 */
export const liftedBarcodes = (design: LabelDesign): ReadonlySet<string> => {
  if (design.colorMode?.model !== "grayscale") return NONE;
  let out: Set<string> | null = null;
  design.elements.forEach((el, i) => {
    if (el.type !== "barcode" || !isPlain(el) || !isEffectivelyVisible(el, design.groups)) return;
    for (let k = i + 1; k < design.elements.length; k += 1) {
      const above = design.elements[k];
      if (isEffectivelyVisible(above, design.groups) && overlaps(el, above)) return;
    }
    (out ??= new Set()).add(el.id);
  });
  return out ?? NONE;
};

/**
 * Why this barcode reaches paper as a 300 dpi picture rather than vectors,
 * or null when it prints as vectors.
 */
export const pictureReason = (design: LabelDesign, el: BarcodeElement): string | null => {
  const own = ownFilter(el);
  if (own) return own;
  const at = design.elements.findIndex((e) => e.id === el.id);
  for (let k = at + 1; k < design.elements.length; k += 1) {
    const above = design.elements[k];
    if (!isEffectivelyVisible(above, design.groups)) continue;
    // A clipped adjustment reaches only the layer directly beneath it.
    if (isAdjustmentLayer(above) && (!above.clip || k === at + 1)) return tr("barcode.print.theAdjustmentLayerNameAboveIt", { name: above.name });
    if (needsBackdrop(above.layerStyle)) return tr("barcode.print.theBlendingOptionsOfNameAbove", { name: above.name });
  }
  if (design.colorMode?.model === "grayscale" && !liftedBarcodes(design).has(el.id)) return tr("barcode.print.grayscaleModeWithALayerOver");
  // A duotone's look is a filter over the whole label. A code in a spot ink of its own, clear of the layers above, is drawn outside it.
  if (design.colorMode?.model === "duotone" && !liftedInkLayers(design).has(el.id)) return tr("barcode.print.duotoneMode");
  return null;
};

/** The warning for a code that prints as a picture. */
export const pictureWarning = (reason: string): string =>
  tr("barcode.print.becauseOfReasonTheBrowserPrints", { reason });
