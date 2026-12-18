/**
 * Exporting a frame animation as an animated GIF without holding the editor
 * up.
 *
 * Each frame is the design posed as the frame has it, drawn by the same
 * rasteriser File ▸ Export uses (the label's own markup laid out at the size
 * asked for, which has to happen on the page, a band at a time), and then
 * handed — its pixels transferred, not copied — to the worker pool, where it
 * is reduced to 256 colours and compressed (`gifFrame` in jobs/tasks.ts).
 * Drawing the next frame doesn't wait for the last one to be encoded, and
 * only a few frames' pixels exist at any moment, however long the animation.
 */
import type { AnimationFrame, LabelDesign } from "../../types";
import type { Pixels } from "../filters/noise";
import { waitForDesignFonts } from "../fontLoader";
import { JobCancelled, runJob } from "../jobs";
import { MAX_AREA_PX, SCREEN_DPI, pxPerMmAt, scaleToDpi } from "../export/plan";
import { ensureSmartRenders, rasterizeDesign } from "../smartRender";
import { applyFrame, frameLook, framesOf } from "./frames";
import { GIF_TRAILER, gifDelay, gifHeader } from "./gif";
import { tr } from "../../i18n";

export interface GifSettings {
  /** Percent of the label's size on screen (100 % is 96 DPI). */
  scale: number;
  /** Keep see-through parts see-through (rounded corners, no background) instead of drawing on white. */
  transparent: boolean;
}

export const MIN_GIF_SCALE = 10;
export const MAX_GIF_SCALE = 400;
export const DEFAULT_GIF_SETTINGS: GifSettings = { scale: 100, transparent: false };

/** A side past this is more than a GIF is good for, and frames this large are slow to draw. */
export const MAX_GIF_PX = 4096;

export const sanitizeGifSettings = (v: unknown): GifSettings => {
  const raw = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof GifSettings, unknown>>;
  const scale = typeof raw.scale === "number" && Number.isFinite(raw.scale) ? raw.scale : DEFAULT_GIF_SETTINGS.scale;
  return { scale: Math.min(MAX_GIF_SCALE, Math.max(MIN_GIF_SCALE, Math.round(scale))), transparent: raw.transparent === true };
};

/** The GIF's size in pixels. */
export const gifSize = (design: Pick<LabelDesign, "width" | "height">, scale: number): { width: number; height: number } => {
  const k = pxPerMmAt(scaleToDpi(scale));
  return { width: Math.max(1, Math.round(design.width * k)), height: Math.max(1, Math.round(design.height * k)) };
};

/** Why this can't be exported, or null when it can. */
export const gifProblem = (design: LabelDesign, settings: GifSettings): string | null => {
  if (!framesOf(design).length) return tr("animation.export.thisDesignHasNoFramesYet");
  const { width, height } = gifSize(design, settings.scale);
  if (width <= MAX_GIF_PX && height <= MAX_GIF_PX && width * height <= MAX_AREA_PX) return null;
  const fit = Math.floor((MAX_GIF_PX / Math.max(design.width, design.height) / pxPerMmAt(SCREEN_DPI)) * 100);
  return tr("animation.export.atScaleEachFrameWouldBe", { scale: settings.scale, width, height, maxGifPx: MAX_GIF_PX, minGifScale: Math.max(MIN_GIF_SCALE, fit) });
};

/** Something the user can act on: shown as it is. */
export class GifExportError extends Error {}

const gifName = (designName: string) => `${designName.replace(/[^\w\- ]+/g, "").trim() || "label"}.gif`;

/** One picture of the file: a frame, or a run of frames that look the same, shown for the sum of their delays. */
interface Shot {
  frame: AnimationFrame;
  delay: number;
}

/** The frames as the file needs them: neighbours that look alike are one picture, shown longer. */
export const gifShots = (design: LabelDesign): Shot[] => {
  const shots: Shot[] = [];
  let lastLook = "";
  for (const frame of framesOf(design)) {
    const look = frameLook(design, frame);
    const last = shots[shots.length - 1];
    // Only while the file can still hold the longer delay (655 s).
    if (last && look === lastLook && gifDelay(last.delay + frame.delay) * 10 === last.delay + frame.delay) last.delay += frame.delay;
    else shots.push({ frame, delay: frame.delay });
    lastLook = look;
  }
  return shots;
};

export interface GifResult {
  blob: Blob;
  filename: string;
  width: number;
  height: number;
  /** Frames in the animation. */
  frames: number;
  /** Pictures in the file: fewer where neighbouring frames look the same. */
  pictures: number;
}

export interface GifExportOptions {
  signal?: AbortSignal;
  /** 0…1 over the whole export. */
  onProgress?: (fraction: number) => void;
  /** Draws the design as pixels (tests supply their own; there is no canvas there). */
  rasterize?: (design: LabelDesign, opts: { width: number; height: number; number: number }) => Promise<Pixels | null>;
  /** Frames being encoded, or waiting to be, at once: what bounds the memory in use. */
  inFlight?: number;
}

const draw = async (design: LabelDesign, opts: { width: number; height: number; number: number }): Promise<Pixels | null> => {
  // Filtered smart objects are pictures of their own: they have to exist first.
  await ensureSmartRenders(design, opts.number);
  return rasterizeDesign(design, opts);
};

/** One picture of a GIF: a design as it is to be drawn, and how long it shows (ms). */
export interface GifShot {
  design: LabelDesign;
  delay: number;
}

/**
 * Draw and encode pictures as one animated GIF: each rasterised here, then
 * quantised and compressed on the job pool, a few at a time. Rejects with an
 * AbortError when `signal` aborts.
 */
export const encodeGifShots = async (
  shots: GifShot[],
  { width, height, number, transparent, loop }: { width: number; height: number; number: number; transparent: boolean; loop: number },
  options: GifExportOptions = {}
): Promise<Blob> => {
  const { signal, onProgress, rasterize = draw, inFlight = 3 } = options;
  const check = () => {
    if (signal?.aborted) throw new JobCancelled(tr("animation.export.exportCancelled"));
  };

  // As for printing: text drawn before its font loads wraps differently.
  if (shots.length) await waitForDesignFonts(shots[0].design);
  check();

  // Stopping, or one frame failing, stops the frames still being encoded.
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  signal?.addEventListener("abort", onAbort);

  const blocks: Uint8Array[] = new Array(shots.length);
  const running = new Set<Promise<void>>();
  /** How far each picture has got: half for drawing it, half for encoding. */
  const done = new Float64Array(shots.length);
  const report = () => onProgress?.(done.reduce((sum, f) => sum + f, 0) / shots.length);
  let failure: unknown = null;

  try {
    report();
    for (let i = 0; i < shots.length && !failure; i += 1) {
      check();
      const img = await rasterize(shots[i].design, { width, height, number });
      check();
      if (failure) break;
      if (!img) throw new GifExportError(tr("animation.export.thisBrowserCouldNotDrawThe"));
      done[i] = 0.5;
      report();
      const job: Promise<void> = runJob(
        "gifFrame",
        { img, delay: shots[i].delay, transparent: transparent },
        {
          signal: stop.signal,
          transfer: [img.data.buffer as ArrayBuffer],
          onProgress: (f) => {
            done[i] = 0.5 + f / 2;
            report();
          },
        }
      )
        .then(
          (out) => {
            blocks[i] = out.data;
            done[i] = 1;
            report();
          },
          (error: unknown) => {
            failure ??= error;
            stop.abort();
          }
        )
        .finally(() => running.delete(job));
      running.add(job);
      // Hold the next frame back while the workers have enough to do.
      if (running.size >= Math.max(1, inFlight)) await Promise.race(running);
    }
    await Promise.all(running);
    check();
    if (failure) throw failure;
  } catch (error) {
    stop.abort();
    await Promise.all(running);
    throw error;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }

  return new Blob([gifHeader(width, height, loop), ...blocks, GIF_TRAILER] as BlobPart[], { type: "image/gif" });
};

/**
 * Export `design`'s animation. `number` is the serial number the labels
 * show. Rejects with an AbortError when `signal` aborts, and with a
 * `GifExportError` for what the user can do something about.
 */
export const exportGif = async (design: LabelDesign, number: number, settings: GifSettings, options: GifExportOptions = {}): Promise<GifResult> => {
  const problem = gifProblem(design, settings);
  if (problem) throw new GifExportError(problem);
  const anim = framesOf(design);
  const shots = gifShots(design);
  const { width, height } = gifSize(design, settings.scale);
  const blob = await encodeGifShots(
    shots.map((s) => ({ design: applyFrame(design, s.frame), delay: s.delay })),
    { width, height, number, transparent: settings.transparent, loop: design.animation?.loop ?? 0 },
    options
  );
  return { blob, filename: gifName(design.name), width, height, frames: anim.length, pictures: shots.length };
};
