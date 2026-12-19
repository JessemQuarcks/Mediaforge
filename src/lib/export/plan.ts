/**
 * File ▸ Export image or PDF…: everything about an export that can be worked
 * out without drawing — what is exported, how many pixels it is, where each
 * label sits on a sheet, what the files are called and roughly how big they
 * will be. The drawing itself is in `render.ts`.
 *
 * Sizes are physical first: a design is millimetres, so an export is
 * "millimetres at a resolution". Scale is the same number said another way —
 * 100 % is one pixel per CSS pixel, i.e. 96 DPI, the size on screen at 100 %
 * zoom.
 */
import type { LabelDesign, PrintSettings } from "../../types";
import type { Selection } from "../selection/mask";
import { sampleGray, selectionBounds } from "../selection/mask";
import type { Rgba } from "../selection/wand";
import { numberSeries } from "../numbering";
import { hasAnnotations } from "../annotations/model";
import { hasDielines } from "../dieline/model";
import type { PdfxSettings } from "../pdfx/settings";
import { DEFAULT_PDFX, normalizePdfx } from "../pdfx/settings";
import { readingOrder, sliceLabel, slicesOf } from "../slices";
import type { Paper } from "../printData";
import { PAGE_MARGIN, PAPERS, activeData, rowDesign, sheetLayout } from "../printData";
import { MAX_COPIES, artboardCopies, artboardIncluded, artboardName } from "../artboards";
import type { PrintCondition } from "../color/condition";
import type { ProofSettings } from "../color/proof";
import { tr } from "../../i18n";
import { fixed } from "../../i18n/format";

export type ExportFormat = "png" | "jpeg" | "webp" | "pdf" | "svg";
export type ExportSource = "composite" | "selection" | "sheet" | "slices";

export interface ExportSettings {
  format: ExportFormat;
  source: ExportSource;
  /** Output pixels per physical inch of the design. */
  dpi: number;
  /** 1–100, for the lossy formats (JPEG, WebP, and the pages of a PDF). */
  quality: number;
  /** Keep transparent areas transparent (PNG and WebP). Off: on white. */
  transparent: boolean;
  /** The paper a print sheet is laid out on (see `PAPERS`). */
  paperId: string;
  /**
   * Draw the design's measurements, count markers and notes over it. Asked
   * for each time: never remembered, so no export carries them by accident.
   */
  annotations: boolean;
  /**
   * Write the colour profile into the file (sRGB; for a CMYK PDF, the press
   * profile and the output intent). Off: bare numbers, for the rare program
   * that chokes on a profile.
   */
  profile: boolean;
  /**
   * A PDF's colour: the working space, or converted to the print condition's
   * process inks (see `exportsCmyk`). Other formats are always RGB.
   */
  color: ExportColor;
  /**
   * Separations: a page (or file) per plate — cyan, magenta, yellow, black
   * and each spot ink — instead of one in full colour. Needs a CMYK print
   * condition (see `exportsSeparations`). Asked for each time, like the
   * annotations: an ordinary export never comes out in plates by accident.
   */
  separations: boolean;
  /**
   * A PDF drawn as vectors — shapes, paths and type written as what they
   * are, pictures only where a layer can be nothing else — rather than a
   * picture of each page (see `exportsVector`). SVG is always vectors.
   */
  vector: boolean;
  /**
   * Carry the design's dielines (see `dieline/model.ts`): in a PDF and an
   * SVG as paths in their spot colours over the artwork, in separations as
   * a plate of their own. A plain picture never shows them.
   */
  dieline: boolean;
  /**
   * PDF/X-4: a PDF made for a press — vectors and type kept, colours in the
   * output condition's process inks and spot inks as themselves, the
   * profile embedded, with bleed and printer's marks (see lib/pdfx).
   */
  pdfx: PdfxSettings;
}

export type ExportColor = "rgb" | "cmyk";

/** What the editor has open, as the export sees it. */
export interface ExportJob {
  design: LabelDesign;
  /** The serial number the flattened label shows (the one on the canvas). */
  number: number;
  print: PrintSettings;
  /** The pixel selection (marching ants), if there is one. */
  selection: Selection | null;
  /** The selected layers, groups expanded to their members. */
  layerIds: string[];
  /** The print condition and rendering View ▸ Proof Setup has chosen: what a CMYK PDF is separated for. */
  color?: { condition: PrintCondition; settings: ProofSettings };
  /**
   * Quick export: `layerIds` are the whole job — one layer, or a group's
   * members — exported on their own, whatever else is selected. The file is
   * named after `name` (the layer or group; for several layers, how many).
   */
  only?: { name: string; kind: "layer" | "group" | "layers" };
  /**
   * The artboards of the document `design` is one of, in order — when it has
   * more than one. The export can then take several of them at once (see
   * `artboardParts`).
   */
  artboards?: LabelDesign[];
}

/** What the export's files are named after: the layer or group of a quick export, otherwise the design. */
export const exportTitle = (job: Pick<ExportJob, "design" | "only">): { name: string; own: boolean } =>
  job.only ? { name: job.only.name, own: true } : { name: job.design.name, own: false };

/** Whether this export is converted to process colour: a PDF, asked for in CMYK, with a CMYK print condition to convert to. */
export const exportsCmyk = (job: Pick<ExportJob, "color">, settings: Pick<ExportSettings, "format" | "color">): boolean =>
  settings.format === "pdf" && settings.color === "cmyk" && job.color?.condition.space === "cmyk";

/** Whether this export is separated into plates: asked for, with a CMYK print condition to separate for. Any format: a PDF of plates, or a picture of each. */
export const exportsSeparations = (job: Pick<ExportJob, "color">, settings: Pick<ExportSettings, "separations">): boolean =>
  settings.separations && job.color?.condition.space === "cmyk";

/** Whether the pictures are separated for the press at all: converted to process (and spot) inks, whole or in plates. */
export const exportsInks = (job: Pick<ExportJob, "color">, settings: Pick<ExportSettings, "format" | "color" | "separations">): boolean =>
  exportsCmyk(job, settings) || exportsSeparations(job, settings);

/**
 * What a vector export can take: the whole label, the selected layers, or
 * the print sheet. Slices and a pixel selection are cuts out of a picture.
 */
export const vectorSource = (job: Pick<ExportJob, "selection" | "layerIds" | "only">, settings: Pick<ExportSettings, "source">): boolean =>
  settings.source === "composite" || settings.source === "sheet" || (settings.source === "selection" && selectionKind(job) === "layers");

/**
 * Whether this export is written as vectors: an SVG always; a PDF when asked
 * for and it is neither converted to inks (those are separated pixel by
 * pixel) nor a cut out of a picture.
 */
export const exportsVector = (
  job: Pick<ExportJob, "color" | "selection" | "layerIds" | "only">,
  settings: Pick<ExportSettings, "format" | "color" | "separations" | "vector" | "source">
): boolean => settings.format === "svg" || (settings.format === "pdf" && settings.vector && !exportsInks(job, settings) && vectorSource(job, settings));

/** Why an SVG can't be made of this, or null when it can. */
export const vectorProblem = (job: Pick<ExportJob, "selection" | "layerIds" | "only">, settings: Pick<ExportSettings, "format" | "source">): string | null =>
  settings.format === "svg" && !vectorSource(job, settings) ? tr("export.plan.svgTakesTheWholeLabel") : null;

export const FORMATS: { value: ExportFormat; label: string; extension: string; mime: string }[] = [
  { value: "png", label: "PNG", extension: "png", mime: "image/png" },
  { value: "jpeg", label: "JPEG", extension: "jpg", mime: "image/jpeg" },
  { value: "webp", get label() { return tr("export.plan.webp"); }, extension: "webp", mime: "image/webp" },
  { value: "pdf", label: "PDF", extension: "pdf", mime: "application/pdf" },
  { value: "svg", label: "SVG", extension: "svg", mime: "image/svg+xml" },
];

export const formatInfo = (format: ExportFormat) => FORMATS.find((f) => f.value === format) ?? FORMATS[0];

/** Formats with a quality setting. A PDF's pages are stored as JPEG. */
export const isLossy = (format: ExportFormat) => format !== "png" && format !== "svg";
/** Formats that can hold transparency. */
export const hasAlpha = (format: ExportFormat) => format === "png" || format === "webp";
/** Whether this export is drawn on white rather than left transparent. */
export const isOpaque = (s: Pick<ExportSettings, "format" | "transparent">) => !hasAlpha(s.format) || !s.transparent;

/** One CSS pixel per pixel: what "100 %" means. */
export const SCREEN_DPI = 96;
export const PRINT_DPI = 300;
export const MIN_DPI = 10;
export const MAX_DPI = 2400;
export const DPI_PRESETS = [96, 150, 300, 600];

export const scaleToDpi = (percent: number) => (percent / 100) * SCREEN_DPI;
export const dpiToScale = (dpi: number) => (dpi / SCREEN_DPI) * 100;
export const pxPerMmAt = (dpi: number) => dpi / 25.4;

/** Where the Export dialog's settings are kept. A dragged-out layer uses the same resolution, quality and profile. */
export const EXPORT_SETTINGS_KEY = "label-number-generator:export:v1";

export const DEFAULT_EXPORT: ExportSettings = {
  format: "png",
  source: "composite",
  dpi: PRINT_DPI,
  quality: 90,
  transparent: true,
  paperId: PAPERS[0].id,
  annotations: false,
  profile: true,
  color: "rgb",
  separations: false,
  vector: true,
  dieline: true,
  pdfx: DEFAULT_PDFX,
};

/** Settings read back from storage: anything unusable falls back to the default. */
export const sanitizeSettings = (raw: unknown): ExportSettings => {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : fallback;
  return {
    format: FORMATS.some((f) => f.value === r.format) ? (r.format as ExportFormat) : DEFAULT_EXPORT.format,
    source: r.source === "selection" || r.source === "sheet" || r.source === "slices" ? r.source : "composite",
    dpi: num(r.dpi, MIN_DPI, MAX_DPI, DEFAULT_EXPORT.dpi),
    quality: Math.round(num(r.quality, 1, 100, DEFAULT_EXPORT.quality)),
    transparent: typeof r.transparent === "boolean" ? r.transparent : DEFAULT_EXPORT.transparent,
    paperId: PAPERS.some((p) => p.id === r.paperId) ? (r.paperId as string) : DEFAULT_EXPORT.paperId,
    // Deliberately not read back: annotations are left out unless asked for this time.
    annotations: false,
    profile: typeof r.profile === "boolean" ? r.profile : DEFAULT_EXPORT.profile,
    color: r.color === "cmyk" ? "cmyk" : "rgb",
    // Deliberately not read back, as the annotations.
    separations: false,
    vector: typeof r.vector === "boolean" ? r.vector : DEFAULT_EXPORT.vector,
    dieline: typeof r.dieline === "boolean" ? r.dieline : DEFAULT_EXPORT.dieline,
    pdfx: normalizePdfx(r.pdfx),
  };
};

export const paperOf = (settings: Pick<ExportSettings, "paperId">): Paper =>
  PAPERS.find((p) => p.id === settings.paperId) ?? PAPERS[0];

/**
 * Whether this export draws the annotations: asked for, there are some, and
 * the whole label is what is exported (a cut-out selection is artwork only).
 */
export const drawsAnnotations = (job: Pick<ExportJob, "design">, settings: Pick<ExportSettings, "annotations" | "source">): boolean =>
  settings.annotations && settings.source !== "selection" && hasAnnotations(job.design);

/**
 * Whether this export is written as PDF/X-4: a PDF, asked for as one, of
 * the whole label or the sheets of its run (a cut-out piece is no page a
 * press prints).
 */
export const exportsPdfX = (settings: Pick<ExportSettings, "format" | "source" | "pdfx">): boolean =>
  settings.format === "pdf" && settings.pdfx.enabled && (settings.source === "composite" || settings.source === "sheet");

/**
 * Whether this export can carry dielines at all: the whole label (or sheets
 * of it) — a cut-out piece is artwork only — as a PDF or an SVG, which hold
 * a path in a named colour, or as separations, which give it a plate.
 */
export const dielineCapable = (job: Pick<ExportJob, "color">, settings: Pick<ExportSettings, "format" | "source" | "separations">): boolean =>
  (settings.source === "composite" || settings.source === "sheet") && (settings.format === "pdf" || settings.format === "svg" || exportsSeparations(job, settings));

/** Whether this export carries the design's dielines: it can, it was asked to, and there are some. */
export const exportsDielines = (job: Pick<ExportJob, "design" | "color">, settings: Pick<ExportSettings, "format" | "source" | "separations" | "dieline">): boolean =>
  settings.dieline && dielineCapable(job, settings) && hasDielines(job.design);

/* -------------------------------------------------------------------------
 * What "the selection" is
 * ---------------------------------------------------------------------- */

/**
 * The pixel selection wins when there is one — it is the more specific thing
 * to have made. Otherwise the selected layers, on their own.
 */
export const selectionKind = (job: Pick<ExportJob, "selection" | "layerIds" | "only">): "pixels" | "layers" | null =>
  job.only ? (job.layerIds.length > 0 ? "layers" : null) : job.selection && selectionBounds(job.selection) ? "pixels" : job.layerIds.length > 0 ? "layers" : null;

export interface PxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The box of a pixel selection in output pixels: every pixel it touches, within the label. */
export const selectionRectPx = (sel: Selection, pxPerMm: number, width: number, height: number): PxRect | null => {
  const b = selectionBounds(sel);
  if (!b) return null;
  const k = pxPerMm / sel.pxPerMm;
  const x0 = Math.min(width - 1, Math.max(0, Math.floor(b.x0 * k)));
  const y0 = Math.min(height - 1, Math.max(0, Math.floor(b.y0 * k)));
  const x1 = Math.min(width, Math.max(x0 + 1, Math.ceil(b.x1 * k)));
  const y1 = Math.min(height, Math.max(y0 + 1, Math.ceil(b.y1 * k)));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};

/**
 * `rect` cut out of a picture of the whole label, with the selection as its
 * alpha: soft (feathered) edges stay soft.
 */
export const cropToSelection = (img: Rgba, sel: Selection, rect: PxRect, pxPerMm: number): Rgba => {
  const out = new Uint8ClampedArray(rect.width * rect.height * 4);
  const k = sel.pxPerMm / pxPerMm;
  for (let y = 0; y < rect.height; y += 1) {
    const from = ((rect.y + y) * img.width + rect.x) * 4;
    out.set(img.data.subarray(from, from + rect.width * 4), y * rect.width * 4);
    const sy = (rect.y + y + 0.5) * k - 0.5;
    for (let x = 0; x < rect.width; x += 1) {
      const at = (y * rect.width + x) * 4 + 3;
      if (out[at] === 0) continue;
      const cover = sampleGray(sel.data, sel.width, sel.height, (rect.x + x + 0.5) * k - 0.5, sy);
      out[at] = Math.round((out[at] * cover) / 255);
    }
  }
  return { width: rect.width, height: rect.height, data: out };
};

/** The smallest box holding every pixel that is not fully transparent, or null if there is none. */
export const opaqueBounds = (img: Rgba): PxRect | null => {
  const { width, height, data } = img;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4 + 3;
    let first = -1;
    let last = -1;
    for (let x = 0; x < width; x += 1) {
      if (data[row + x * 4] !== 0) {
        if (first < 0) first = x;
        last = x;
      }
    }
    if (first < 0) continue;
    if (first < x0) x0 = first;
    if (last > x1) x1 = last;
    if (y < y0) y0 = y;
    y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
};

/* -------------------------------------------------------------------------
 * Slices
 * ---------------------------------------------------------------------- */

/** A slice as it is exported: where it is cut from the label, in pixels, and what its file is called. */
export interface SlicePiece extends PxRect {
  /** "01", or the slice's own name. */
  label: string;
}

/**
 * The design's slices at `pxPerMm`, in reading order. Each edge is rounded
 * to a whole pixel on its own, so slices that meet on the label meet in the
 * pixels too: a carousel's slides carry on from one to the next with not a
 * pixel lost or repeated.
 */
export const slicePieces = (design: LabelDesign, pxPerMm: number): SlicePiece[] => {
  const whole = { width: Math.max(1, Math.round(design.width * pxPerMm)), height: Math.max(1, Math.round(design.height * pxPerMm)) };
  const ordered = readingOrder(slicesOf(design));
  return ordered.map((s, i) => {
    const x0 = Math.min(whole.width - 1, Math.max(0, Math.round(s.x * pxPerMm)));
    const y0 = Math.min(whole.height - 1, Math.max(0, Math.round(s.y * pxPerMm)));
    const x1 = Math.min(whole.width, Math.max(x0 + 1, Math.round((s.x + s.width) * pxPerMm)));
    const y1 = Math.min(whole.height, Math.max(y0 + 1, Math.round((s.y + s.height) * pxPerMm)));
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0, label: sliceLabel(s, i, ordered.length) };
  });
};

export const hasSlices = (design: Pick<LabelDesign, "slices">) => slicesOf(design).length > 0;

/* -------------------------------------------------------------------------
 * The print sheet
 * ---------------------------------------------------------------------- */

export interface SheetLabel {
  design: LabelDesign;
  number: number;
}

/**
 * The run as the print sheet prints it: `count` labels numbered from
 * `startNumber`, or one per row of the CSV attached to this design.
 */
export const sheetLabels = (design: LabelDesign, print: PrintSettings): SheetLabel[] => {
  const data = activeData(print, design);
  const designs = data ? data.rows.map((_, index) => rowDesign(design, data, index)) : null;
  return numberSeries(designs ? { ...print, count: designs.length } : print).map((number, i) => ({
    design: designs?.[i] ?? design,
    number,
  }));
};

export interface SheetPlan {
  paper: Paper;
  columns: number;
  rows: number;
  perPage: number;
  pages: number;
}

export const sheetPlan = (
  label: { width: number; height: number },
  gap: number,
  paper: Paper,
  count: number
): SheetPlan => {
  const layout = sheetLayout(label, gap, paper);
  return { paper, ...layout, pages: Math.max(1, Math.ceil(count / layout.perPage)) };
};

/**
 * Where the first `count` labels of a page go, in output pixels — the same
 * flow as the print stylesheet: left to right, wrapping, `gap` apart, inside
 * the page margin.
 */
export const sheetPlacements = (
  label: { width: number; height: number },
  gap: number,
  plan: Pick<SheetPlan, "columns" | "perPage">,
  pxPerMm: number,
  count: number
): PxRect[] => {
  const width = Math.max(1, Math.round(label.width * pxPerMm));
  const height = Math.max(1, Math.round(label.height * pxPerMm));
  return Array.from({ length: Math.min(count, plan.perPage) }, (_, i) => ({
    x: Math.round((PAGE_MARGIN + (i % plan.columns) * (label.width + gap)) * pxPerMm),
    y: Math.round((PAGE_MARGIN + Math.floor(i / plan.columns) * (label.height + gap)) * pxPerMm),
    width,
    height,
  }));
};

/* -------------------------------------------------------------------------
 * How big it comes out
 * ---------------------------------------------------------------------- */

export interface ExportSize {
  /** Pixels of each image written. */
  width: number;
  height: number;
  /** The same, on paper. */
  widthMm: number;
  heightMm: number;
  /** Images written: the sheet's pages, otherwise one. */
  pages: number;
  /** The largest picture drawn on the way (a selection is cut from the whole label). */
  renderWidth: number;
  renderHeight: number;
  /** True when the size is an upper bound: selected layers are trimmed to what they draw. */
  upTo: boolean;
  /** Slices: each piece, in the order written. `width` and `height` above are then the largest piece's. */
  pieces?: SlicePiece[];
}

const px = (mm: number, pxPerMm: number) => Math.max(1, Math.round(mm * pxPerMm));

/** The size of what these settings export, or null when there is nothing to export (no selection). */
export const exportSize = (job: ExportJob, settings: ExportSettings): ExportSize | null => {
  const k = pxPerMmAt(settings.dpi);
  const { design } = job;
  const whole = { width: px(design.width, k), height: px(design.height, k) };
  if (settings.source === "sheet") {
    const paper = paperOf(settings);
    const plan = sheetPlan(design, job.print.gap, paper, sheetLabels(design, job.print).length);
    const page = { width: px(paper.width, k), height: px(paper.height, k) };
    return {
      ...page,
      widthMm: paper.width,
      heightMm: paper.height,
      pages: plan.pages,
      renderWidth: page.width,
      renderHeight: page.height,
      upTo: false,
    };
  }
  const full = {
    ...whole,
    widthMm: design.width,
    heightMm: design.height,
    pages: 1,
    renderWidth: whole.width,
    renderHeight: whole.height,
    upTo: false,
  };
  if (settings.source === "composite") return full;
  if (settings.source === "slices") {
    const pieces = slicePieces(design, k);
    if (!pieces.length) return null;
    const width = Math.max(...pieces.map((p) => p.width));
    const height = Math.max(...pieces.map((p) => p.height));
    return { ...full, width, height, widthMm: width / k, heightMm: height / k, pages: pieces.length, pieces };
  }
  const kind = selectionKind(job);
  if (kind === "layers") return { ...full, upTo: true };
  const rect = kind === "pixels" && job.selection ? selectionRectPx(job.selection, k, whole.width, whole.height) : null;
  if (!rect) return null;
  return { ...full, width: rect.width, height: rect.height, widthMm: rect.width / k, heightMm: rect.height / k };
};

/** The most a browser canvas reliably holds. */
export const MAX_SIDE_PX = 16384;
export const MAX_AREA_PX = 64_000_000;

/** The highest resolution at which a picture of this physical size still fits a canvas. */
export const maxDpiFor = (widthMm: number, heightMm: number): number => {
  const bySide = (MAX_SIDE_PX * 25.4) / Math.max(widthMm, heightMm, 1e-6);
  const byArea = Math.sqrt(MAX_AREA_PX / Math.max(widthMm * heightMm, 1e-6)) * 25.4;
  return Math.floor(Math.min(bySide, byArea));
};

/** Why this size cannot be drawn, or null when it can. */
export const sizeProblem = (job: ExportJob, settings: ExportSettings, size: ExportSize): string | null => {
  const fits =
    size.renderWidth <= MAX_SIDE_PX && size.renderHeight <= MAX_SIDE_PX && size.renderWidth * size.renderHeight <= MAX_AREA_PX;
  if (fits) return null;
  const drawn = settings.source === "sheet" ? paperOf(settings) : job.design;
  const what = settings.source === "sheet" ? tr("export.plan.aPageThisSize") : tr("export.plan.thisLabel");
  return tr("export.plan.whatIsTooManyPixelsFor", { what, dpi: formatNumber(settings.dpi), width: maxDpiFor(drawn.width, drawn.height) });
};

/* -------------------------------------------------------------------------
 * How big the file is
 * ---------------------------------------------------------------------- */

export interface Sample {
  pixels: number;
  bytes: number;
}

/**
 * The size of the full picture, from the same picture encoded small. With
 * two samples the growth is fitted (bytes ∝ pixelsᵖ): flat artwork grows
 * with its edges, p ≈ ½; photographs with their area, p ≈ 1. With one, p is
 * taken as 1.
 */
export const extrapolateBytes = (big: Sample, small: Sample | null, pixels: number): number => {
  if (big.pixels <= 0 || big.bytes <= 0) return 0;
  if (pixels <= big.pixels) return big.bytes * (pixels / big.pixels);
  let p = 1;
  if (small && small.bytes > 0 && small.pixels > 0 && small.pixels < big.pixels) {
    const fitted = Math.log(big.bytes / small.bytes) / Math.log(big.pixels / small.pixels);
    if (Number.isFinite(fitted)) p = Math.min(1, Math.max(0.5, fitted));
  }
  return big.bytes * (pixels / big.pixels) ** p;
};

/**
 * A guess from the pixel count alone, for where nothing can be drawn to
 * measure: typical bytes per pixel for label artwork.
 */
export const guessBytes = (format: ExportFormat, quality: number, pixels: number): number => {
  const q = Math.min(100, Math.max(1, quality)) / 100;
  const jpeg = 0.03 + 0.4 * q ** 3;
  const perPixel = format === "png" ? 0.4 : format === "webp" ? jpeg * 0.7 : jpeg;
  return Math.round(pixels * perPixel + 600);
};

const formatNumber = (n: number) => String(Math.round(n * 100) / 100);

export const formatBytes = (bytes: number): string => {
  if (bytes < 1000) return `${Math.max(0, Math.round(bytes))} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value >= 99.5 ? Math.round(value) : value >= 9.95 ? fixed(value, 1) : fixed(value, 2)} ${units[unit]}`;
};

/* -------------------------------------------------------------------------
 * File names
 * ---------------------------------------------------------------------- */

export const safeName = (name: string) => name.replace(/[^\w\- ]+/g, "").trim() || "label";

export interface ExportNames {
  /** The file downloaded. */
  file: string;
  /** With several page images: the name of each inside the zip. */
  pages: string[];
}

/**
 * One file per export. A PDF holds every page; page images of a sheet that
 * runs to several pages go into one zip.
 */
export const exportNames = (
  designName: string,
  settings: Pick<ExportSettings, "format" | "source">,
  pages: number,
  /** Slices: what each one is called ("01", or its own name), in order. */
  pieceLabels?: string[],
  /** `designName` is the exported layer's own name (a quick export): the file is simply called that. */
  own = false
): ExportNames => {
  const ext = formatInfo(settings.format).extension;
  if (settings.source === "slices" && pieceLabels?.length) {
    const base = safeName(designName);
    if (settings.format === "pdf") return { file: `${base}-slices.pdf`, pages: [] };
    // Two slices of the same name: the second is "name (2)".
    const seen = new Map<string, number>();
    const files = pieceLabels.map((label) => {
      const stem = `${base}-${label.replace(/[\\/:*?"<>|]+/g, " ").trim() || "slice"}`;
      const key = stem.toLowerCase();
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return `${stem}${n > 1 ? ` (${n})` : ""}.${ext}`;
    });
    return files.length === 1 ? { file: files[0], pages: [] } : { file: `${base}-slices-${ext}.zip`, pages: files };
  }
  const suffix = own ? "" : settings.source === "selection" ? "-selection" : settings.source === "sheet" ? "-sheet" : "";
  const base = `${safeName(designName)}${suffix}`;
  if (pages <= 1 || settings.format === "pdf") return { file: `${base}.${ext}`, pages: [] };
  const digits = Math.max(2, String(pages).length);
  return {
    file: `${base}-${ext}.zip`,
    pages: Array.from({ length: pages }, (_, i) => `${base}-${String(i + 1).padStart(digits, "0")}.${ext}`),
  };
};

/* -------------------------------------------------------------------------
 * Several artboards at once
 * ---------------------------------------------------------------------- */

/** One artboard of the document, as the export is asked to take it. */
export interface ArtboardChoice {
  id: string;
  include: boolean;
  /** How many of it: files (or PDF pages) of the flattened artboard, labels on its print sheet. */
  copies: number;
}

/** One piece of an export of several artboards: a job of its own, and what its file is called (without the extension). */
export interface ArtboardPart {
  artboard: LabelDesign;
  job: ExportJob;
  stem: string;
}

/** Whether these settings can take several artboards at once: the flattened artboard, or its print sheet. */
export const takesArtboards = (job: Pick<ExportJob, "artboards" | "only">, settings: Pick<ExportSettings, "source">): boolean =>
  !job.only && (job.artboards?.length ?? 0) > 1 && (settings.source === "composite" || settings.source === "sheet");

/** The choices an export of the document starts from: what each artboard was last set to. */
export const artboardChoices = (job: Pick<ExportJob, "artboards">): ArtboardChoice[] =>
  (job.artboards ?? []).map((a) => ({ id: a.id, include: artboardIncluded(a), copies: artboardCopies(a) }));

/**
 * The export of the chosen artboards, piece by piece, in the document's
 * order.
 *
 * - **Flattened**: one piece per copy. Copies count up from the run's start
 *   number, so an artboard with a serial number gives 001, 002, 003; one
 *   without gives that many of the same picture.
 * - **Print sheet**: one piece per artboard — its own sheets, with `copies`
 *   labels on them (an artboard filled from a CSV prints a label per row,
 *   as ever).
 */
export const artboardParts = (job: ExportJob, choices: readonly ArtboardChoice[], settings: Pick<ExportSettings, "source">): ArtboardPart[] => {
  const parts: ArtboardPart[] = [];
  const chosen = new Map(choices.map((c) => [c.id, c]));
  const used = new Map<string, number>();
  const unique = (stem: string) => {
    const n = (used.get(stem.toLowerCase()) ?? 0) + 1;
    used.set(stem.toLowerCase(), n);
    return n > 1 ? `${stem} (${n})` : stem;
  };
  for (const artboard of job.artboards ?? []) {
    const choice = chosen.get(artboard.id);
    if (!choice?.include) continue;
    const copies = Math.min(Math.max(Math.round(choice.copies) || 1, 1), MAX_COPIES);
    const base = unique(`${safeName(artboard.name)}-${safeName(artboardName(artboard))}`);
    // The selection and the selected layers are the open artboard's: no part of the others.
    const whole = { ...job, design: artboard, selection: null, layerIds: [] };
    if (settings.source === "sheet") {
      const print = activeData(job.print, artboard) ? job.print : { ...job.print, count: copies };
      parts.push({ artboard, job: { ...whole, print }, stem: `${base}-sheet` });
      continue;
    }
    const digits = Math.max(2, String(copies).length);
    for (let copy = 0; copy < copies; copy += 1) {
      parts.push({
        artboard,
        job: { ...whole, number: job.print.startNumber + copy },
        stem: copies > 1 ? `${base}-${String(copy + 1).padStart(digits, "0")}` : base,
      });
    }
  }
  return parts;
};

/**
 * The file an export of several artboards writes: a PDF holds every page; a
 * single picture is itself; several go into one zip. `images` is how many
 * pictures each part came to (a sheet may run to several pages).
 */
export const artboardExportNames = (documentName: string, parts: readonly Pick<ArtboardPart, "stem">[], images: readonly number[], format: ExportFormat): ExportNames => {
  const ext = formatInfo(format).extension;
  const base = safeName(documentName);
  if (format === "pdf") return { file: `${base}-artboards.pdf`, pages: [] };
  const files = parts.flatMap((part, i) => {
    const n = images[i] ?? 1;
    if (n <= 1) return [`${part.stem}.${ext}`];
    const digits = Math.max(2, String(n).length);
    return Array.from({ length: n }, (_, k) => `${part.stem}-${String(k + 1).padStart(digits, "0")}.${ext}`);
  });
  return files.length === 1 ? { file: files[0], pages: [] } : { file: `${base}-artboards-${ext}.zip`, pages: files };
};

/**
 * The files of a separated export: each picture once per plate, its plate's
 * name added to its own ("Jar-Cyan.png", "Jar-02-PANTONE 186 C.png"), in a
 * zip. A PDF stays one file, its pages the plates, named so it isn't taken for the full-colour one.
 */
export const separatedNames = (names: ExportNames, plates: readonly string[], format: ExportFormat): ExportNames => {
  if (format === "pdf") return { file: names.file.replace(/\.pdf$/, "-separations.pdf"), pages: [] };
  const files = names.pages.length ? names.pages : [names.file];
  const plain = (plate: string) => plate.replace(/[\\/:*?"<>|]+/g, " ").trim() || "plate";
  const pages = files.flatMap((file) => {
    const dot = file.lastIndexOf(".");
    return plates.map((plate) => `${file.slice(0, dot)}-${plain(plate)}${file.slice(dot)}`);
  });
  const stem = (names.pages.length ? names.file : files[0]).replace(/\.[^.]+$/, "");
  return { file: `${stem}-separations.zip`, pages };
};
