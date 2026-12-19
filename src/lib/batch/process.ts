/**
 * One picture of a batch, from file to file.
 *
 * With no action to play, the whole job — open, resize, compress — runs in
 * a pool worker and the main thread never touches a pixel. With an action,
 * the picture becomes a one-layer document the size of its pixels, the
 * action plays on it headlessly (see player.ts; its filters run in the pool
 * too), and the result is drawn by the same rasteriser exports use. A
 * script, if one was chosen, then runs on that document — in its sandbox,
 * through the API the script console has (see lib/scripting) — before it is
 * drawn.
 */
import type { ImageElement, LabelDesign } from "../../types";
import type { ActionDef } from "../actions/model";
import { NO_BORDER } from "../defaults";
import { MAX_AREA_PX } from "../export/plan";
import { waitForDesignFonts } from "../fontLoader";
import { readImageFile } from "../imageFiles";
import { runJob } from "../jobs";
import { RASTER_DPI } from "../raster";
import { context2d, loadImage, makeCanvas, rgbaToCanvas } from "../selection/pixels";
import { ensureSmartRenders, rasterizeDesign } from "../smartRender";
import { newId } from "../units";
import type { OutFormat, PxSize, ResizeSettings } from "./plan";
import { WORKING_SPACE_NAME, srgbProfile } from "../color/srgbProfile";
import { withProfile } from "../export/files";
import { filterOnlyStack, keepsAlpha, MAX_OUTPUT_PX, outFormatInfo, stemOf, targetSize } from "./plan";
import type { FilterSettings } from "../../types";
import { filterLabel, newSeed } from "../filters";
import type { BatchDoc } from "./player";
import { playAction } from "./player";
import { tr } from "../../i18n";

export interface ProcessInput {
  file: File;
  format: OutFormat;
  /** 1–100. */
  quality: number;
  resize: ResizeSettings;
  /** The action to play on it, or null to convert and resize only. */
  action: ActionDef | null;
  /** A script to run on it after the action, or null. */
  script?: { name: string; source: string } | null;
  /** Its place in the batch (from 0), and how many pictures there are: a script is told. */
  index?: number;
  total?: number;
  signal: AbortSignal;
  /** Says what is happening to the picture now. */
  onStage?: (stage: string) => void;
}

export interface ProcessOutput {
  blob: Blob;
  width: number;
  height: number;
}

/** A picture, start to finish. Rejects with the reason in words; an abort rejects with an AbortError. */
export type Processor = (input: ProcessInput) => Promise<ProcessOutput>;

const UNREADABLE = () => tr("batch.process.theFileCouldntBeOpenedAs");

const check = (signal: AbortSignal) => {
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
};

const isAbort = (error: unknown) => error instanceof Error && error.name === "AbortError";

/** One picture pixel is one document pixel: a filter's "2 px" means two of the picture's own pixels. */
const PX_PER_MM = RASTER_DPI / 25.4;

/** The document a batch picture is: one image layer, selected, filling a design exactly its size. */
export const imageDoc = (name: string, src: string, px: PxSize): BatchDoc => {
  const width = px.width / PX_PER_MM;
  const height = px.height / PX_PER_MM;
  const layer: ImageElement = { id: newId(), type: "image", name, x: 0, y: 0, width, height, rotation: 0, visible: true, src, fit: "fill" };
  const design: LabelDesign = { id: newId(), name, width, height, unit: "mm", background: "transparent", border: { ...NO_BORDER }, elements: [layer], fonts: [] };
  return { design, selectedIds: [layer.id], selection: null };
};

/** The pixels a document comes out at before any resize: its size at one picture pixel per document pixel. */
export const docPixels = (design: Pick<LabelDesign, "width" | "height">): PxSize => ({
  width: Math.max(1, Math.round(design.width * PX_PER_MM)),
  height: Math.max(1, Math.round(design.height * PX_PER_MM)),
});

const encodeCanvas = (canvas: HTMLCanvasElement, format: OutFormat, quality: number): Promise<Blob> =>
  new Promise((resolve, reject) => {
    const { mime, label } = outFormatInfo(format);
    try {
      canvas.toBlob(
        (blob) => {
          if (!blob) reject(new Error(tr("batch.process.thePictureIsTooLargeFor")));
          // A browser that cannot write a format quietly writes PNG instead.
          else if (blob.type !== mime) reject(new Error(tr("batch.process.thisBrowserCannotWriteLabelFiles", { label })));
          // Tagged with the working space, as every picture the editor writes is.
          else blob.arrayBuffer().then((buffer) => resolve(new Blob([withProfile(new Uint8Array(buffer), mime, srgbProfile(), WORKING_SPACE_NAME) as BlobPart], { type: mime })), reject);
        },
        mime,
        format === "png" ? undefined : quality / 100
      );
    } catch (error) {
      reject(error instanceof Error ? error : new Error(tr("batch.process.thePictureCouldntBeWritten")));
    }
  });

/** `source` drawn at `size` — on white where the format has no transparency — and compressed. */
const writeCanvas = async (source: CanvasImageSource, size: PxSize, format: OutFormat, quality: number): Promise<ProcessOutput> => {
  const canvas = makeCanvas(size.width, size.height);
  const ctx = context2d(canvas);
  if (!ctx) throw new Error(tr("batch.process.theBrowserCouldntMakeAPicture"));
  if (!keepsAlpha(format)) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size.width, size.height);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, size.width, size.height);
  try {
    return { blob: await encodeCanvas(canvas, format, quality), ...size };
  } finally {
    // Give the pixels back now rather than whenever the canvas is collected.
    canvas.width = canvas.height = 0;
  }
};

/** A picture file opened by the document itself: what a worker can't open (an SVG), or where there are no workers. */
const openHere = async (file: File): Promise<{ image: HTMLImageElement; size: PxSize; close: () => void }> => {
  const url = URL.createObjectURL(file);
  const image = await loadImage(url);
  if (!image || !image.naturalWidth || !image.naturalHeight) {
    URL.revokeObjectURL(url);
    throw new Error(UNREADABLE());
  }
  return { image, size: { width: image.naturalWidth, height: image.naturalHeight }, close: () => URL.revokeObjectURL(url) };
};

/** The whole job in a pool worker — with `filters`, an action that is nothing but filters. Null where a worker can't do it. */
const inWorker = (input: ProcessInput, filters?: FilterSettings[]) => {
  const { file, format, quality, resize, signal } = input;
  // Each picture gets its own grain, as each run from the menu does.
  const stack = filters?.map((s) => ({ settings: "seed" in s ? ({ ...s, seed: newSeed() } as FilterSettings) : s, blendMode: "normal" as const, opacity: 100 }));
  // Behind anything the editor itself asks the workers for.
  return runJob("convert", { file, resize, mime: outFormatInfo(format).mime, quality: quality / 100, opaque: !keepsAlpha(format), stack }, { signal, priority: "background" });
};

/** Convert, resize and compress, with nothing played on the picture. */
const convertOnly = async (input: ProcessInput): Promise<ProcessOutput> => {
  const { file, format, quality, resize, signal, onStage } = input;
  onStage?.(tr("batch.process.converting"));
  const done = await inWorker(input);
  if (done) return done;
  check(signal);
  const opened = await openHere(file);
  try {
    return await writeCanvas(opened.image, targetSize(opened.size, resize), format, quality);
  } finally {
    opened.close();
  }
};

/** The picture's size as it is shown: turned the way its EXIF data says. */
const measure = async (file: File): Promise<PxSize> => {
  if (typeof createImageBitmap === "function" && !/svg/i.test(file.type)) {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      if (size.width && size.height) return size;
    } catch {
      // Let the document try.
    }
  }
  const opened = await openHere(file);
  opened.close();
  return opened.size;
};

/** Play the action on the picture, run the script on what it made, and draw the result. */
const withDocument = async ({ file, format, quality, resize, action, script, index, total, signal, onStage }: ProcessInput): Promise<ProcessOutput> => {
  onStage?.(tr("batch.process.opening"));
  const size = await measure(file);
  check(signal);
  // Embedded in the document, as a placed picture is: the rasteriser and the workers both read it from there.
  const src = await readImageFile(file);
  check(signal);
  let played = imageDoc(stemOf(file.name), src, size);
  if (action) {
    played = await playAction(played, action, {
      signal,
      onStep: (step, steps, label) => onStage?.(tr("batch.process.stepIndexOfTotalLabel", { index: step + 1, total: steps, label })),
    });
    check(signal);
  }
  if (script) {
    onStage?.(tr("batch.process.runningName", { name: script.name }));
    // In a sandbox of its own, on a copy: what comes back is checked like a file before it is drawn.
    const { runScriptOnDesign } = await import("../scripting/engine");
    const { allActions, getActions } = await import("../actions/store");
    const out = await runScriptOnDesign(played.design, played.selectedIds, script.source, {
      signal,
      actions: allActions(getActions()),
      batch: { index: index ?? 0, count: total ?? 1, fileName: file.name },
    });
    played = { ...played, design: out.design, selectedIds: out.selection };
    check(signal);
  }

  onStage?.(tr("batch.process.drawing"));
  const { design } = played;
  const out = targetSize(docPixels(design), resize);
  if (out.width > MAX_OUTPUT_PX || out.height > MAX_OUTPUT_PX || out.width * out.height > MAX_AREA_PX) {
    throw new Error(tr("batch.process.atWidthHeightPxThisPicture", { width: out.width, height: out.height }));
  }
  // Type an action added wraps differently before its font has loaded.
  if (design.elements.some((e) => e.type === "text" || e.type === "number")) await waitForDesignFonts(design);
  // Filtered smart objects are pictures of their own: they have to exist first.
  await ensureSmartRenders(design, 1);
  check(signal);
  const px = await rasterizeDesign(design, { width: out.width, height: out.height, number: 1 });
  if (!px) throw new Error(tr("batch.process.thisBrowserCouldntDrawTheResult"));
  check(signal);
  const canvas = rgbaToCanvas(px);
  const ctx = canvas ? context2d(canvas) : null;
  if (!canvas || !ctx) throw new Error(tr("batch.process.thisBrowserCouldntDrawTheResult"));
  try {
    if (!keepsAlpha(format)) {
      // White goes in behind what is drawn, on the same canvas: no second copy of a big picture.
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    return { blob: await encodeCanvas(canvas, format, quality), ...out };
  } finally {
    canvas.width = canvas.height = 0;
  }
};

export const processImage: Processor = async (input) => {
  check(input.signal);
  try {
    // A script works on a document, so the picture becomes one — action or no action.
    if (input.script) return await withDocument(input);
    if (!input.action) return await convertOnly(input);
    // Nothing but filters: no document is needed, and a worker does it all.
    const filters = filterOnlyStack(input.action);
    if (filters) {
      input.onStage?.(filters.length === 1 ? filterLabel(filters[0]) : tr("batch.process.countFilters", { count: filters.length }));
      const done = await inWorker(input, filters);
      if (done) return done;
      check(input.signal);
    }
    return await withDocument(input);
  } catch (error) {
    if (isAbort(error) || input.signal.aborted) throw new DOMException("Cancelled", "AbortError");
    throw error instanceof Error && error.message ? error : new Error(tr("batch.process.somethingWentWrongWithThisPicture"));
  }
};
