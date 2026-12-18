/**
 * Exporting a design's motion as a file: an animated GIF (through the same
 * encoder as the frame animation) or a WebM video.
 *
 * A video is recorded, not encoded: each frame is drawn to a canvas whose
 * picture a MediaRecorder is capturing. Drawing a frame takes longer than
 * showing it, so the recorder is paused while each one is drawn and runs
 * only for the frame's own length — the file plays at the motion's speed
 * however long the drawing took. It is as fast as the motion is long.
 */
import type { LabelDesign } from "../../types";
import type { GifExportOptions, GifShot } from "../animation/export";
import { MAX_GIF_PX, encodeGifShots, gifSize } from "../animation/export";
import type { Pixels } from "../filters/noise";
import { JobCancelled } from "../jobs";
import { waitForDesignFonts } from "../fontLoader";
import { ensureSmartRenders, rasterizeDesign } from "../smartRender";
import { tr } from "../../i18n";
import { frameCount, frameMs, motionOf, poseAt } from "./motion";

export type MotionFormat = "video" | "gif";

export interface MotionExportSettings {
  format: MotionFormat;
  /** Percent of the design's size on screen (96 DPI). */
  scale: number;
  /** Frames a second in a GIF: its delays are whole hundredths of a second, so only some rates are exact. */
  gifFps: number;
}

/** GIF rates whose frame time is a whole number of hundredths of a second. */
export const GIF_FPS = [10, 20, 25, 50];
export const DEFAULT_MOTION_EXPORT: MotionExportSettings = { format: "video", scale: 100, gifFps: 20 };

export class MotionExportError extends Error {}

const fileBase = (name: string) => name.replace(/[^\w\- ]+/g, "").trim() || "motion";

/**
 * The motion as pictures at `fps`: one per frame, with stretches where
 * nothing moves folded into a single picture shown for longer.
 */
export const motionShots = (design: LabelDesign, fps: number): GifShot[] => {
  const motion = motionOf(design);
  const f = frameMs(fps);
  const n = frameCount({ duration: motion.duration, fps });
  const shots: GifShot[] = [];
  for (let i = 0; i < n; i += 1) {
    const posed = poseAt(design, i * f);
    const last = shots[shots.length - 1];
    // Posing keeps every layer that did not change the very same object.
    const same = last && last.design.elements.length === posed.elements.length && last.design.elements.every((e, k) => e === posed.elements[k]);
    // A GIF holds a delay of 655 s at most; far short of that, to be safe with every player.
    if (same && last.delay + f <= 60_000) last.delay += f;
    else shots.push({ design: posed, delay: f });
  }
  return shots;
};

export interface MotionExportResult {
  blob: Blob;
  filename: string;
  width: number;
  height: number;
  frames: number;
}

export const exportMotionGif = async (design: LabelDesign, number: number, settings: MotionExportSettings, options: GifExportOptions = {}): Promise<MotionExportResult> => {
  const { width, height } = gifSize(design, settings.scale);
  if (width > MAX_GIF_PX || height > MAX_GIF_PX) throw new MotionExportError(tr("motion.export.tooLarge", { max: MAX_GIF_PX }));
  const shots = motionShots(design, settings.gifFps);
  const loop = (motionOf(design).loop ?? true) ? 0 : 1;
  const blob = await encodeGifShots(shots, { width, height, number, transparent: false, loop }, options);
  return { blob, filename: `${fileBase(design.name)}.gif`, width, height, frames: frameCount({ duration: motionOf(design).duration, fps: settings.gifFps }) };
};

/* -------------------------------------------------------------------------
 * Video
 * ---------------------------------------------------------------------- */

const VIDEO_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];

/** The video type this browser can record, or null when it can record none. */
export const videoType = (): string | null => {
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement === "undefined" || !("captureStream" in HTMLCanvasElement.prototype)) return null;
  return VIDEO_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface VideoExportOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  rasterize?: (design: LabelDesign, opts: { width: number; height: number; number: number }) => Promise<Pixels | null>;
}

const draw = async (design: LabelDesign, opts: { width: number; height: number; number: number }): Promise<Pixels | null> => {
  await ensureSmartRenders(design, opts.number);
  return rasterizeDesign(design, opts);
};

export const exportMotionVideo = async (design: LabelDesign, number: number, settings: MotionExportSettings, options: VideoExportOptions = {}): Promise<MotionExportResult> => {
  const { signal, onProgress, rasterize = draw } = options;
  const type = videoType();
  if (!type) throw new MotionExportError(tr("motion.export.noVideoHere"));
  const motion = motionOf(design);
  const size = gifSize(design, settings.scale);
  // Video codecs want even sizes.
  const width = Math.max(2, size.width - (size.width % 2));
  const height = Math.max(2, size.height - (size.height % 2));
  if (width > MAX_GIF_PX || height > MAX_GIF_PX) throw new MotionExportError(tr("motion.export.tooLarge", { max: MAX_GIF_PX }));
  const check = () => {
    if (signal?.aborted) throw new JobCancelled(tr("animation.export.exportCancelled"));
  };

  await waitForDesignFonts(design);
  check();

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const scratch = document.createElement("canvas");
  scratch.width = width;
  scratch.height = height;
  const sctx = scratch.getContext("2d");
  if (!ctx || !sctx) throw new MotionExportError(tr("motion.export.noVideoHere"));

  // No frames of its own accord: one each time a frame is drawn.
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: Math.min(24_000_000, Math.max(1_500_000, width * height * 6)) });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  const f = frameMs(motion.fps);
  const frames = frameCount(motion);
  let last: LabelDesign | null = null;
  try {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    recorder.start();
    recorder.pause();
    for (let i = 0; i < frames; i += 1) {
      check();
      const posed = poseAt(design, i * f);
      // A frame like the one before it is already on the canvas.
      const same = last && last.elements.length === posed.elements.length && last.elements.every((e, k) => e === posed.elements[k]);
      if (!same) {
        const px = await rasterize(posed, { width, height, number });
        check();
        if (!px) throw new MotionExportError(tr("animation.export.thisBrowserCouldNotDrawThe"));
        sctx.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0);
        // A video has no transparency: the picture goes on white.
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(scratch, 0, 0, width, height);
        last = posed;
      }
      recorder.resume();
      track.requestFrame?.();
      await sleep(f);
      recorder.pause();
      onProgress?.((i + 1) / frames);
    }
    recorder.resume();
    recorder.stop();
    await stopped;
  } catch (error) {
    if (recorder.state !== "inactive") recorder.stop();
    throw error;
  } finally {
    for (const t of stream.getTracks()) t.stop();
  }
  check();
  const ext = type.startsWith("video/mp4") ? "mp4" : "webm";
  return { blob: new Blob(chunks, { type: type.split(";")[0] }), filename: `${fileBase(design.name)}.${ext}`, width, height, frames };
};
