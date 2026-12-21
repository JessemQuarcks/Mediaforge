/**
 * Edit ▸ Sky Replacement…, from start to finish as the editor runs it:
 *
 *  1. the photo read small, and its sky found — by the AI server's
 *     "select by description" model where one is running, otherwise by the
 *     built-in finder (lib/sky/detect);
 *  2. a sky chosen — a built-in one, or a picture of the user's own, whose
 *     horizon is found the same way — fitted so the horizons meet, and the
 *     foreground's light matched to it (lib/sky/match), all previewed small;
 *  3. on OK, the mask made again at the layer mask's full size, guided by
 *     the photo at that size, and everything handed over as layers
 *     (lib/sky/place).
 */
import type { LabelDesign, LabelElement } from "../../types";
import type { Gray, Rgba } from "../panorama/features";
import type { AiApi } from "../ai/useAi";
import { SKY_PROMPT } from "../selection/useSelection";
import { decodeToGray, encodePhoto, rgbaToCanvas } from "../selection/pixels";
import { encodePng } from "../jobs/render";
import { greyPng } from "../panorama/sources";
import { intersectPixels, maskPixelSize } from "../masks";
import { designResolution } from "../raster";
import { tr } from "../../i18n";
import { ANALYSIS_PX, bytesFromGray, detectSky, flipGray, flipRgba, grayFromBytes, refineMask, resizeGray, shapeEdge, skyLine } from "./detect";
import type { SkyLine } from "./detect";
import type { SkyPresetId } from "./library";
import { PRESET_ASPECT, PRESET_HORIZON, SKY_PRESETS, renderSky } from "./library";
import type { LightingMatch } from "./match";
import type { SkyFit, SkyReplacement, SkyShape } from "./place";
import { lineInBox, photoGeometry, skyFrame } from "./place";
import { loadPhotoFrame, loadPicture } from "./load";

export type PhotoLayer = Extract<LabelElement, { type: "image" | "raster" }>;

/** The photo is read at this size for finding the sky and for the preview. */
export const PREVIEW_PX = 480;

/** Built-in skies are painted for the layer at the document's resolution, at most this wide (16:10). */
export const PRESET_MAX_PX = 1600;

export type SkySource = { kind: "preset"; id: SkyPresetId; seed: number } | { kind: "file"; name: string; src: string };

export const sourceKey = (s: SkySource) => (s.kind === "preset" ? `preset:${s.id}:${s.seed}` : `file:${s.name}:${s.src.length}`);

/** A sky ready to fit: small pixels for the preview, and its shape. */
export interface LoadedSky {
  source: SkySource;
  name: string;
  preview: Rgba;
  shape: SkyShape;
}

const presetName = (id: SkyPresetId) => SKY_PRESETS.find((p) => p.id === id)?.name ?? id;

/** A sky, read for the preview. Null when a picture can't be read here. */
export const loadSky = async (source: SkySource): Promise<LoadedSky | null> => {
  if (source.kind === "preset") {
    const h = Math.round(PREVIEW_PX / PRESET_ASPECT);
    return { source, name: presetName(source.id), preview: renderSky(source.id, PREVIEW_PX, h, source.seed), shape: { aspect: PRESET_ASPECT, horizon: PRESET_HORIZON } };
  }
  const preview = await loadPicture(source.src, PREVIEW_PX);
  if (!preview) return null;
  return { source, name: source.name, preview, shape: { aspect: preview.width / preview.height, horizon: pictureHorizon(preview) } };
};

/** Where an all-sky picture's horizon is taken to be: its bottom tenth may go below the photo's. */
export const ALL_SKY_HORIZON = 0.9;

/** Mean colour (0–1) of the rows between fractions `y0` and `y1` of a picture's height. */
const bandColour = (img: Rgba, y0: number, y1: number): [number, number, number] => {
  const r0 = Math.max(0, Math.floor(y0 * img.height));
  const r1 = Math.min(img.height, Math.max(r0 + 1, Math.ceil(y1 * img.height)));
  const sum = [0, 0, 0];
  for (let y = r0; y < r1; y += 1) for (let x = 0; x < img.width; x += 1) for (let c = 0; c < 3; c += 1) sum[c] += img.data[(y * img.width + x) * 4 + c];
  const n = Math.max(1, (r1 - r0) * img.width) * 255;
  return [sum[0] / n, sum[1] / n, sum[2] / n];
};

/**
 * Where a sky picture's horizon is. A picture that is all sky (the usual
 * kind of sky photo) has none. Only a clear horizon is believed — solid sky
 * over something of another colour, darker and less blue than the sky above
 * it: mistaking a cloud edge or a gradient
 * for land would blow the sky up, while mistaking a strip of land for sky
 * only puts it behind the foreground.
 */
export const pictureHorizon = (picture: Rgba): number => {
  const found = detectSky(picture);
  if (!found.found) return ALL_SKY_HORIZON;
  const line = skyLine(found.mask);
  if (line.coverage > 0.8 || line.solid < 0.85 || line.horizon > 0.95) return ALL_SKY_HORIZON;
  const above = bandColour(picture, line.horizon - 0.06, line.horizon - 0.02);
  const below = bandColour(picture, line.horizon + 0.02, line.horizon + 0.06);
  const jump = Math.hypot(above[0] - below[0], above[1] - below[1], above[2] - below[2]);
  // Land seen against the sky is rarely brighter than the sky just above it
  // (the sky is brightest at the horizon), nor bluer: a "horizon" with a
  // sunset glow or blue sky under it is a cloud's edge or a gradient.
  const luma = (c: number[]) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  const blueness = (c: number[]) => c[2] - (c[0] + c[1]) / 2;
  const landLike = jump >= 0.12 && luma(below) <= luma(above) + 0.02 && blueness(below) <= blueness(above) + 0.02;
  return landLike ? Math.max(0.1, line.horizon) : ALL_SKY_HORIZON;
};

/** The photo as it is seen (flips applied), for finding the sky. */
export interface PhotoRead {
  /** The photo, as seen, at most PREVIEW_PX. */
  img: Rgba;
  /** Its flips: the mask is stored unflipped. */
  fx: boolean;
  fy: boolean;
}

export const readPhoto = async (photo: PhotoLayer, design: LabelDesign): Promise<PhotoRead | null> => {
  const px = await loadPhotoFrame(photo, design, PREVIEW_PX);
  if (!px) return null;
  const fx = !!photo.flipX;
  const fy = !!photo.flipY;
  return { img: flipRgba(px, fx, fy), fx, fy };
};

export type FindMethod = "ai" | "builtIn";

export interface SkyFindResult {
  /** 1 = sky, at the analysed size (as seen). */
  coarse: Gray;
  found: boolean;
  method: FindMethod;
  /** Set when the AI server was asked and failed, and the built-in finder stood in. */
  aiFailed?: boolean;
}

/** The sky in the photo: the AI server's answer where it can give one, else the built-in finder's. */
export const findSky = async (img: Rgba, ai: Pick<AiApi, "can" | "run"> | null): Promise<SkyFindResult> => {
  if (ai?.can("segment_text")) {
    try {
      const image = await encodePng(img);
      const out = await ai.run("segment_text", { image, prompt: SKY_PROMPT }, tr("sky.findingTheSky"));
      if (out.found === false) return { coarse: { width: img.width, height: img.height, data: new Float32Array(img.width * img.height) }, found: false, method: "ai" };
      const gray = await decodeToGray(out.mask, img.width, img.height);
      if (gray) return { coarse: grayFromBytes(gray, img.width, img.height), found: true, method: "ai" };
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw e;
    }
    const builtIn = detectSky(img);
    return { coarse: builtIn.mask, found: builtIn.found, method: "builtIn", aiFailed: true };
  }
  const builtIn = detectSky(img);
  return { coarse: builtIn.mask, found: builtIn.found, method: "builtIn" };
};

/** How the edge is shaped and how strongly the foreground is matched. */
export interface EdgeSettings {
  /** −100…100. */
  shift: number;
  /** 0…100. */
  fade: number;
}

/** The sky mask at the preview size, edge shaped, and where its horizon is. */
export const previewMask = (read: PhotoRead, coarse: Gray, edge: EdgeSettings): { mask: Gray; line: SkyLine } => {
  const mask = shapeEdge(refineMask(coarse, read.img), edge.shift, edge.fade);
  return { mask, line: skyLine(mask) };
};

/** The sky's frame relative to the photo's box (mm), from a sky line measured over the mask frame. */
export const frameFor = (photo: PhotoLayer, shape: SkyShape, line: SkyLine, fit: SkyFit) => {
  const { box, frame } = photoGeometry(photo);
  return skyFrame(box, shape, lineInBox(line, frame, box), fit);
};

/**
 * A painted sky as a compact data URL: WebP where the browser writes it,
 * else JPEG (a sky is opaque, and a PNG of one would be megabytes in the
 * design's storage), else — with no canvas at all — PNG.
 */
const encodeSky = async (img: Rgba): Promise<string> => {
  const canvas = rgbaToCanvas(img);
  if (canvas) {
    const webp = encodePhoto(canvas);
    if (webp.startsWith("data:image/webp")) return webp;
    try {
      const jpeg = canvas.toDataURL("image/jpeg", 0.9);
      if (jpeg.startsWith("data:image/jpeg")) return jpeg;
    } catch {
      // Fall through to PNG.
    }
  }
  return encodePng(img);
};

export interface BuildInput {
  photo: PhotoLayer;
  design: LabelDesign;
  coarse: Gray;
  edge: EdgeSettings;
  sky: LoadedSky;
  fit: SkyFit;
  match: LightingMatch;
  /** Multiply the photo's existing layer mask into the new one, rather than replacing it. */
  keepMask: boolean;
}

/** Everything the layers need, made at full size. */
export const buildReplacement = async (input: BuildInput): Promise<SkyReplacement> => {
  const { photo, design, coarse, edge, sky, fit, match, keepMask } = input;
  const { frame } = photoGeometry(photo);
  const { pxWidth, pxHeight } = maskPixelSize(frame);
  const px = await loadPhotoFrame(photo, design, Math.max(pxWidth, pxHeight));
  if (!px) throw new Error(tr("sky.couldntReadThePhoto"));
  const fx = !!photo.flipX;
  const fy = !!photo.flipY;
  const full = flipRgba(resizeRgba(px, pxWidth, pxHeight), fx, fy);
  const shaped = shapeEdge(refineMask(coarse, full), edge.shift, edge.fade);
  // The line comes from the same mask the layer gets, so the horizons meet exactly.
  const line = skyLine(resizeGray(shaped, Math.min(pxWidth, ANALYSIS_PX), Math.max(1, Math.round((Math.min(pxWidth, ANALYSIS_PX) * pxHeight) / pxWidth))));
  // Stored as seen by the layer: unflipped, white where the photo shows.
  let bytes = bytesFromGray(flipGray(shaped, fx, fy), true);
  if (keepMask && photo.mask) {
    const old = await decodeToGray(photo.mask.src, pxWidth, pxHeight);
    if (old) bytes = intersectPixels(bytes, old);
  }
  const maskSrc = await greyPng({ width: pxWidth, height: pxHeight, data: bytes });
  const skyFrameMm = frameFor(photo, sky.shape, line, fit);
  let src: string;
  if (sky.source.kind === "file") src = sky.source.src;
  else {
    // As sharp as it will print, and no more.
    const width = Math.round(Math.min(PRESET_MAX_PX, Math.max(256, (skyFrameMm.width * designResolution(design)) / 25.4)));
    src = await encodeSky(renderSky(sky.source.id, width, Math.round(width / PRESET_ASPECT), sky.source.seed));
  }
  return {
    photoId: photo.id,
    mask: { src: maskSrc, pxWidth, pxHeight },
    sky: { src, name: tr("sky.layerName", { name: sky.name }), frame: skyFrameMm, flip: fit.flip },
    match,
    names: { colour: tr("sky.foregroundColour"), lighting: tr("sky.foregroundLighting") },
  };
};

/** A picture resampled (bilinear) to exactly `width` × `height`. */
export const resizeRgba = (img: Rgba, width: number, height: number): Rgba => {
  if (img.width === width && img.height === height) return img;
  const out = new Uint8ClampedArray(width * height * 4);
  const sx = img.width / width;
  const sy = img.height / height;
  for (let y = 0; y < height; y += 1) {
    const fy = Math.min(img.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(img.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.min(img.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(img.width - 1, x0 + 1);
      const tx = fx - x0;
      for (let c = 0; c < 4; c += 1) {
        const a = img.data[(y0 * img.width + x0) * 4 + c] * (1 - tx) + img.data[(y0 * img.width + x1) * 4 + c] * tx;
        const b = img.data[(y1 * img.width + x0) * 4 + c] * (1 - tx) + img.data[(y1 * img.width + x1) * 4 + c] * tx;
        out[(y * width + x) * 4 + c] = a * (1 - ty) + b * ty;
      }
    }
  }
  return { width, height, data: out };
};
