/**
 * File ▸ Export image or PDF…: drawing what `plan.ts` describes and writing
 * the file.
 *
 * Every picture is drawn by the design rasteriser at the pixel size asked
 * for — the label's own markup laid out again at that size, not the screen's
 * pixels stretched — so 300 DPI is 300 DPI of real detail. A print sheet is
 * its pages at paper size with each label drawn where the print stylesheet
 * puts it.
 *
 * The size estimate runs the same code small: the same picture, encoded the
 * same way, at up to `SAMPLE_PX` on its long side (see `extrapolateBytes`).
 * An export that small is simply measured.
 */
import type { LabelDesign } from "../../types";
import { NO_BORDER } from "../defaults";
import { waitForDesignFonts } from "../fontLoader";
import { context2d, cropRgba, makeCanvas, rgbaToCanvas } from "../selection/pixels";
import type { Rgba } from "../selection/wand";
import { ensureSmartRenders, rasterizeDesign } from "../smartRender";
import { annotationsOf } from "../annotations/model";
import { drawAnnotations } from "../annotations/draw";
import { findSource, isSmartObject, usesNumber } from "../smartObjects";
import { barcodeUsesNumber } from "../barcode";
import { INTENT_LABELS } from "../color/condition";
import type { ProofTable } from "../color/proof";
import { proofPixels, proofTable, separatePixels } from "../color/proof";
import { WORKING_SPACE_NAME, srgbProfile } from "../color/srgbProfile";
import type { PdfColor, PdfInk, PdfPage } from "./files";
import { pdfParts, withJpegDpi, withPngDpi, withProfile, zipParts } from "./files";
import type { ArtboardPart, ExportJob, ExportSettings, ExportSize, Sample } from "./plan";
import type { DuotonePlan, Plate, PlatePixels } from "../spots/plates";
import {
  PROCESS_INKS,
  channelOf,
  dielineDesign,
  dielinePlates,
  duotonePlan,
  inkFromPixels,
  interleave,
  plateToRgba,
  platesFor,
  processChannels,
  processDesign,
  processInksOf,
  separateDuotone,
  simulatePlates,
  spotDesign,
} from "../spots/plates";
import { activeDuotone, isDuotone } from "../duotone/model";
import type { Box, DielineStroke } from "../dieline/model";
import { bleedBox, clipBox, dielineKey, dielineSeparations, dielineStrokes, trimBox } from "../dieline/model";
import { translatePath } from "../paths/bezier";
import { inkKey, usedInksOf } from "../spots/inks";
import type { Scene, SceneOptions, SceneReport } from "../vector/scene";
import { SVG_CAPS, buildScene, cropScene, drawnBounds, pageScene } from "../vector/scene";
import { isEffectivelyVisible } from "../layers";
import { SVG_MIME, sceneToSvg } from "../vector/svg";
import type { PdfImageData } from "../vector/pdf";
import type { PdfPress, PressPicture } from "../vector/pdf";
import { PDF_CAPS, pdfBytes, scenesToPdf, scenesToPdfDoc } from "../vector/pdf";
import type { SceneCaps } from "../vector/scene";
import { writeProfile, modelProfileName } from "../color/writeProfile";
import { pressConverter, zlib } from "../pdfx/color";
import { checkPdfX } from "../pdfx/conformance";
import type { FontBook, LocalAccess } from "../pdfx/fonts";
import { buildFontBook } from "../pdfx/fonts";
import { duotoneBar, pressPage } from "../pdfx/page";
import type { Finding, PictureResolution } from "../pdfx/preflight";
import { hasErrors, preflight } from "../pdfx/preflight";
import type { PressGeometry } from "../pdfx/settings";
import { bleedAmount, pressGeometry } from "../pdfx/settings";
import { covers, simpleScript } from "../pdfx/sfnt";
import { fullFrame } from "../imageEdit";
import { loadImage } from "../selection/pixels";
import {
  cropToSelection,
  exportNames,
  exportSize,
  exportsInks,
  exportsDielines,
  exportsPdfX,
  exportsSeparations,
  exportsVector,
  vectorProblem,
  separatedNames,
  extrapolateBytes,
  formatInfo,
  guessBytes,
  drawsAnnotations,
  isOpaque,
  opaqueBounds,
  paperOf,
  pxPerMmAt,
  exportTitle,
  selectionKind,
  selectionRectPx,
  sheetLabels,
  sheetPlacements,
  sheetPlan,
  sizeProblem,
  slicePieces,
  artboardExportNames,
} from "./plan";
import { tr } from "../../i18n";

/** Something the user can act on: shown as it is. */
export class ExportError extends Error {}

export const isAbort = (error: unknown): boolean => error instanceof DOMException && error.name === "AbortError";

const check = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
};

const inBrowser = () => typeof document !== "undefined" && !/jsdom/i.test(navigator.userAgent);

/** Whether pictures can be drawn here at all (not in tests, which have no canvas). */
export const canDraw = (): boolean => inBrowser() && !!context2d(makeCanvas(1, 1));

let webp: boolean | undefined;
/** Whether this browser's canvas writes WebP (Safari before 17 does not). */
export const supportsWebp = (): boolean => {
  if (webp === undefined) {
    try {
      webp = inBrowser() && makeCanvas(1, 1).toDataURL("image/webp").startsWith("data:image/webp");
    } catch {
      webp = false;
    }
  }
  return webp;
};

/* -------------------------------------------------------------------------
 * Drawing
 * ---------------------------------------------------------------------- */

/** A design drawn otherwise: for one plate of a separation (see `spots/plates.ts`). */
type Variant = (design: LabelDesign) => LabelDesign;

const pixels = async (design: LabelDesign, number: number, width: number, height: number, variant?: Variant): Promise<Rgba> => {
  // Filtered smart objects are pictures of their own: they have to exist first.
  await ensureSmartRenders(design, number);
  const px = await rasterizeDesign(variant ? variant(design) : design, { width, height, number });
  if (!px) throw new ExportError(tr("export.render.thisBrowserCouldNotDrawThe"));
  return px;
};

const toCanvas = (img: Rgba): HTMLCanvasElement => {
  const canvas = rgbaToCanvas(img);
  if (!canvas) throw new ExportError(tr("export.render.thisBrowserCouldNotDrawThe"));
  return canvas;
};

const blank = (width: number, height: number, white: boolean) => {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ExportError(tr("export.render.theBrowserCouldNotMakeA"));
  if (white) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  return { canvas, ctx };
};

const onWhite = (picture: HTMLCanvasElement): HTMLCanvasElement => {
  const { canvas, ctx } = blank(picture.width, picture.height, true);
  ctx.drawImage(picture, 0, 0);
  return canvas;
};

/** Whether each label of a run of this design differs by its number. */
const showsNumber = (design: LabelDesign): boolean =>
  design.elements.some((e) => {
    if (e.type === "number") return true;
    if (e.type === "barcode" && barcodeUsesNumber(e, design.elements)) return true;
    const source = isSmartObject(e) ? findSource(design.smartObjects, e.sourceId) : null;
    return !!source && usesNumber(source, design.smartObjects);
  });

/**
 * Label pictures already drawn, newest last. A run of identical labels is
 * drawn once; the estimate keeps its small ones between settings changes.
 * Holds the newest picture and as many older ones as fit in `maxPixels`.
 */
interface Store {
  maxPixels: number;
  pictures: Map<string, HTMLCanvasElement>;
}

const ids = new WeakMap<object, number>();
let lastId = 0;
const idOf = (o: object) => {
  let id = ids.get(o);
  if (!id) ids.set(o, (id = lastId += 1));
  return id;
};

const labelPicture = async (design: LabelDesign, number: number, width: number, height: number, store: Store, variant?: Variant) => {
  const key = `${idOf(design)}|${variant ? idOf(variant) : 0}|${showsNumber(design) ? number : ""}|${width}x${height}`;
  const hit = store.pictures.get(key);
  if (hit) return hit;
  const picture = toCanvas(await pixels(design, number, width, height, variant));
  store.pictures.set(key, picture);
  let held = 0;
  for (const p of store.pictures.values()) held += p.width * p.height;
  for (const [oldKey, old] of store.pictures) {
    if (held <= store.maxPixels || old === picture) break;
    store.pictures.delete(oldKey);
    held -= old.width * old.height;
  }
  return picture;
};

/** The selected layers and nothing else: no background, no border. */
const layersOnly = (design: LabelDesign, layerIds: string[]): LabelDesign => {
  const keep = new Set(layerIds);
  return {
    ...design,
    background: "transparent",
    border: { ...NO_BORDER },
    elements: design.elements.filter((e) => keep.has(e.id)),
  };
};

interface DrawOptions {
  store: Store;
  signal?: AbortSignal;
  /** Called after each label of a sheet is drawn. */
  onLabel?: () => void;
  /** Draw every label for one plate of a separation. */
  variant?: Variant;
}

interface Drawn {
  canvas: HTMLCanvasElement;
  /** Labels on it (a sheet page), else 1. */
  labels: number;
}

/** One image of the export — page `page` of a sheet, otherwise the only one — at `pxPerMm`. */
const draw = async (job: ExportJob, settings: ExportSettings, pxPerMm: number, page: number, opts: DrawOptions): Promise<Drawn> => {
  const { design } = job;
  const opaque = isOpaque(settings);
  const width = Math.max(1, Math.round(design.width * pxPerMm));
  const height = Math.max(1, Math.round(design.height * pxPerMm));
  // Only when asked: the working overlay is not part of the label (nor of a spot ink's plate).
  const marks = drawsAnnotations(job, settings) && (!opts.variant || opts.variant === processDesign);
  const { variant } = opts;
  check(opts.signal);

  if (settings.source === "sheet") {
    const paper = paperOf(settings);
    const run = sheetLabels(design, job.print);
    const plan = sheetPlan(design, job.print.gap, paper, run.length);
    const onPage = run.slice(page * plan.perPage, (page + 1) * plan.perPage);
    const places = sheetPlacements(design, job.print.gap, plan, pxPerMm, onPage.length);
    const { canvas, ctx } = blank(paper.width * pxPerMm, paper.height * pxPerMm, opaque);
    for (let i = 0; i < onPage.length; i += 1) {
      check(opts.signal);
      const at = places[i];
      ctx.drawImage(await labelPicture(onPage[i].design, onPage[i].number, at.width, at.height, opts.store, variant), at.x, at.y);
      if (marks) {
        ctx.save();
        ctx.translate(at.x, at.y);
        drawAnnotations(ctx, annotationsOf(design), design.unit, at.width / design.width);
        ctx.restore();
      }
      opts.onLabel?.();
    }
    return { canvas, labels: onPage.length };
  }

  let picture: HTMLCanvasElement;
  if (settings.source === "slices") {
    // The whole label is drawn once (and kept in the store), and each slice cut from it.
    const piece = slicePieces(design, pxPerMm)[page];
    if (!piece) throw new ExportError(tr("export.render.thisDesignHasNoSlicesDraw"));
    const whole = await labelPicture(design, job.number, width, height, opts.store, variant);
    const { canvas, ctx } = blank(piece.width, piece.height, false);
    ctx.drawImage(whole, -piece.x, -piece.y);
    if (marks) {
      ctx.save();
      ctx.translate(-piece.x, -piece.y);
      drawAnnotations(ctx, annotationsOf(design), design.unit, width / design.width);
      ctx.restore();
    }
    picture = canvas;
  } else if (settings.source === "composite") {
    picture = await labelPicture(design, job.number, width, height, opts.store, variant);
    if (marks) {
      // On a copy: the label's picture is kept for the next export, without them.
      const { canvas, ctx } = blank(width, height, false);
      ctx.drawImage(picture, 0, 0);
      drawAnnotations(ctx, annotationsOf(design), design.unit, width / design.width);
      picture = canvas;
    }
  } else {
    const kind = selectionKind(job);
    if (kind === "pixels" && job.selection) {
      const rect = selectionRectPx(job.selection, pxPerMm, width, height);
      if (!rect) throw new ExportError(tr("export.render.nothingIsSelected"));
      const whole = await pixels(design, job.number, width, height, variant);
      check(opts.signal);
      picture = toCanvas(cropToSelection(whole, job.selection, rect, pxPerMm));
    } else if (kind === "layers") {
      const only = layersOnly(design, job.layerIds);
      const alone = await pixels(only, job.number, width, height, variant);
      // Every plate is cut to where the layers themselves draw, so the plates line up.
      const box = opaqueBounds(variant ? await pixels(only, job.number, width, height) : alone);
      if (!box) throw new ExportError(tr("export.render.theSelectedLayersDrawNothingOn"));
      picture = toCanvas(cropRgba(alone, box.x, box.y, box.x + box.width, box.y + box.height));
    } else {
      throw new ExportError(tr("export.render.nothingIsSelected"));
    }
  }
  check(opts.signal);
  return { canvas: opaque ? onWhite(picture) : picture, labels: 1 };
};

/* -------------------------------------------------------------------------
 * Encoding
 * ---------------------------------------------------------------------- */

/** How the pixels are stored: a PDF's pages are JPEG. */
const pixelMime = (settings: ExportSettings) => (settings.format === "pdf" ? "image/jpeg" : formatInfo(settings.format).mime);

/** Rows converted and compressed at a time: a 64-megapixel page never sits in memory as CMYK. */
const SEPARATION_BAND = 2_000_000;

/**
 * A picture as process colour: every pixel through the print condition's
 * table, the C M Y K bytes compressed (zlib, lossless) as a PDF stores them.
 */
const encodeCmyk = async (canvas: HTMLCanvasElement, table: ProofTable, signal?: AbortSignal): Promise<Blob> => {
  const ctx = context2d(canvas);
  if (!ctx || typeof CompressionStream === "undefined") throw new ExportError(tr("export.render.thisBrowserCannotWriteACmyk"));
  const stream = new CompressionStream("deflate");
  const compressed = new Response(stream.readable).blob();
  const writer = stream.writable.getWriter();
  const rows = Math.max(1, Math.floor(SEPARATION_BAND / canvas.width));
  try {
    for (let y = 0; y < canvas.height; y += rows) {
      check(signal);
      const band = ctx.getImageData(0, y, canvas.width, Math.min(rows, canvas.height - y));
      await writer.write(separatePixels(band.data, table) as BufferSource);
    }
    await writer.close();
  } catch (error) {
    void writer.abort().catch(() => undefined);
    void compressed.catch(() => undefined);
    if (isAbort(error) || error instanceof ExportError) throw error;
    throw new ExportError(tr("export.render.theBrowserCouldNotConvertA"));
  }
  return compressed;
};

/**
 * The plates of one picture — its process version and a picture for each
 * spot ink — as bytes, a band of rows at a time: `take` is given each band's
 * C M Y K (4 to a pixel) and spot inks (1 each). With `duo` the picture is
 * a duotone's: its greys go through the duotone's curves onto its inks'
 * plates, rather than through the print condition onto all four.
 */
const plateBands = async (
  process: HTMLCanvasElement,
  spots: readonly HTMLCanvasElement[],
  table: ProofTable,
  duo: DuotonePlan | null,
  take: (cmyk: Uint8Array, spots: Uint8Array[]) => Promise<void>,
  signal?: AbortSignal
) => {
  const contexts = [process, ...spots].map((c) => context2d(c));
  if (contexts.some((c) => !c)) throw new ExportError(tr("export.render.thisBrowserCannotWriteACmyk"));
  const rows = Math.max(1, Math.floor(SEPARATION_BAND / process.width));
  for (let y = 0; y < process.height; y += rows) {
    check(signal);
    const h = Math.min(rows, process.height - y);
    const picture = contexts[0]!.getImageData(0, y, process.width, h).data;
    const cmyk = duo ? new Uint8Array(process.width * h * 4) : separatePixels(picture, table);
    const inks = contexts.slice(1).map((ctx) => inkFromPixels(ctx!.getImageData(0, y, process.width, h).data));
    if (duo) separateDuotone(picture, duo, cmyk, inks);
    await take(cmyk, inks);
  }
};

/** zlib streams written a band at a time, as a PDF stores pictures. */
const deflaters = (count: number) => {
  if (typeof CompressionStream === "undefined") throw new ExportError(tr("export.render.thisBrowserCannotWriteACmyk"));
  const streams = Array.from({ length: count }, () => new CompressionStream("deflate"));
  const blobs = streams.map((s) => new Response(s.readable).blob());
  const writers = streams.map((s) => s.writable.getWriter());
  return {
    write: (i: number, bytes: Uint8Array) => writers[i].write(bytes as BufferSource),
    close: async () => {
      await Promise.all(writers.map((w) => w.close()));
      return Promise.all(blobs);
    },
    abort: () => {
      for (const w of writers) void w.abort().catch(() => undefined);
      for (const b of blobs) void b.catch(() => undefined);
    },
  };
};

/**
 * A picture with spot inks, as a PDF's DeviceN image: rows of the process
 * inks of `channels` (of C M Y K, 0–3) and a byte for each spot ink,
 * compressed. With `separate`, one stream per plate instead (the process
 * inks first), for a separated PDF.
 */
const encodePlates = async (
  process: HTMLCanvasElement,
  spots: readonly HTMLCanvasElement[],
  table: ProofTable,
  separate: boolean,
  channels: readonly number[],
  duo: DuotonePlan | null,
  signal?: AbortSignal
): Promise<Blob[]> => {
  const out = deflaters(separate ? channels.length + spots.length : 1);
  try {
    await plateBands(
      process,
      spots,
      table,
      duo,
      async (cmyk, inks) => {
        if (!separate) return out.write(0, interleave(cmyk, inks, channels));
        for (let c = 0; c < channels.length; c += 1) await out.write(c, channelOf(cmyk, channels[c]));
        for (let s = 0; s < inks.length; s += 1) await out.write(channels.length + s, inks[s]);
      },
      signal
    );
    return await out.close();
  } catch (error) {
    out.abort();
    if (isAbort(error) || error instanceof ExportError) throw error;
    throw new ExportError(tr("export.render.theBrowserCouldNotConvertA"));
  }
};

/** Every plate of a picture, whole: for the preview, and for separations written as pictures. */
const platePixels = async (process: HTMLCanvasElement, spots: readonly HTMLCanvasElement[], table: ProofTable, duo: DuotonePlan | null, signal?: AbortSignal): Promise<PlatePixels> => {
  const cmyk: Uint8Array[] = [];
  const inks: Uint8Array[][] = spots.map(() => []);
  await plateBands(
    process,
    spots,
    table,
    duo,
    async (c, s) => {
      cmyk.push(c);
      s.forEach((band, i) => inks[i].push(band));
    },
    signal
  );
  const join = (bands: Uint8Array[]) => {
    const all = new Uint8Array(bands.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of bands) {
      all.set(b, at);
      at += b.length;
    }
    return all;
  };
  return { cmyk: join(cmyk), spots: inks.map(join) };
};

/** Pixels on a canvas of a size. */
const canvasOf = (data: Uint8ClampedArray, width: number, height: number): HTMLCanvasElement => {
  const canvas = makeCanvas(width, height);
  const ctx = context2d(canvas);
  if (!ctx) throw new ExportError(tr("export.render.theBrowserCouldNotMakeA"));
  const image = ctx.createImageData(width, height);
  image.data.set(data);
  ctx.putImageData(image, 0, 0);
  return canvas;
};

/** The table a CMYK export separates with: the proof's rendering, without its paper simulation (that is for the screen). */
const separation = async (job: ExportJob, settings: ExportSettings): Promise<ProofTable | null> => {
  if (!exportsInks(job, settings) || !job.color) return null;
  const table = await proofTable(job.color.condition, { ...job.color.settings, paper: false });
  if (!table) throw new ExportError(tr("export.render.thePrintConditionsColourTableCould"));
  return table;
};

const encode = async (canvas: HTMLCanvasElement, settings: ExportSettings, cmyk: ProofTable | null = null, signal?: AbortSignal): Promise<Blob> => {
  if (cmyk) return encodeCmyk(canvas, cmyk, signal);
  const mime = pixelMime(settings);
  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob(resolve, mime, mime === "image/png" ? undefined : settings.quality / 100);
    } catch {
      resolve(null);
    }
  });
  if (!blob) throw new ExportError(tr("export.render.theBrowserCouldNotWriteA"));
  // A browser that cannot write a format quietly writes PNG instead.
  if (blob.type !== mime) throw new ExportError(tr("export.render.thisBrowserCannotWriteLabelFiles", { label: formatInfo(settings.format).label }));
  return blob;
};

/** What a CMYK export looks like, for the dialog's preview: the picture proofed, as a PNG. */
const proofedPreview = async (canvas: HTMLCanvasElement, table: ProofTable): Promise<Blob | null> => {
  const ctx = context2d(canvas);
  if (!ctx) return null;
  const copy = makeCanvas(canvas.width, canvas.height);
  const out = context2d(copy);
  if (!out) return null;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  proofPixels(data.data, table, { proof: true, gamut: false, warning: [0, 0, 0] });
  out.putImageData(data, 0, 0);
  return new Promise<Blob | null>((resolve) => copy.toBlob(resolve, "image/png"));
};

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/**
 * The picture file as saved: with its resolution written inside where the
 * format has a place for it, and the working space's profile, so the file
 * says what its colours are instead of leaving every program to guess.
 */
const finished = async (blob: Blob, settings: ExportSettings): Promise<Uint8Array> => {
  let bytes = await bytesOf(blob);
  if (settings.format === "png") bytes = withPngDpi(bytes, settings.dpi);
  if (settings.format === "jpeg") bytes = withJpegDpi(bytes, settings.dpi);
  return settings.profile ? withProfile(bytes, formatInfo(settings.format).mime, srgbProfile(), WORKING_SPACE_NAME) : bytes;
};

/** What a PDF says about its colours: the working space's profile, or the press's and the printing it is made for. */
const pdfColor = (settings: ExportSettings, cmyk: ProofTable | null): PdfColor => {
  if (!cmyk) return settings.profile ? { profile: srgbProfile() } : {};
  const { condition, settings: rendering } = cmyk;
  return {
    profile: settings.profile ? condition.profile : undefined,
    condition: {
      identifier: condition.registered ?? condition.name,
      info:
        tr("export.render.nameIntentlabelsWithBlackPointCompensation", { name: condition.name, intentLabels: INTENT_LABELS[rendering.intent], blackPoint: rendering.blackPoint, isBuiltin: condition.kind === "builtin" }),
      registered: !!condition.registered,
    },
  };
};

/* -------------------------------------------------------------------------
 * Estimate
 * ---------------------------------------------------------------------- */

/** The long side of the picture an estimate is measured from, in pixels. */
export const SAMPLE_PX = 1024;

export interface Estimate {
  /** The whole export, in bytes. */
  bytes: number;
  /** Measured from the picture itself; false when it is a guess from the pixel count. */
  measured: boolean;
  /** Each image's pixels (selected layers are only known once drawn). */
  width: number;
  height: number;
  /** The first image, small, as it will be encoded — an object URL the caller revokes. */
  preview: string | null;
  /** A vector export: which layers stay vectors and which are embedded as pictures. */
  vector?: SceneReport;
  /** A PDF/X-4 export: what the preflight found, and the page it makes. */
  press?: PressEstimate;
}

export interface PressEstimate {
  findings: Finding[];
  /** The page, marks and all, mm; null when there is nothing to make it for. */
  page: { width: number; height: number } | null;
  /** The bleed on each side of the trim, mm. */
  bleed: number;
  /** The bleed is the dieline's own. */
  fromDieline: boolean;
  /** Whether this computer's fonts can be read (see `lib/pdfx/fonts.ts`). */
  local: LocalAccess;
}

/** A PDF's own bytes around its pictures. */
const pdfOverhead = (pages: number) => 400 + pages * 420;

const sampleStore: Store = { maxPixels: 8_000_000, pictures: new Map() };

/** Let go of the estimate's pictures (when the dialog closes). */
export const clearSamples = () => sampleStore.pictures.clear();

/**
 * Roughly how big the export will be, and a small preview of it. Null when
 * there is nothing to export. Throws `ExportError` for what the export
 * itself would refuse.
 */
export const estimateExport = async (job: ExportJob, settings: ExportSettings, signal?: AbortSignal): Promise<Estimate | null> => {
  const size = exportSize(job, settings);
  if (!size) return null;
  if (exportsPdfX(settings)) return estimatePress(job, settings, size, signal);
  if (exportsVector(job, settings)) return estimateVector(job, settings, size, signal);
  const count = settings.source === "sheet" ? sheetLabels(job.design, job.print).length : 1;
  const process = exportsInks(job, settings);
  // What the colour profile adds: once to a PDF, to every picture otherwise.
  const colorBytes = process
    ? (settings.profile ? job.color?.condition.profile?.length ?? 0 : 0) + 380
    : settings.profile
      ? srgbProfile().length + 80
      : 0;
  const extra = settings.format === "pdf" ? pdfOverhead(size.pages) + colorBytes : colorBytes * size.pages;
  const guess = (): Estimate => ({
    // Flat process colour compresses well; a photograph hardly at all.
    bytes: (process ? Math.round(size.width * size.height * 0.8) : guessBytes(settings.format, settings.quality, size.width * size.height)) * size.pages + extra,
    measured: false,
    width: size.width,
    height: size.height,
    preview: null,
  });
  if (!canDraw() || count === 0) return guess();
  try {
    const k = pxPerMmAt(settings.dpi);
    const scale = Math.min(1, SAMPLE_PX / Math.max(size.renderWidth, size.renderHeight));
    const opts: DrawOptions = { store: sampleStore, signal };
    const cmyk = await separation(job, settings);
    const plates = cmyk ? platesOf([job.design], job, settings) : null;
    /** One picture at a resolution, measured as it will be written. */
    const sample = async (pxPerMm: number) => {
      if (!plates || !cmyk) {
        const drawn = await draw(job, settings, pxPerMm, 0, opts);
        const blob = await encode(drawn.canvas, settings, cmyk, signal);
        return { drawn, blob, bytes: blob.size, plates: null };
      }
      const drawn = await drawPlates(job, settings, pxPerMm, 0, opts, plates);
      const images = await encodeImage(drawn, settings, cmyk, plates, duotonePlan(job.design, plates), signal);
      return { drawn: { canvas: drawn.process, labels: drawn.labels }, blob: null, bytes: images.reduce((n, i) => n + i.blob.size, 0), plates: drawn };
    };
    const first = await sample(k * scale);
    const big = first.drawn;
    // The compressed inks are no picture a browser can show: the preview is the proof, with the spot inks over it.
    const shown =
      cmyk && first.plates && plates
        ? await simulatedPreview(first.plates, plates, cmyk, duotonePlan(job.design, plates), signal)
        : cmyk
          ? await proofedPreview(big.canvas, cmyk)
          : first.blob;
    const bigBytes = first.bytes;
    const bigSample: Sample = { pixels: big.canvas.width * big.canvas.height, bytes: bigBytes };
    let smallSample: Sample | null = null;
    if (scale < 1) {
      const small = await sample((k * scale) / 2);
      smallSample = { pixels: small.drawn.canvas.width * small.drawn.canvas.height, bytes: small.bytes };
    }
    check(signal);
    // What was drawn, at full size: for selected layers this is where the trimmed size comes from.
    const width = size.upTo ? Math.max(1, Math.round(big.canvas.width / scale)) : size.width;
    const height = size.upTo ? Math.max(1, Math.round(big.canvas.height / scale)) : size.height;
    if (size.pieces?.length) {
      // Slices: the first one measured, the rest taken to be like it, pixel for pixel.
      const piece = size.pieces[0];
      const firstBytes = scale === 1 ? bigBytes : extrapolateBytes(bigSample, smallSample, piece.width * piece.height);
      const total = size.pieces.reduce((sum, p) => sum + p.width * p.height, 0);
      return {
        bytes: Math.round(firstBytes * (total / (piece.width * piece.height))) + extra,
        measured: true,
        width: piece.width,
        height: piece.height,
        preview: shown ? URL.createObjectURL(shown) : null,
      };
    }
    const perImage = scale === 1 ? bigBytes : extrapolateBytes(bigSample, smallSample, width * height);
    // Pages hold bytes in proportion to their labels: the last one may be part full.
    return {
      bytes: Math.round((perImage * count) / big.labels) + extra,
      measured: true,
      width,
      height,
      preview: shown ? URL.createObjectURL(shown) : null,
    };
  } catch (error) {
    if (isAbort(error) || error instanceof ExportError) throw error;
    return guess();
  }
};

/* -------------------------------------------------------------------------
 * Export
 * ---------------------------------------------------------------------- */

export interface ExportResult {
  blob: Blob;
  filename: string;
  /** Images written. */
  pages: number;
}

export interface ExportProgress {
  done: number;
  total: number;
}

interface Image {
  blob: Blob;
  width: number;
  height: number;
  /** A sheet's page is the paper exactly; anything else is its pixels at this resolution. */
  widthMm: number;
  heightMm: number;
  /** Process colour and these spot inks, as a DeviceN image (`blob` is its compressed rows). */
  inks?: PdfInk[];
  /** Which of C M Y K (0–3) the DeviceN image holds, when not all four: a duotone's picture has only its own inks. */
  channels?: number[];
  /** One plate of a separated export. */
  plate?: Plate;
  /** A PDF page's dielines, over its picture, and the boxes they cut it down to (mm on the page). */
  cut?: PageCut;
}

/** Where a page is cut: its dielines as paths, and — for a page that is one label — its trim and bleed boxes. */
interface PageCut {
  dielines: DielineStroke[];
  trim?: Box;
  bleed?: Box;
}

/** A label's dielines and the boxes they make, within the label. */
const labelCut = (design: LabelDesign): PageCut | null => {
  const dielines = dielineStrokes(design);
  if (!dielines.length) return null;
  const trim = trimBox(design);
  const bleed = bleedBox(design);
  const trimmed = trim && clipBox(trim, design.width, design.height);
  const bled = bleed && clipBox(bleed, design.width, design.height);
  return { dielines, ...(trimmed ? { trim: trimmed } : {}), ...(bled ? { bleed: bled } : {}) };
};

/**
 * The dielines of one page of a PDF whose pages are pictures: the label's
 * own, or every label's on a sheet where it lies. Null when the export
 * doesn't carry them (see `exportsDielines`) or the page is a plate of a
 * separated export — there the dielines are a plate themselves.
 */
const pageCut = (job: ExportJob, settings: ExportSettings, page: number): PageCut | null => {
  if (settings.format !== "pdf" || !exportsDielines(job, settings)) return null;
  const { design } = job;
  if (settings.source !== "sheet") return labelCut(design);
  const paper = paperOf(settings);
  const run = sheetLabels(design, job.print);
  const plan = sheetPlan(design, job.print.gap, paper, run.length);
  const onPage = run.slice(page * plan.perPage, (page + 1) * plan.perPage);
  // As the pictures are placed: worked out in whole pixels, at a thousand to the millimetre.
  const places = sheetPlacements(design, job.print.gap, plan, 1000, onPage.length);
  const dielines = onPage.flatMap((label, i) => dielineStrokes(label.design).map((d) => ({ ...d, path: translatePath(d.path, places[i].x / 1000, places[i].y / 1000) })));
  return dielines.length ? { dielines } : null;
};

/**
 * The plates of a CMYK export of these designs: the process inks, and the
 * spot inks their layers and duotones use, one per name. Duotones alone
 * print in their own inks only: no plate is made for a process ink none of
 * them uses.
 */
const platesOf = (designs: readonly LabelDesign[], job: ExportJob, settings: ExportSettings): Plate[] | null => {
  if (!job.color || !exportsInks(job, settings)) return null;
  const inks = usedInksOf(designs);
  // A full-colour CMYK picture without spot inks is the plain CMYK export. A duotone never is: even in black alone it is that one plate.
  if (!inks.length && !exportsSeparations(job, settings) && !designs.some((d) => isDuotone(d))) return null;
  const plates = platesFor(inks, job.color.condition, job.color.settings, processInksOf(designs));
  // Separated, the dielines are a plate each; in full colour they are paths over the picture (see `pageCut`).
  return settings.separations && settings.dieline && dielineCapableSource(settings) ? [...plates, ...dielinePlates(dielineSeparations(designs))] : plates;
};

const dielineCapableSource = (settings: Pick<ExportSettings, "source">) => settings.source === "composite" || settings.source === "sheet";

const asPdfInk = (plate: Plate): PdfInk => ({ name: plate.name, alternate: plate.alternate });

interface DrawnPlates {
  process: HTMLCanvasElement;
  spots: HTMLCanvasElement[];
  labels: number;
}

/** One image of the export drawn for every plate: its process version, and one for each spot ink. */
const drawPlates = async (job: ExportJob, settings: ExportSettings, pxPerMm: number, page: number, opts: DrawOptions, plates: readonly Plate[]): Promise<DrawnPlates> => {
  const process = await draw(job, settings, pxPerMm, page, { ...opts, variant: processDesign });
  const spots: HTMLCanvasElement[] = [];
  for (const plate of plates) {
    const variant = plate.ink ? spotVariant(inkKey(plate.ink)) : plate.dieline ? dielineVariant(dielineKey(plate.dieline)) : null;
    if (!variant) continue;
    // Progress counts each label once, with the process picture.
    const drawn = await draw(job, settings, pxPerMm, page, { ...opts, onLabel: undefined, variant });
    spots.push(drawn.canvas);
  }
  return { process: process.canvas, spots, labels: process.labels };
};

/** The same function for the same ink, so pictures drawn for it are kept and found again. */
const spotVariants = new Map<string, Variant>();
const spotVariant = (key: string): Variant => {
  let v = spotVariants.get(key);
  if (!v) {
    const cache = new WeakMap<LabelDesign, LabelDesign>();
    v = (design) => {
      let hit = cache.get(design);
      if (!hit) cache.set(design, (hit = spotDesign(design, key)));
      return hit;
    };
    spotVariants.set(key, v);
  }
  return v;
};

/** The same for a dieline's plate. */
const dielineVariants = new Map<string, Variant>();
const dielineVariant = (key: string): Variant => {
  let v = dielineVariants.get(key);
  if (!v) {
    const cache = new WeakMap<LabelDesign, LabelDesign>();
    v = (design) => {
      let hit = cache.get(design);
      if (!hit) cache.set(design, (hit = dielineDesign(design, key)));
      return hit;
    };
    dielineVariants.set(key, v);
  }
  return v;
};

/**
 * An image drawn for its plates, written: one DeviceN picture, or — separated —
 * a picture per plate (zlib for a PDF, otherwise the format's own, in grey).
 */
const encodeImage = async (
  drawn: DrawnPlates,
  settings: ExportSettings,
  table: ProofTable,
  plates: readonly Plate[],
  duo: DuotonePlan | null,
  signal?: AbortSignal
): Promise<{ blob: Blob; plate?: Plate }[]> => {
  const separate = settings.separations;
  if (settings.format === "pdf" || !separate) {
    const blobs = await encodePlates(drawn.process, drawn.spots, table, separate, processChannels(plates), duo, signal);
    return separate ? blobs.map((blob, i) => ({ blob, plate: plates[i] })) : [{ blob: blobs[0] }];
  }
  const px = await platePixels(drawn.process, drawn.spots, table, duo, signal);
  const { width, height } = drawn.process;
  const out: { blob: Blob; plate?: Plate }[] = [];
  let s = 0;
  for (let i = 0; i < plates.length; i += 1) {
    check(signal);
    const plate = plates[i];
    const bytes = plate.process ? channelOf(px.cmyk, PROCESS_INKS.indexOf(plate.process)) : px.spots[s++];
    const canvas = canvasOf(plateToRgba(bytes), width, height);
    out.push({ blob: await encode(canvas, settings, null, signal), plate });
    canvas.width = canvas.height = 0;
  }
  return out;
};

/** What the export looks like printed, every plate over the others: the dialog's preview. */
const simulatedPreview = async (drawn: DrawnPlates, plates: readonly Plate[], table: ProofTable, duo: DuotonePlan | null, signal?: AbortSignal): Promise<Blob | null> => {
  const px = await platePixels(drawn.process, drawn.spots, table, duo, signal);
  const shown = simulatePlates(px, plates, new Set(plates.map((p) => p.id)), table.condition);
  const canvas = canvasOf(shown, drawn.process.width, drawn.process.height);
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
};

/** How many steps of progress a job comes to: a sheet's labels, the slices, otherwise one. */
const stepsOf = (job: ExportJob, settings: ExportSettings, size: ExportSize): number =>
  settings.source === "sheet" ? sheetLabels(job.design, job.print).length : settings.source === "slices" ? size.pages : 1;

/** A job's size, or the reason it can't be exported. */
const sizeOrThrow = (job: ExportJob, settings: ExportSettings): ExportSize => {
  const size = exportSize(job, settings);
  if (!size) throw new ExportError(tr("export.render.nothingIsSelected"));
  const unfit = vectorProblem(job, settings);
  if (unfit) throw new ExportError(unfit);
  const problem = sizeProblem(job, settings, size);
  if (problem) throw new ExportError(problem);
  return size;
};

/** Every image of one job, drawn and encoded. `step` is called as each label (of a sheet), slice or picture is done. */
const renderImages = async (
  job: ExportJob,
  settings: ExportSettings,
  size: ExportSize,
  cmyk: ProofTable | null,
  plates: readonly Plate[] | null,
  signal: AbortSignal | undefined,
  step: () => void
): Promise<Image[]> => {
  const sheet = settings.source === "sheet";
  const sliced = settings.source === "slices";
  // As for printing: text drawn before its font loads wraps differently.
  await waitForDesignFonts(job.design);
  check(signal);
  const k = pxPerMmAt(settings.dpi);
  const opts: DrawOptions = { store: { maxPixels: 0, pictures: new Map() }, signal, onLabel: step };
  const images: Image[] = [];
  for (let page = 0; page < size.pages; page += 1) {
    const cut = pageCut(job, settings, page);
    if (plates && cmyk) {
      const drawn = await drawPlates(job, settings, k, page, opts, plates);
      const { width, height } = drawn.process;
      const widthMm = sheet ? size.widthMm : width / k;
      const heightMm = sheet ? size.heightMm : height / k;
      const spotInks = plates.filter((p) => p.ink).map(asPdfInk);
      const channels = processChannels(plates);
      for (const written of await encodeImage(drawn, settings, cmyk, plates, duotonePlan(job.design, plates), signal)) {
        images.push({ blob: written.blob, width, height, widthMm, heightMm, ...(written.plate ? { plate: written.plate } : { inks: spotInks, ...(channels.length < 4 ? { channels } : {}), ...(cut ? { cut } : {}) }) });
      }
      if (sheet || sliced) for (const c of [drawn.process, ...drawn.spots]) c.width = c.height = 0;
      if (sliced) step();
      continue;
    }
    const { canvas } = await draw(job, settings, k, page, opts);
    images.push({
      blob: await encode(canvas, settings, cmyk, signal),
      width: canvas.width,
      height: canvas.height,
      widthMm: sheet ? size.widthMm : canvas.width / k,
      heightMm: sheet ? size.heightMm : canvas.height / k,
      ...(cut ? { cut } : {}),
    });
    // Give the pixels back now rather than whenever the canvas is collected.
    if (sheet || sliced) canvas.width = canvas.height = 0;
    if (sliced) step();
  }
  check(signal);
  if (!sheet && !sliced) step();
  return images;
};

/** The images as one file: a PDF of them all, the one picture, or a zip of the pictures under `names`. */
const bundle = async (images: Image[], names: string[], settings: ExportSettings, cmyk: ProofTable | null): Promise<Blob> => {
  if (settings.format === "pdf") {
    const plateCount = images.filter((i) => i.plate).length;
    const plateSets = plateCount ? images.length / Math.max(1, new Set(images.map((i) => i.plate?.id)).size) : 0;
    let set = 0;
    const parts = pdfParts(
      images.map((image, i): PdfPage => {
        const box = { width: image.width, height: image.height, widthMm: image.widthMm, heightMm: image.heightMm, ...image.cut };
        if (image.plate) {
          // Each picture's plates in a row; with more than one picture, its number before the ink.
          if (i > 0 && images[i - 1].plate && image.plate.id === images.find((x) => x.plate)!.plate!.id) set += 1;
          return { ...box, separation: image.blob, plate: asPdfInk(image.plate), label: plateSets > 1 ? `${set + 1} ${image.plate.name}` : image.plate.name };
        }
        if (image.inks) return { ...box, devicen: image.blob, inks: image.inks, ...(image.channels ? { process: image.channels } : {}) };
        return cmyk ? { ...box, cmyk: image.blob } : { ...box, jpeg: image.blob };
      }),
      pdfColor(settings, cmyk)
    );
    return new Blob(parts as BlobPart[], { type: "application/pdf" });
  }
  if (images.length > 1) {
    const entries = [];
    // A plate's grey is ink, not a colour in the working space: no profile on it.
    for (let i = 0; i < images.length; i += 1) entries.push({ name: names[i], data: await finished(images[i].blob, images[i].plate ? { ...settings, profile: false } : settings) });
    return new Blob(zipParts(entries) as BlobPart[], { type: "application/zip" });
  }
  return new Blob([(await finished(images[0].blob, settings)) as BlobPart], { type: formatInfo(settings.format).mime });
};

export const runExport = async (
  job: ExportJob,
  settings: ExportSettings,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (progress: ExportProgress) => void } = {}
): Promise<ExportResult> => {
  const size = sizeOrThrow(job, settings);
  const total = stepsOf(job, settings, size);
  if (total === 0) throw new ExportError(tr("export.render.thePrintRunHasNoLabels"));
  if (exportsPdfX(settings)) {
    let made = 0;
    onProgress?.({ done: 0, total });
    // First of all: reading this computer's fonts may ask the user, which a browser allows only straight after their click.
    const ctx = await pressContext([job.design], job, settings, "export");
    await waitForDesignFonts(job.design);
    const scenes = await pressScenes(job, settings, ctx, settings.dpi, signal, () => onProgress?.({ done: Math.min(total, (made += 1)), total }));
    await pressPreflight([job], settings, ctx, scenes, true);
    const title = exportTitle(job);
    const names = exportNames(title.name, settings, scenes.length, undefined, title.own);
    return { blob: await pressBundle(scenes, ctx), filename: names.file, pages: scenes.length };
  }
  if (exportsVector(job, settings)) {
    let made = 0;
    onProgress?.({ done: 0, total });
    await waitForDesignFonts(job.design);
    const scenes = await vectorScenes(job, settings, settings.dpi, signal, () => onProgress?.({ done: Math.min(total, (made += 1)), total }));
    const title = exportTitle(job);
    const names = exportNames(title.name, settings, scenes.length, undefined, title.own);
    return { blob: await vectorBundle(scenes, names.pages, settings), filename: names.file, pages: scenes.length };
  }
  const cmyk = await separation(job, settings);
  const plates = platesOf([job.design], job, settings);
  check(signal);

  let done = 0;
  onProgress?.({ done, total });
  const images = await renderImages(job, settings, size, cmyk, plates, signal, () => onProgress?.({ done: (done += 1), total }));

  const title = exportTitle(job);
  const pictures = plates && settings.separations ? images.length / plates.length : images.length;
  const plain = exportNames(title.name, settings, pictures, size.pieces?.map((p) => p.label), title.own);
  const names = plates && settings.separations ? separatedNames(plain, plates.map((p) => p.name), settings.format) : plain;
  const blob = await bundle(images, names.pages, settings, cmyk);
  return { blob, filename: names.file, pages: images.length };
};

/**
 * Several artboards in one go (see `artboardParts`): every part drawn as
 * its own job, and all of them written as one file — a PDF whose pages keep
 * each artboard's own size, the one picture, or a zip of the pictures.
 */
export const runArtboardExport = async (
  documentName: string,
  parts: readonly ArtboardPart[],
  settings: ExportSettings,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (progress: ExportProgress) => void } = {}
): Promise<ExportResult> => {
  if (parts.length === 0) throw new ExportError(tr("export.render.noArtboardIsChosen"));
  const sizes = parts.map((part) => sizeOrThrow(part.job, settings));
  const total = parts.reduce((sum, part, i) => sum + stepsOf(part.job, settings, sizes[i]), 0);
  if (total === 0) throw new ExportError(tr("export.render.thePrintRunHasNoLabels"));
  if (exportsPdfX(settings)) {
    let made = 0;
    onProgress?.({ done: 0, total });
    const jobs = parts.map((p) => p.job);
    // One set of fonts and one output intent for the whole file.
    const ctx = await pressContext(jobs.map((j) => j.design), { ...jobs[0], only: undefined, design: { ...jobs[0].design, name: documentName } }, settings, "export");
    const scenes: Scene[] = [];
    const each: number[] = [];
    for (const job of jobs) {
      await waitForDesignFonts(job.design);
      const pages = await pressScenes(job, settings, ctx, settings.dpi, signal, () => onProgress?.({ done: Math.min(total, (made += 1)), total }));
      scenes.push(...pages);
      each.push(pages.length);
    }
    if (scenes.length === 0) throw new ExportError(tr("export.render.thePrintRunHasNoLabels"));
    await pressPreflight(jobs, settings, ctx, scenes, true);
    const names = artboardExportNames(documentName, parts, each, settings.format);
    return { blob: await pressBundle(scenes, ctx), filename: names.file, pages: scenes.length };
  }
  if (exportsVector(parts[0].job, settings)) {
    let made = 0;
    onProgress?.({ done: 0, total });
    const scenes: Scene[] = [];
    const each: number[] = [];
    for (const part of parts) {
      await waitForDesignFonts(part.job.design);
      const pages = await vectorScenes(part.job, settings, settings.dpi, signal, () => onProgress?.({ done: Math.min(total, (made += 1)), total }));
      scenes.push(...pages);
      each.push(pages.length);
    }
    if (scenes.length === 0) throw new ExportError(tr("export.render.thePrintRunHasNoLabels"));
    const names = artboardExportNames(documentName, parts, each, settings.format);
    return { blob: await vectorBundle(scenes, names.pages, settings), filename: names.file, pages: scenes.length };
  }
  const cmyk = await separation(parts[0].job, settings);
  // Every artboard is written with the same plates, so the pages of a PDF line up ink for ink.
  const plates = platesOf(
    parts.map((p) => p.artboard),
    parts[0].job,
    settings
  );
  check(signal);

  let done = 0;
  onProgress?.({ done, total });
  const images: Image[] = [];
  const counts: number[] = [];
  const perPicture = plates && settings.separations ? plates.length : 1;
  for (let i = 0; i < parts.length; i += 1) {
    const made = await renderImages(parts[i].job, settings, sizes[i], cmyk, plates, signal, () => onProgress?.({ done: (done += 1), total }));
    images.push(...made);
    counts.push(made.length / perPicture);
  }
  if (images.length === 0) throw new ExportError(tr("export.render.thePrintRunHasNoLabels"));
  const plain = artboardExportNames(documentName, parts, counts, settings.format);
  const names = plates && settings.separations ? separatedNames(plain, plates.map((p) => p.name), settings.format) : plain;
  const blob = await bundle(images, names.pages, settings, cmyk);
  return { blob, filename: names.file, pages: images.length };
};

/* -------------------------------------------------------------------------
 * Vectors: SVG, and PDF pages that are drawn rather than pictured
 * ---------------------------------------------------------------------- */

const dataUrls = new Map<string, Promise<string>>();

/** A picture's address as a data: URL, so the file written stands alone. What can't be fetched keeps its address. */
const asDataUrl = (src: string): Promise<string> => {
  if (!src || src.startsWith("data:") || typeof fetch === "undefined") return Promise.resolve(src);
  let hit = dataUrls.get(src);
  if (!hit) {
    hit = fetch(src)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then(
        (blob) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          })
      )
      .catch(() => src);
    if (dataUrls.size > 40) dataUrls.clear();
    dataUrls.set(src, hit);
  }
  return hit;
};

/** How much the pictures embedded for layers that had to be pixels have come to, since last set to nothing: for the estimate. */
let fallbackBytes = 0;

/** How a layer that can only be pixels is embedded: drawn by the rasteriser at `dpi`, trimmed to what it draws. */
const fallbackPicture =
  (dpi: number, signal?: AbortSignal): NonNullable<SceneOptions["rasterize"]> =>
  async (design, number, transparent) => {
    check(signal);
    const k = pxPerMmAt(dpi);
    const width = Math.max(1, Math.round(design.width * k));
    const height = Math.max(1, Math.round(design.height * k));
    const drawn = await pixels(design, number, width, height);
    const box = transparent ? opaqueBounds(drawn) : { x: 0, y: 0, width, height };
    if (!box) return null;
    const canvas = toCanvas(transparent ? cropRgba(drawn, box.x, box.y, box.x + box.width, box.y + box.height) : drawn);
    const href = canvas.toDataURL("image/png");
    canvas.width = canvas.height = 0;
    fallbackBytes += href.length;
    return { href, x: box.x / k, y: box.y / k, width: box.width / k, height: box.height / k };
  };

const sceneOptions = (settings: ExportSettings, number: number, dpi: number, signal?: AbortSignal, caps?: SceneCaps): SceneOptions => ({
  number,
  // Layers on their own are artwork alone (`cropScene` would drop the dielines anyway).
  ...(settings.dieline && settings.source !== "selection" ? {} : { noDielines: true }),
  caps: caps ?? (settings.format === "pdf" ? PDF_CAPS : SVG_CAPS),
  ...(canDraw() ? { rasterize: fallbackPicture(dpi, signal) } : {}),
  inline: asDataUrl,
});

/**
 * The pages of a vector export, as scenes: the label, the selected layers
 * on their own, or each sheet of the print run with its labels in place.
 * `dpi` is the resolution of whatever has to be embedded as a picture.
 */
const vectorScenes = async (job: ExportJob, settings: ExportSettings, dpi: number, signal: AbortSignal | undefined, step: () => void, maxPages = Infinity, caps?: SceneCaps): Promise<Scene[]> => {
  const { design } = job;
  check(signal);
  if (settings.source !== "sheet") {
    const alone = settings.source === "selection";
    const drawn = alone ? layersOnly(design, job.layerIds) : design;
    const scene = await buildScene(drawn, sceneOptions(settings, job.number, dpi, signal, caps));
    step();
    if (!alone) return [scene];
    // Layers on their own are trimmed to what they draw, as a picture of them is.
    const box = drawnBounds(scene, drawn.elements.filter((e) => isEffectivelyVisible(e, design.groups)));
    if (!box) throw new ExportError(tr("export.render.theSelectedLayersDrawNothingOn"));
    return [cropScene(scene, box.x, box.y, box.width, box.height)];
  }
  const paper = paperOf(settings);
  const run = sheetLabels(design, job.print);
  const plan = sheetPlan(design, job.print.gap, paper, run.length);
  // Labels that print the same are built once.
  const built = new Map<string, Promise<Scene>>();
  const pages: Scene[] = [];
  for (let page = 0; page < Math.min(plan.pages, maxPages); page += 1) {
    const onPage = run.slice(page * plan.perPage, (page + 1) * plan.perPage);
    // Placements are worked out in whole pixels; at a thousand to the millimetre that is the millimetre itself.
    const places = sheetPlacements(design, job.print.gap, plan, 1000, onPage.length);
    const placed: { scene: Scene; x: number; y: number }[] = [];
    for (let i = 0; i < onPage.length; i += 1) {
      check(signal);
      const label = onPage[i];
      const key = `${idOf(label.design)}|${showsNumber(label.design) ? label.number : ""}`;
      let scene = built.get(key);
      if (!scene) built.set(key, (scene = buildScene(label.design, sceneOptions(settings, label.number, dpi, signal, caps))));
      placed.push({ scene: await scene, x: places[i].x / 1000, y: places[i].y / 1000 });
      step();
    }
    pages.push(pageScene(`${design.name} ${page + 1}`, paper.width, paper.height, placed));
  }
  return pages;
};

/** Width, height and colour components of a JPEG, from its frame header. Null for what isn't a plain one. */
const jpegInfo = (bytes: Uint8Array): { width: number; height: number; components: number } | null => {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    const size = (bytes[at + 2] << 8) | bytes[at + 3];
    // Baseline, extended and progressive frames: what a PDF reader decodes.
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) return { height: (bytes[at + 5] << 8) | bytes[at + 6], width: (bytes[at + 7] << 8) | bytes[at + 8], components: bytes[at + 9] };
    if (marker >= 0xc3 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return null;
    at += 2 + size;
  }
  return null;
};

const deflated = async (bytes: Uint8Array): Promise<Uint8Array> => {
  if (typeof CompressionStream === "undefined") throw new ExportError(tr("export.render.thisBrowserCannotWriteACmyk"));
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

/** A picture as a PDF holds it: a JPEG as it is, anything else as its samples (and its transparency), compressed. */
const pdfPicture = async (href: string, gray: boolean, tones?: Uint8Array): Promise<PdfImageData | null> => {
  const jpeg = !gray && /^data:image\/jpe?g;base64,/i.test(href) ? Uint8Array.from(atob(href.slice(href.indexOf(",") + 1)), (c) => c.charCodeAt(0)) : null;
  const info = jpeg ? jpegInfo(jpeg) : null;
  if (jpeg && info && info.components === 3 && info.width > 0 && info.height > 0) return { width: info.width, height: info.height, jpeg };
  const img = await loadImage(href);
  if (!img || !img.naturalWidth || !img.naturalHeight) return null;
  // No bigger than a canvas holds: a vast picture is embedded smaller, not left out.
  const shrink = Math.min(1, MAX_PICTURE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * shrink));
  const height = Math.max(1, Math.round(img.naturalHeight * shrink));
  const canvas = makeCanvas(width, height);
  const ctx = context2d(canvas);
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  canvas.width = canvas.height = 0;
  const rgb = new Uint8Array(width * height * 3);
  const alpha = new Uint8Array(width * height);
  let seeThrough = false;
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const a = data[i + 3];
    alpha[p] = a;
    if (a < 255) seeThrough = true;
    if (gray) {
      const y = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      if (tones) {
        // A duotone: each grey as its inks show it.
        rgb[p * 3] = tones[y * 3];
        rgb[p * 3 + 1] = tones[y * 3 + 1];
        rgb[p * 3 + 2] = tones[y * 3 + 2];
      } else rgb[p * 3] = rgb[p * 3 + 1] = rgb[p * 3 + 2] = y;
    } else {
      rgb[p * 3] = data[i];
      rgb[p * 3 + 1] = data[i + 1];
      rgb[p * 3 + 2] = data[i + 2];
    }
  }
  return { width, height, rgb: await deflated(rgb), ...(seeThrough ? { alpha: await deflated(alpha) } : {}) };
};

const MAX_PICTURE_SIDE = 8192;

/** Scenes as the file asked for: one SVG, a zip of them, or a PDF with a page each. */
const vectorBundle = async (scenes: Scene[], names: string[], settings: ExportSettings): Promise<Blob> => {
  if (settings.format === "pdf") {
    const parts = await scenesToPdf(scenes, { decode: pdfPicture, ...(settings.profile ? { profile: srgbProfile() } : {}) });
    return new Blob(parts as BlobPart[], { type: "application/pdf" });
  }
  const files = scenes.map((scene) => new TextEncoder().encode(sceneToSvg(scene)));
  if (files.length === 1) return new Blob([files[0] as BlobPart], { type: SVG_MIME });
  return new Blob(zipParts(files.map((data, i) => ({ name: names[i], data }))) as BlobPart[], { type: "application/zip" });
};

const mergedReport = (scenes: Scene[]): SceneReport => ({
  vector: scenes.reduce((n, s) => n + s.report.vector, 0),
  raster: scenes.flatMap((s) => s.report.raster),
  dropped: scenes.flatMap((s) => s.report.dropped),
  ...(scenes.some((s) => s.report.spotLost?.length) ? { spotLost: scenes.flatMap((s) => s.report.spotLost ?? []) } : {}),
});

/** The resolution pictures are embedded at while a vector export is only being measured. */
const ESTIMATE_DPI = 72;

/**
 * A vector export measured: the file is made as it will be, with whatever
 * has to be a picture drawn small, and its first page is the preview. With
 * pictures in it the size is a floor (they grow with the resolution), so it
 * is given as a guess.
 */
const estimateVector = async (job: ExportJob, settings: ExportSettings, size: ExportSize, signal?: AbortSignal): Promise<Estimate> => {
  const unfit = vectorProblem(job, settings);
  if (unfit) throw new ExportError(unfit);
  const dpi = Math.min(settings.dpi, ESTIMATE_DPI);
  fallbackBytes = 0;
  // One page says what the rest are like.
  const scenes = await vectorScenes(job, settings, dpi, signal, () => undefined, 1);
  check(signal);
  const report = mergedReport(scenes);
  const blob = await vectorBundle(scenes, scenes.map((_, i) => `${i + 1}.svg`), settings);
  // Pictures were drawn small: at the export's resolution they are that much bigger (a PDF holds them as bytes, not text).
  const pictures = report.raster.length > 0;
  const small = Math.min(blob.size, settings.format === "pdf" ? fallbackBytes * 0.75 : fallbackBytes);
  const grown = small * ((settings.dpi / dpi) ** 2 * 0.6 - 1);
  const shown = scenes[0] && typeof URL.createObjectURL === "function" ? new Blob([sceneToSvg(scenes[0])], { type: SVG_MIME }) : null;
  return {
    bytes: Math.round(blob.size + (pictures ? Math.max(0, grown) : 0)) * size.pages,
    measured: !pictures,
    width: size.width,
    height: size.height,
    preview: shown ? URL.createObjectURL(shown) : null,
    vector: report,
  };
};

/* -------------------------------------------------------------------------
 * PDF/X-4: the vectors, for a press (see lib/pdfx)
 * ---------------------------------------------------------------------- */

/** The program the file says made it. */
// i18n-ignore
const PRODUCER = "Label Number Generator";

interface PressContext {
  press: PdfPress;
  book: FontBook;
  /** What a press PDF holds as vectors: type only in a font that can be embedded and set glyph by glyph. */
  caps: SceneCaps;
  /** The output intent's profile, as it goes in. */
  profile: Uint8Array;
}

/** A picture as the press's inks: process colour through the print condition, grey, its darkness as one ink, or — a duotone — through each ink's curve. */
const pressPicture =
  (table: ProofTable): PdfPress["picture"] =>
  async (href, as, curves): Promise<PressPicture | null> => {
    const img = await loadImage(href);
    if (!img || !img.naturalWidth || !img.naturalHeight) return null;
    const shrink = Math.min(1, MAX_PICTURE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * shrink));
    const height = Math.max(1, Math.round(img.naturalHeight * shrink));
    const canvas = makeCanvas(width, height);
    const ctx = context2d(canvas);
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;
    canvas.width = canvas.height = 0;
    const alpha = new Uint8Array(width * height);
    let seeThrough = false;
    let samples: Uint8Array;
    if (as === "cmyk") {
      // Separated as they are: the transparency travels beside the inks, not mixed into them.
      const opaque = new Uint8ClampedArray(data);
      for (let i = 3, p = 0; i < opaque.length; i += 4, p += 1) {
        alpha[p] = opaque[i];
        if (opaque[i] < 255) seeThrough = true;
        opaque[i] = 255;
      }
      samples = separatePixels(opaque, table);
    } else if (as === "inks") {
      // A duotone: a byte for each ink, the pixel's darkness through that ink's curve. The transparency travels beside them.
      const inks = curves ?? [];
      const n = inks.length;
      if (!n) return null;
      samples = new Uint8Array(width * height * n);
      for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
        alpha[p] = data[i + 3];
        if (data[i + 3] < 255) seeThrough = true;
        const d = 255 - Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
        for (let k = 0; k < n; k += 1) samples[p * n + k] = inks[k][d];
      }
    } else {
      samples = new Uint8Array(width * height);
      for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
        alpha[p] = data[i + 3];
        if (data[i + 3] < 255) seeThrough = true;
        const y = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
        samples[p] = as === "ink" ? 255 - y : y;
      }
    }
    return { width, height, data: await zlib(samples), ...(seeThrough ? { alpha: await zlib(alpha) } : {}) };
  };

const fileId = (): string => {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

/**
 * What a PDF/X-4 export of these designs is written with: their fonts, the
 * conversion to the print condition's inks, its profile. Null without a
 * CMYK print condition (the preflight says so). "export" may ask the user
 * for this computer's fonts; "estimate" reads them only where it already may.
 */
const pressSetup = async (designs: readonly LabelDesign[], job: ExportJob, settings: ExportSettings, mode: "export" | "estimate"): Promise<PressContext | null> => {
  const color = job.color;
  if (!color || color.condition.space !== "cmyk") return null;
  const book = await buildFontBook(designs, { local: mode === "export" ? "ask" : "granted" });
  const rendering = { ...color.settings, paper: false };
  const table = await proofTable(color.condition, rendering);
  if (!table) throw new ExportError(tr("export.render.thePrintConditionsColourTableCould"));
  const { condition } = color;
  // A model has no profile of its own: the one embedded is written from it, and says so.
  const profile = condition.profile ?? writeProfile(condition);
  const press: PdfPress = {
    cmyk: pressConverter(condition, rendering, settings.pdfx.pureBlack),
    font: (font) => book.resolve(font),
    picture: pressPicture(table),
    compress: async (bytes) => {
      try {
        return await zlib(bytes);
      } catch {
        throw new ExportError(tr("export.render.thisBrowserCannotWriteACmyk"));
      }
    },
    intent: condition.profile
      ? { identifier: condition.registered ?? condition.name, info: condition.name, registered: false, profile }
      : // i18n-ignore: PDF/X's own word for a condition no registry lists.
        { identifier: "Custom", info: modelProfileName(condition), registered: false, profile },
    meta: { title: exportTitle(job).name, created: new Date(), creator: PRODUCER, producer: PRODUCER, id: fileId() },
  };
  const caps: SceneCaps = {
    gradients: false,
    textOnPath: false,
    masks: false,
    cssColors: false,
    text: (font, text) => {
      const embedded = book.resolve(font);
      return !!embedded && !font.smallCaps && simpleScript(text) && covers(embedded, text);
    },
  };
  return { press, book, caps, profile };
};

const pressContext = async (designs: readonly LabelDesign[], job: ExportJob, settings: ExportSettings, mode: "export" | "estimate"): Promise<PressContext> => {
  const ctx = await pressSetup(designs, job, settings, mode);
  if (!ctx) throw new ExportError(tr("pdfx.preflight.pdfx4IsWrittenForACmyk"));
  return ctx;
};

/** Each label's page (none for a print sheet: its page is the paper). */
const pressGeometries = (jobs: readonly ExportJob[], settings: ExportSettings): PressGeometry[] =>
  settings.source === "sheet" ? [] : jobs.map((j) => pressGeometry(j.design, settings.pdfx, settings.dieline));

/** The pages of a PDF/X-4 export: the label on its page with bleed and marks, or each sheet of the print run. */
const pressScenes = async (job: ExportJob, settings: ExportSettings, ctx: PressContext, dpi: number, signal: AbortSignal | undefined, step: () => void, maxPages = Infinity): Promise<Scene[]> => {
  if (settings.source === "sheet") return vectorScenes(job, settings, dpi, signal, step, maxPages, ctx.caps);
  check(signal);
  const geometry = pressGeometry(job.design, settings.pdfx, settings.dieline);
  const scene = await buildScene(job.design, { ...sceneOptions(settings, job.number, dpi, signal, ctx.caps), region: geometry.bleed });
  step();
  // A duotone's colour bar is its own inks: process patches would add plates the job doesn't print.
  const duotone = activeDuotone(job.design);
  return [pressPage(scene, geometry, settings.pdfx.marks, settings.pdfx.markOffset, duotone ? duotoneBar(duotone) : undefined)];
};

/** Each placed picture's resolution where it prints. Only where pictures can be read. */
const pictureResolutions = async (designs: readonly LabelDesign[]): Promise<PictureResolution[]> => {
  if (!canDraw()) return [];
  const out: PictureResolution[] = [];
  for (const design of designs) {
    for (const el of design.elements) {
      if (!isEffectivelyVisible(el, design.groups)) continue;
      if (el.type === "raster" && el.pxWidth > 0 && el.width > 0) out.push({ name: el.name, ppi: el.pxWidth / (el.width / 25.4) });
      else if (el.type === "image" && el.src) {
        const img = await loadImage(await asDataUrl(el.src));
        const frame = fullFrame(el);
        // Drawings scale without end: only pixels have a resolution.
        if (img?.naturalWidth && frame.width > 0 && !/^data:image\/svg/i.test(img.src)) out.push({ name: el.name, ppi: img.naturalWidth / (frame.width / 25.4) });
      }
    }
  }
  return out;
};

/** The preflight of a PDF/X-4 export. With `stop`, what would make the file wrong stops it here. */
const pressPreflight = async (jobs: readonly ExportJob[], settings: ExportSettings, ctx: PressContext | null, scenes: Scene[], stop: boolean): Promise<Finding[]> => {
  const designs = jobs.map((j) => j.design);
  const findings = preflight({
    designs,
    condition: jobs[0]?.color?.condition,
    ...(ctx ? { book: ctx.book, report: mergedReport(scenes), pictures: await pictureResolutions(designs) } : {}),
    geometry: pressGeometries(jobs, settings),
    withDieline: settings.dieline,
  });
  if (stop && hasErrors(findings)) throw new ExportError(findings.filter((f) => f.severity === "error").map((f) => f.message).join(" "));
  return findings;
};

/** The scenes as a PDF/X-4 file — checked against the standard's rules first, and not written if it breaks one. */
const pressBundle = async (scenes: Scene[], ctx: PressContext): Promise<Blob> => {
  const doc = await scenesToPdfDoc(scenes, { decode: pdfPicture, press: ctx.press });
  const broken = checkPdfX(doc, ctx.profile);
  if (broken.length) throw new ExportError(tr("export.render.theFileDidNotPassThePdfx4", { rules: broken.map((v) => v.message).join(" ") }));
  return new Blob(pdfBytes(doc) as BlobPart[], { type: "application/pdf" });
};

/** A PDF/X-4 export measured, with its preflight: the first page is made as it will be, pictures drawn small. */
const estimatePress = async (job: ExportJob, settings: ExportSettings, size: ExportSize, signal?: AbortSignal): Promise<Estimate> => {
  const geometry = pressGeometries([job], settings)[0];
  const about = { bleed: geometry ? bleedAmount(geometry) : 0, fromDieline: !!geometry?.fromDieline };
  const ctx = await pressSetup([job.design], job, settings, "estimate");
  if (!ctx) {
    return { bytes: 0, measured: false, width: size.width, height: size.height, preview: null, press: { findings: await pressPreflight([job], settings, null, [], false), page: null, local: "prompt", ...about } };
  }
  const dpi = Math.min(settings.dpi, ESTIMATE_DPI);
  fallbackBytes = 0;
  const scenes = await pressScenes(job, settings, ctx, dpi, signal, () => undefined, 1);
  check(signal);
  const report = mergedReport(scenes);
  const findings = await pressPreflight([job], settings, ctx, scenes, false);
  const blob = await pressBundle(scenes, ctx);
  const pictures = report.raster.length > 0;
  const grown = Math.min(blob.size, fallbackBytes * 0.75) * ((settings.dpi / dpi) ** 2 * 0.6 - 1);
  const shown = scenes[0] && typeof URL.createObjectURL === "function" ? new Blob([sceneToSvg(scenes[0])], { type: SVG_MIME }) : null;
  return {
    bytes: Math.round(blob.size + (pictures ? Math.max(0, grown) : 0)) * size.pages,
    measured: !pictures,
    width: size.width,
    height: size.height,
    preview: shown ? URL.createObjectURL(shown) : null,
    vector: report,
    press: { findings, page: scenes[0] ? { width: scenes[0].width, height: scenes[0].height } : null, local: ctx.book.local, ...about },
  };
};

/* -------------------------------------------------------------------------
 * Separations preview
 * ---------------------------------------------------------------------- */

export interface SeparationPreview {
  plates: Plate[];
  px: PlatePixels;
  width: number;
  height: number;
}

/**
 * Every plate of the label, drawn at up to `longSide` pixels: for View ▸
 * Separations preview. All the design's inks get a plate, used or not, so
 * an unused one shows empty rather than missing.
 */
export const previewSeparations = async (
  design: LabelDesign,
  number: number,
  color: NonNullable<ExportJob["color"]>,
  longSide: number,
  signal?: AbortSignal
): Promise<SeparationPreview> => {
  if (!canDraw()) throw new ExportError(tr("export.render.thisBrowserCouldNotDrawThe"));
  const table = await proofTable(color.condition, { ...color.settings, paper: false });
  if (!table || color.condition.space !== "cmyk") throw new ExportError(tr("export.render.thePrintConditionsColourTableCould"));
  check(signal);
  const k = longSide / Math.max(design.width, design.height);
  const width = Math.max(1, Math.round(design.width * k));
  const height = Math.max(1, Math.round(design.height * k));
  const seen = new Set<string>();
  const inks = (design.spotInks ?? []).filter((ink) => !seen.has(inkKey(ink)) && seen.add(inkKey(ink)));
  const cuts = dielineSeparations([design]);
  // A duotone shows the plates it prints in: its inks', not the four process inks'.
  const plates = [...platesFor(inks, color.condition, color.settings, processInksOf([design])), ...dielinePlates(cuts)];
  const duo = duotonePlan(design, plates);
  // Both read transparency as paper white.
  const process = (await pixels(design, number, width, height, processDesign)).data;
  check(signal);
  const cmyk = duo ? new Uint8Array(width * height * 4) : separatePixels(process, table);
  const spots: Uint8Array[] = [];
  for (const ink of inks) {
    spots.push(inkFromPixels((await pixels(design, number, width, height, spotVariant(inkKey(ink)))).data));
    check(signal);
  }
  for (const cut of cuts) {
    spots.push(inkFromPixels((await pixels(design, number, width, height, dielineVariant(dielineKey(cut)))).data));
    check(signal);
  }
  // After the spot plates are drawn: a layer in one of the duotone's inks shares its plate.
  if (duo) separateDuotone(process, duo, cmyk, spots);
  return { plates, px: { cmyk, spots }, width, height };
};

export const saveBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // The download reads the URL after the click returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
