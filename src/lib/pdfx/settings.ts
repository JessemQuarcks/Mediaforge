/**
 * What a PDF/X-4 export is asked for, beyond what every export is: how much
 * bleed, which printer's marks, and how black is separated. (Which profile
 * is the print condition of View ▸ Proof Setup, chosen in the dialog too.)
 */
import type { LabelDesign } from "../../types";
import type { Box } from "../dieline/model";
import { bleedBox, hasDielines, trimBox } from "../dieline/model";

export interface PdfxMarks {
  /** Crop (trim) marks: where the page is cut. */
  crop: boolean;
  /** Bleed marks: where the bleed ends. */
  bleed: boolean;
  /** Registration marks: targets printed on every plate, to line the plates up by. */
  registration: boolean;
  /** Colour bars: patches of the process inks, solid and tinted, to check the press by. */
  colorBars: boolean;
}

export interface PdfxSettings {
  /** Write the PDF as PDF/X-4. */
  enabled: boolean;
  /** How far the artwork runs past the trim, mm. A design with a dieline has its own (see `pressGeometry`). */
  bleed: number;
  marks: PdfxMarks;
  /** The gap between the bleed's edge and the marks, mm. */
  markOffset: number;
  /** Pure black (#000000) is printed in black ink alone, not built from four. */
  pureBlack: boolean;
}

export const MAX_PRESS_BLEED = 25;
export const MAX_MARK_OFFSET = 10;
/** How long a crop mark is, mm. */
export const MARK_LENGTH = 5;
/** Quarter of a point: the weight every mark is drawn at, mm. */
export const MARK_WEIGHT = 0.0882;

export const DEFAULT_PDFX: PdfxSettings = {
  enabled: false,
  bleed: 3,
  marks: { crop: true, bleed: false, registration: false, colorBars: false },
  markOffset: 2,
  pureBlack: true,
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v)) * 100) / 100 : fallback);
const flag = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);

export const normalizePdfx = (value: unknown): PdfxSettings => {
  const d = DEFAULT_PDFX;
  if (!isRecord(value)) return { ...d, marks: { ...d.marks } };
  const m = isRecord(value.marks) ? value.marks : {};
  return {
    enabled: flag(value.enabled, d.enabled),
    bleed: num(value.bleed, 0, MAX_PRESS_BLEED, d.bleed),
    marks: { crop: flag(m.crop, d.marks.crop), bleed: flag(m.bleed, d.marks.bleed), registration: flag(m.registration, d.marks.registration), colorBars: flag(m.colorBars, d.marks.colorBars) },
    markOffset: num(value.markOffset, 0, MAX_MARK_OFFSET, d.markOffset),
    pureBlack: flag(value.pureBlack, d.pureBlack),
  };
};

export const anyMarks = (marks: PdfxMarks) => marks.crop || marks.bleed || marks.registration || marks.colorBars;

/* -------------------------------------------------------------------------
 * The page
 * ---------------------------------------------------------------------- */

/** Where a label lies on its press page, all in millimetres from the label's own top-left corner. */
export interface PressGeometry {
  /** Where the page is cut: the dieline's box, or the label itself. */
  trim: Box;
  /** The trim and its bleed: what of the label's plane the page shows. */
  bleed: Box;
  /** The band around the bleed the marks are drawn in, mm; 0 without marks. */
  margin: number;
  /** The bleed is the dieline's own, not the export's setting. */
  fromDieline: boolean;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The page a label is put on. With a dieline (and the export carrying it),
 * the cut is the dieline's and so is the bleed; otherwise the label's edge
 * is the trim and the bleed is the export's.
 */
export const pressGeometry = (design: Pick<LabelDesign, "width" | "height" | "paths">, pdfx: PdfxSettings, withDieline: boolean): PressGeometry => {
  const cut = withDieline && hasDielines(design) ? trimBox(design) : null;
  const trim = cut ?? { x: 0, y: 0, width: design.width, height: design.height };
  const grown = cut ? bleedBox(design) : null;
  const bleed = grown ?? { x: r3(trim.x - pdfx.bleed), y: r3(trim.y - pdfx.bleed), width: r3(trim.width + pdfx.bleed * 2), height: r3(trim.height + pdfx.bleed * 2) };
  return { trim, bleed, margin: anyMarks(pdfx.marks) ? r3(pdfx.markOffset + MARK_LENGTH + 1) : 0, fromDieline: !!cut };
};

/** The bleed on each side of the trim, mm: the least of the four, which is what a printer asks about. */
export const bleedAmount = (g: Pick<PressGeometry, "trim" | "bleed">): number =>
  r3(Math.max(0, Math.min(g.trim.x - g.bleed.x, g.trim.y - g.bleed.y, g.bleed.x + g.bleed.width - g.trim.x - g.trim.width, g.bleed.y + g.bleed.height - g.trim.y - g.trim.height)));
