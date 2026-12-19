/**
 * The pixel jobs themselves: what a pool worker runs. Pure — no document, no
 * React — so the worker imports it as it is, and so does the main thread
 * where there is no worker to give the job to (tests, very old engines).
 *
 * This file is what pulls in every filter engine: nothing on the editor's
 * start-up path may import it directly (see pool.ts, which loads it on demand).
 */
import type { StackEntry } from "../filters";
import type { Pixels } from "../filters/noise";
import { padGray, padPixels } from "../filters/blur";
import { maskMix } from "../filters/blend";
import { applyFilterStackSteps, prepareFilterStack } from "../filters/stack";
import { contentAwareFill } from "../fill/contentAware";
import type { ContentAwareInput } from "../fill/contentAware";
import { cropRgba } from "../selection/pixels";
import { CODEC_UNAVAILABLE } from "./cancel";
import { decodeGray, decodeRgba, encodePng, openPicture, picturePixels, pixelsPicture, writePicture } from "./codec";
import type { ResizeSettings } from "../batch/size";
import { targetSize } from "../batch/size";
import { enterSpan, withProgress, withProgressAsync } from "./progress";
import { encodeGifFrame } from "../animation/gif";
import { resample } from "../imageSize/resample";
import type { ResampleMethod } from "../imageSize/resample";
import type { Planes } from "../contentAwareScale/carve";
import { ContentAwareScaler } from "../contentAwareScale/carve";
import type { StitchRequest, StitchResult } from "../panorama";
import { stitch } from "../panorama";
import type { StackRequest, StackResult } from "../focusStack";
import { stack } from "../focusStack";
import { combine } from "../graph/combine";
import type { CombineRequest } from "../graph/combine";
import { traceImage } from "../trace/trace";
import type { TraceResult, TraceSettings } from "../trace/trace";
import { tr } from "../../i18n";

/** What a running job is given. */
export interface TaskContext {
  /** Tell the editor how far along the job is (0…1). */
  progress: (fraction: number) => void;
  /** Pause so a cancellation can arrive; throws `JobCancelled` if one has. */
  checkpoint: () => Promise<void>;
}

/**
 * Filter a picture from start to finish: open it, give it room, run the
 * stack through the mask, trim the room back, and compress the result.
 */
export interface RenderRequest {
  /** The picture, as pixels… */
  img?: Pixels;
  /** …or as a file to decode here (at `width` × `height`, or its natural size). */
  src?: string;
  width?: number;
  height?: number;
  /** Transparent pixels to add on every side before filtering, for blurs and warps to spread into. */
  grow?: number;
  stack: StackEntry[];
  /** Where the filters show (255) and don't (0): one byte per pixel of the picture before `grow`. */
  mask?: Uint8ClampedArray | null;
  /** …or the mask as a picture to decode here, stretched to the picture's size. */
  maskSrc?: string;
  /** Buffer pixels per document pixel. */
  pxScale: number;
  /** Transparent margin (px per side) the picture already carries. */
  pad?: number;
  /** After filtering, cut the room added by `grow` back to what was drawn on. */
  trim?: boolean;
  /**
   * A stack run in several passes (one with an extension's filter in it, see
   * lib/extensions/pipeline) — this is a later one. The picture already has
   * this much room from the first pass: none is added, `mask` is the size of
   * the picture without it, and `trim` cuts it back.
   */
  grown?: number;
  /** With `grown`: the picture as the first pass left it — what shows where the mask keeps the filters out. */
  before?: Pixels;
  /** Answer with a PNG data URL rather than pixels, where this engine can make one. */
  encode?: boolean;
}

export interface RenderResult {
  /** The result as pixels — absent when it was encoded. */
  img?: Pixels;
  /** The result as a PNG data URL (`encode`). */
  url?: string;
  width: number;
  height: number;
  /** How much of the room added by `grow` is left on each side (all of it unless trimmed). */
  margins: { left: number; top: number; right: number; bottom: number };
}

/**
 * A picture that was given `pad` px of room on every side, cut back to the
 * layer's own box plus whatever of the room is drawn on.
 */
export const trimGrowth = (out: Pixels, pad: number) => {
  const { width: W, height: H, data } = out;
  let x0 = pad;
  let y0 = pad;
  let x1 = W - pad;
  let y1 = H - pad;
  for (let y = 0; y < H; y += 1) {
    const inside = y >= y0 && y < y1;
    for (let x = 0; x < W; x += 1) {
      // Inside the box found so far there is nothing to learn.
      if (inside && x === x0) x = x1;
      if (x >= W) break;
      if (data[(y * W + x) * 4 + 3] === 0) continue;
      if (x < x0) x0 = x;
      if (x >= x1) x1 = x + 1;
      if (y < y0) y0 = y;
      if (y >= y1) y1 = y + 1;
    }
  }
  return {
    img: x0 === 0 && y0 === 0 && x1 === W && y1 === H ? out : cropRgba(out, x0, y0, x1, y1),
    left: pad - x0,
    top: pad - y0,
    right: x1 - (W - pad),
    bottom: y1 - (H - pad),
  };
};

/** Shares of a render's progress bar: opening the picture, the filters, compressing the result. */
const DECODE = 0.06;
const ENCODE = 0.12;

const render = async (req: RenderRequest, ctx: TaskContext): Promise<RenderResult> =>
  withProgressAsync(ctx.progress, async () => {
    const decodes = !!req.src || !!req.maskSrc;
    const filtersFrom = decodes ? DECODE : 0;
    const filtersTo = req.encode ? 1 - ENCODE : 1;

    let img = req.img ?? null;
    if (!img && req.src) {
      img = await decodeRgba(req.src, req.width, req.height);
      if (!img) throw new Error(CODEC_UNAVAILABLE);
    }
    if (!img) throw new Error(tr("jobs.tasks.nothingToFilter"));
    const grown = Math.max(0, Math.round(req.grown ?? 0));
    // The mask is the size of the picture itself, without the room around it.
    const inner = { width: img.width - 2 * grown, height: img.height - 2 * grown };
    let mask = req.mask ?? null;
    if (!mask && req.maskSrc) {
      mask = await decodeGray(req.maskSrc, inner.width, inner.height);
      if (!mask) throw new Error(CODEC_UNAVAILABLE);
    }
    await ctx.checkpoint();

    const grow = grown ? 0 : Math.max(0, Math.round(req.grow ?? 0));
    const room = grow || grown;
    const pad = (req.pad ?? 0) + grow;
    const padded = padPixels(img, grow);
    const paddedMask = mask && room ? padGray(mask, inner.width, inner.height, room) : mask;
    // In a later pass the mask mixes with the picture as it was before any pass, not with what this one was handed.
    const before = req.before ?? null;

    // Pictures pasted into Vanishing Point are decoded first; everything else runs at once.
    await prepareFilterStack(req.stack);
    const leave = enterSpan(filtersFrom, filtersTo);
    let out: Pixels;
    try {
      out = await applyFilterStackSteps(padded, req.stack, before ? null : paddedMask, req.pxScale, pad, ctx.checkpoint);
      if (before && paddedMask && paddedMask.length === out.width * out.height && before.data.length === out.data.length) out = maskMix(before, out, paddedMask);
    } finally {
      leave();
    }
    await ctx.checkpoint();

    let margins = { left: room, top: room, right: room, bottom: room };
    if (req.trim && room) {
      const t = trimGrowth(out, room);
      out = t.img;
      margins = { left: t.left, top: t.top, right: t.right, bottom: t.bottom };
    }
    const size = { width: out.width, height: out.height, margins };
    if (req.encode) {
      const url = await encodePng(out);
      if (url) return { url, ...size };
    }
    // Never hand back the caller's own buffer where it would be transferred away from them.
    return { img: out, ...size };
  });

const contentAware = async (input: ContentAwareInput, ctx: TaskContext): Promise<Pixels> => withProgress(ctx.progress, () => contentAwareFill(input));

const decode = async (req: { src: string; width?: number; height?: number }): Promise<Pixels | null> => decodeRgba(req.src, req.width, req.height);

const encode = async (img: Pixels): Promise<string | null> => encodePng(img);

/**
 * Batch processing: one picture file opened, resized and written in another
 * format, start to finish, without the main thread touching a pixel.
 */
export interface ConvertRequest {
  file: Blob;
  resize: ResizeSettings;
  mime: string;
  /** 0…1, for the lossy formats. */
  quality: number;
  /** Draw on white first: the format has no transparency. */
  opaque: boolean;
  /** Filters to run on the picture, at its own size, before it is resized: an action that is nothing but filters. */
  stack?: StackEntry[];
}

export interface ConvertResult {
  blob: Blob;
  width: number;
  height: number;
}

/** Null where this engine can't do it (no OffscreenCanvas, or a picture — an SVG — only a document can open). */
const convert = async (req: ConvertRequest, ctx: TaskContext): Promise<ConvertResult | null> => {
  const picture = await openPicture(req.file);
  if (!picture) return null;
  let source = picture;
  try {
    await ctx.checkpoint();
    if (req.stack?.length) {
      const pixels = picturePixels(picture);
      if (!pixels) return null;
      await prepareFilterStack(req.stack);
      // One picture pixel is one document pixel: a filter's "2 px" is two of the picture's own.
      const filtered = await withProgressAsync(ctx.progress, () => applyFilterStackSteps(pixels, req.stack as StackEntry[], null, 1, 0, ctx.checkpoint));
      const drawn = pixelsPicture(filtered);
      if (!drawn) return null;
      source = drawn;
      await ctx.checkpoint();
    }
    const size = targetSize(source, req.resize);
    const blob = await writePicture(source, size.width, size.height, req.mime, req.quality, req.opaque);
    return blob ? { blob, ...size } : null;
  } finally {
    picture.close();
  }
};

/**
 * Animated GIF export: one frame's pixels fitted into 256 colours and
 * compressed, as its finished part of the file. Frames don't depend on each
 * other, so several are encoded at once on separate workers.
 */
export interface GifFrameRequest {
  img: Pixels;
  /** How long the frame shows, ms. */
  delay: number;
  /** Leave see-through pixels see-through, rather than drawing the frame on white. */
  transparent: boolean;
}

const gifFrame = async (req: GifFrameRequest, ctx: TaskContext): Promise<{ data: Uint8Array }> => {
  await ctx.checkpoint();
  return { data: withProgress(ctx.progress, () => encodeGifFrame(req.img, req.delay, req.transparent)) };
};

/** Image Size: a layer's pixels to a new pixel count, with the chosen filter. */
export interface ResampleRequest {
  img: Pixels;
  width: number;
  height: number;
  method: ResampleMethod;
}

const resampleTask = async (req: ResampleRequest, ctx: TaskContext): Promise<Pixels> => {
  await ctx.checkpoint();
  return withProgress(ctx.progress, () => resample(req.img, req.width, req.height, req.method));
};

/** Content-Aware Scale: a layer's pixels (and mask) carved to a new size. */
export interface ContentAwareScaleRequest {
  planes: Planes;
  width: number;
  height: number;
  /** 0…1: how much of the change is content-aware. */
  amount: number;
  skin: boolean;
}

export interface ContentAwareScaleResult {
  img: Pixels;
  /** The layer mask through the same seams, when one went in. */
  mask: Uint8ClampedArray | null;
}

const contentAwareScale = async (req: ContentAwareScaleRequest, ctx: TaskContext): Promise<ContentAwareScaleResult> => {
  await ctx.checkpoint();
  return withProgress(ctx.progress, () => {
    const out = new ContentAwareScaler(req.planes, req.skin).resize(req.width, req.height, req.amount);
    return { img: { width: out.width, height: out.height, data: out.data }, mask: out.extra };
  });
};

/** A filter graph's blend and mask nodes: two pictures made one. */
const combineTask = async (req: CombineRequest, ctx: TaskContext): Promise<Pixels> => {
  await ctx.checkpoint();
  return combine(req);
};

/** Image Trace: a picture's pixels as vector shapes (see lib/trace). */
export interface TraceRequest {
  img: Pixels;
  settings: TraceSettings;
}

const traceTask = async (req: TraceRequest, ctx: TaskContext): Promise<TraceResult> => {
  await ctx.checkpoint();
  return traceImage(req.img, req.settings);
};

/** Photomerge: overlapping photos as one panorama, a layer per photo with a mask (see lib/panorama). */
const panoramaTask = async (req: StitchRequest, ctx: TaskContext): Promise<StitchResult> =>
  withProgressAsync(ctx.progress, () => stitch(req, ctx.checkpoint));

/** Focus stacking: frames focused at different depths as one sharp picture, a masked layer per frame (see lib/focusStack). */
const focusStackTask = async (req: StackRequest, ctx: TaskContext): Promise<StackResult> =>
  withProgressAsync(ctx.progress, () => stack(req, ctx.checkpoint));

/** Every kind of job, with what goes in and what comes out. */
export interface Jobs {
  render: { in: RenderRequest; out: RenderResult };
  combine: { in: CombineRequest; out: Pixels };
  trace: { in: TraceRequest; out: TraceResult };
  contentAware: { in: ContentAwareInput; out: Pixels };
  decode: { in: { src: string; width?: number; height?: number }; out: Pixels | null };
  encode: { in: Pixels; out: string | null };
  convert: { in: ConvertRequest; out: ConvertResult | null };
  gifFrame: { in: GifFrameRequest; out: { data: Uint8Array } };
  resample: { in: ResampleRequest; out: Pixels };
  contentAwareScale: { in: ContentAwareScaleRequest; out: ContentAwareScaleResult };
  panorama: { in: StitchRequest; out: StitchResult };
  focusStack: { in: StackRequest; out: StackResult };
}

export type JobKind = keyof Jobs;

export const tasks: { [K in JobKind]: (payload: Jobs[K]["in"], ctx: TaskContext) => Promise<Jobs[K]["out"]> } = {
  render,
  contentAware,
  decode,
  encode,
  convert,
  gifFrame,
  resample: resampleTask,
  contentAwareScale,
  combine: combineTask,
  trace: traceTask,
  panorama: panoramaTask,
  focusStack: focusStackTask,
};

/** The buffers in a job's answer, to hand over rather than copy. */
export const buffersOf = (result: unknown): ArrayBuffer[] => {
  const out: ArrayBuffer[] = [];
  const add = (v: unknown) => {
    const buf = (v as { data?: { buffer?: unknown } } | null | undefined)?.data?.buffer;
    if (buf instanceof ArrayBuffer && !out.includes(buf)) out.push(buf);
  };
  add(result);
  add((result as { img?: unknown } | null | undefined)?.img);
  // A mask beside the picture (Content-Aware Scale).
  add({ data: (result as { mask?: unknown } | null | undefined)?.mask });
  // A panorama's layers, and their masks.
  const layers = (result as { layers?: unknown } | null | undefined)?.layers;
  if (Array.isArray(layers)) {
    for (const layer of layers as { img?: unknown; mask?: unknown }[]) {
      add(layer?.img);
      add(layer?.mask);
    }
  }
  return out;
};
