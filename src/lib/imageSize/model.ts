/**
 * Image ▸ Image Size, worked out without a screen.
 *
 * A design is physical: its print size is stored in millimetres, and its
 * resolution (pixels per inch) says how many pixels that is. The pixel
 * dimensions are never stored. They are always
 *
 *     pixels = round(millimetres / 25.4 × ppi)
 *
 * which is exactly the size Export writes at that DPI (see export/plan.ts),
 * so what the dialog says is what you get.
 *
 * The draft keeps the print size and resolution exactly as worked out (no
 * rounding), and each edit is worked out from the ORIGINAL values, never
 * from the previous keystroke, so typing "1200" doesn't drift through 1, 12
 * and 120 on the way.
 *
 * - Resample on: the pixel count may change. Changing the resolution keeps
 *   the print size (pixel layers gain or lose pixels); changing the print
 *   size keeps the resolution; changing the pixels keeps the resolution and
 *   moves the print size, snapped to whole pixels at it.
 * - Resample off: the pixels stay exactly as they are, so print size and
 *   resolution trade against each other: width × ppi never changes. Width
 *   and height are then always linked.
 */
import { MAX_SIZE_MM, MIN_SIZE_MM } from "../storage";
import { MAX_RESOLUTION, MIN_RESOLUTION, RASTER_MAX_PX } from "../raster";
import type { ResampleMethod } from "./resample";
import { tr } from "../../i18n";

export const MM_PER_INCH = 25.4;
export const MM_PER_POINT = 25.4 / 72;
export const CM_PER_INCH = 2.54;

/* ---------- units ---------- */

/** Units for a print size. */
export type PrintUnit = "mm" | "cm" | "in" | "pt";
/** Units for a pixel size. */
export type PixelUnit = "px" | "percent";
/** Units for a resolution. */
export type ResolutionUnit = "ppi" | "ppcm";

export const PRINT_UNITS: { value: PrintUnit; label: string }[] = [
  { value: "mm", get label() { return tr("imageSize.millimetres"); } },
  { value: "cm", get label() { return tr("imageSize.centimetres"); } },
  { value: "in", get label() { return tr("imageSize.inches"); } },
  { value: "pt", get label() { return tr("imageSize.points"); } },
];

export const PIXEL_UNITS: { value: PixelUnit; label: string }[] = [
  { value: "px", get label() { return tr("imageSize.pixels"); } },
  { value: "percent", get label() { return tr("imageSize.percent"); } },
];

export const RESOLUTION_UNITS: { value: ResolutionUnit; label: string }[] = [
  { value: "ppi", get label() { return tr("imageSize.pixelsPerInch"); } },
  { value: "ppcm", get label() { return tr("imageSize.pixelsPerCentimetre"); } },
];

const MM_PER: Record<PrintUnit, number> = { mm: 1, cm: 10, in: MM_PER_INCH, pt: MM_PER_POINT };

export const mmToUnit = (mm: number, unit: PrintUnit) => mm / MM_PER[unit];
export const unitToMm = (value: number, unit: PrintUnit) => value * MM_PER[unit];

export const ppiToUnit = (ppi: number, unit: ResolutionUnit) => (unit === "ppcm" ? ppi / CM_PER_INCH : ppi);
export const unitToPpi = (value: number, unit: ResolutionUnit) => (unit === "ppcm" ? value * CM_PER_INCH : value);

/** Whole pixels for a length at a resolution — exactly as Export counts them. */
export const pixelsFor = (mm: number, ppi: number) => Math.max(1, Math.round((mm / MM_PER_INCH) * ppi));

/** The length of a whole number of pixels at a resolution. */
export const mmForPixels = (px: number, ppi: number) => (px / ppi) * MM_PER_INCH;

/* ---------- the draft ---------- */

export interface ImageSizeValues {
  widthMm: number;
  heightMm: number;
  /** ppi */
  resolution: number;
}

export interface ImageSizeDraft extends ImageSizeValues {
  /** What the design was when the dialog opened. */
  original: ImageSizeValues;
  resample: boolean;
  method: ResampleMethod;
  /** Width and height keep their proportions. Always on without resampling. */
  constrain: boolean;
  /** Layer styles (shadows, strokes, glows…) scale with the layers. */
  scaleStyles: boolean;
}

export const startDraft = (design: { width: number; height: number; resolution?: number }, defaults: Partial<Pick<ImageSizeDraft, "resample" | "method" | "scaleStyles">> = {}): ImageSizeDraft => {
  const original = { widthMm: design.width, heightMm: design.height, resolution: design.resolution ?? 300 };
  return {
    ...original,
    original,
    resample: defaults.resample ?? true,
    method: defaults.method ?? "automatic",
    constrain: true,
    scaleStyles: defaults.scaleStyles ?? true,
  };
};

/** The draft's pixel dimensions. */
export const draftPixels = (d: ImageSizeValues) => ({ width: pixelsFor(d.widthMm, d.resolution), height: pixelsFor(d.heightMm, d.resolution) });

/** height ÷ width of the original. */
const aspect = (d: ImageSizeDraft) => d.original.heightMm / d.original.widthMm;

export type ImageSizeEdit =
  | { field: "pixelWidth" | "pixelHeight"; px: number }
  | { field: "percentWidth" | "percentHeight"; percent: number }
  | { field: "printWidth" | "printHeight"; mm: number }
  | { field: "resolution"; ppi: number }
  | { field: "resample"; on: boolean }
  | { field: "constrain"; on: boolean }
  | { field: "method"; method: ResampleMethod }
  | { field: "scaleStyles"; on: boolean };

/** Without resampling, the pixels are the original's: width × ppi is fixed, and only the scale of the whole moves. */
const atScale = (d: ImageSizeDraft, k: number): ImageSizeDraft => ({
  ...d,
  widthMm: d.original.widthMm * k,
  heightMm: d.original.heightMm * k,
  resolution: d.original.resolution / k,
});

/**
 * A new length on one side, the other following if linked. `snap`: the
 * length came from a pixel count, so the side that follows is snapped to
 * whole pixels too.
 */
const sideTo = (d: ImageSizeDraft, side: "width" | "height", mm: number, snap: boolean): ImageSizeDraft => {
  if (!d.resample) return atScale(d, mm / (side === "width" ? d.original.widthMm : d.original.heightMm));
  const next = { ...d, [side === "width" ? "widthMm" : "heightMm"]: mm };
  if (!d.constrain) return next;
  let other = side === "width" ? mm * aspect(d) : mm / aspect(d);
  if (snap) other = mmForPixels(pixelsFor(other, d.resolution), d.resolution);
  return { ...next, [side === "width" ? "heightMm" : "widthMm"]: other };
};

export const editDraft = (d: ImageSizeDraft, e: ImageSizeEdit): ImageSizeDraft => {
  switch (e.field) {
    case "pixelWidth":
      return sideTo(d, "width", mmForPixels(e.px, d.resolution), true);
    case "pixelHeight":
      return sideTo(d, "height", mmForPixels(e.px, d.resolution), true);
    case "percentWidth": {
      // A percentage of the original pixels, in whole pixels.
      const px = Math.max(1, Math.round((pixelsFor(d.original.widthMm, d.original.resolution) * e.percent) / 100));
      return sideTo(d, "width", mmForPixels(px, d.resolution), true);
    }
    case "percentHeight": {
      const px = Math.max(1, Math.round((pixelsFor(d.original.heightMm, d.original.resolution) * e.percent) / 100));
      return sideTo(d, "height", mmForPixels(px, d.resolution), true);
    }
    case "printWidth":
      return sideTo(d, "width", e.mm, false);
    case "printHeight":
      return sideTo(d, "height", e.mm, false);
    case "resolution":
      // Resampling keeps the print size; not resampling keeps the pixels.
      return d.resample ? { ...d, resolution: e.ppi } : atScale(d, d.original.resolution / e.ppi);
    case "resample": {
      if (e.on === d.resample) return d;
      if (e.on) return { ...d, resample: true };
      // Turning it off puts the original pixels back, at the print width chosen, as in Photoshop.
      return atScale({ ...d, resample: false, constrain: true }, d.widthMm / d.original.widthMm);
    }
    case "constrain": {
      if (!d.resample) return d;
      if (!e.on) return { ...d, constrain: false };
      // Linking again: the height follows the width, in the original proportions.
      return { ...d, constrain: true, heightMm: d.widthMm * aspect(d) };
    }
    case "method":
      return { ...d, method: e.method };
    case "scaleStyles":
      return { ...d, scaleStyles: e.on };
  }
};

/** Back to the design as it is. */
export const resetDraft = (d: ImageSizeDraft): ImageSizeDraft => ({ ...d, ...d.original, constrain: true });

/* ---------- what applying it does ---------- */

export interface ImageSizePlan {
  /** Print size scale, x and y. 1 = unchanged. */
  sx: number;
  sy: number;
  /** The new resolution, ppi. */
  resolution: number;
  /** The resolution before, ppi. */
  fromResolution: number;
  /** Pixel layers and masks gain or lose pixels by these factors (1 = untouched). */
  fx: number;
  fy: number;
  method: ResampleMethod;
  scaleStyles: boolean;
  widthMm: number;
  heightMm: number;
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

export const planOf = (d: ImageSizeDraft): ImageSizePlan => {
  const o = d.original;
  const sx = d.widthMm / o.widthMm;
  const sy = d.heightMm / o.heightMm;
  // Pixel density relative to the label is kept: a layer gains pixels as the label grows or the resolution rises.
  const fx = d.resample ? sx * (d.resolution / o.resolution) : 1;
  const fy = d.resample ? sy * (d.resolution / o.resolution) : 1;
  return {
    sx: near(sx, 1) ? 1 : sx,
    sy: near(sy, 1) ? 1 : sy,
    resolution: d.resolution,
    fromResolution: o.resolution,
    fx: near(fx, 1) ? 1 : fx,
    fy: near(fy, 1) ? 1 : fy,
    method: d.method,
    scaleStyles: d.scaleStyles,
    widthMm: d.widthMm,
    heightMm: d.heightMm,
  };
};

/** Whether applying the draft would change anything. */
export const draftChanges = (d: ImageSizeDraft) => {
  const p = planOf(d);
  return p.sx !== 1 || p.sy !== 1 || p.fx !== 1 || p.fy !== 1 || !near(d.resolution, d.original.resolution);
};

/* ---------- what can't be done, and what to know ---------- */

/** The most an export can hold, as export/plan.ts (kept here to avoid loading the export code). */
const MAX_SIDE_PX = 16384;
const MAX_AREA_PX = 64_000_000;

export interface DraftCheck {
  /** Reasons OK can't be pressed. */
  errors: string[];
  /** Things worth knowing before pressing it. */
  warnings: string[];
}

export interface PixelLayerInfo {
  name: string;
  pxWidth: number;
  pxHeight: number;
  /** Layer mm, for its resolution. */
  width: number;
  height: number;
}

export const checkDraft = (d: ImageSizeDraft, layers: PixelLayerInfo[] = []): DraftCheck => {
  const errors: string[] = [];
  const warnings: string[] = [];
  const range = (mm: number) => mm >= MIN_SIZE_MM - 1e-9 && mm <= MAX_SIZE_MM + 1e-9;
  if (!range(d.widthMm) || !range(d.heightMm)) errors.push(tr("imageSize.printSizeRange", { min: MIN_SIZE_MM, max: MAX_SIZE_MM }));
  if (d.resolution < MIN_RESOLUTION - 1e-9 || d.resolution > MAX_RESOLUTION + 1e-9) errors.push(tr("imageSize.resolutionRange", { min: MIN_RESOLUTION, max: MAX_RESOLUTION }));
  if (errors.length) return { errors, warnings };

  const px = draftPixels(d);
  if (px.width > MAX_SIDE_PX || px.height > MAX_SIDE_PX || px.width * px.height > MAX_AREA_PX) {
    warnings.push(tr("imageSize.tooManyPixelsToExport", { width: px.width, height: px.height }));
  }
  const plan = planOf(d);
  if (plan.fx !== 1 || plan.fy !== 1) {
    // Pixel layers hold at most RASTER_MAX_PX a side: say which would stop short, and at what resolution.
    for (const l of layers) {
      const w = l.pxWidth * plan.fx;
      const h = l.pxHeight * plan.fy;
      const over = Math.max(w, h) / RASTER_MAX_PX;
      if (over > 1) {
        const ppi = Math.round(((l.pxWidth * plan.fx) / over / (l.width * plan.sx)) * MM_PER_INCH);
        warnings.push(tr("imageSize.layerCapped", { name: l.name, max: RASTER_MAX_PX, ppi }));
      }
    }
    if (plan.fx > 1 || plan.fy > 1) warnings.push(tr("imageSize.upsamplingAddsNoDetail"));
  }
  return { errors, warnings };
};
