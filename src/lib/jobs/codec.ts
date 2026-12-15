/**
 * Reading and writing pictures without a document: OffscreenCanvas and
 * createImageBitmap, which a Web Worker has. Decoding a large layer and —
 * far slower — compressing the filtered result as a PNG used to happen on the
 * main thread either side of the worker's filter run; here they happen in
 * the worker too, so the editor never waits on them.
 *
 * Every function answers null where the engine lacks the pieces (older
 * Safari, tests): the caller then does the same work with a <canvas>.
 */
import type { Pixels } from "../filters/noise";
import { tr } from "../../i18n";

interface Bitmap {
  width: number;
  height: number;
  close?: () => void;
}
interface Ctx2d {
  imageSmoothingQuality?: string;
  fillStyle?: string;
  fillRect?: (x: number, y: number, w: number, h: number) => void;
  drawImage: (b: Bitmap, x: number, y: number, w: number, h: number) => void;
  getImageData: (x: number, y: number, w: number, h: number) => { data: Uint8ClampedArray };
  putImageData: (d: unknown, x: number, y: number) => void;
}
interface Offscreen {
  getContext: (kind: "2d", opts?: { willReadFrequently?: boolean }) => Ctx2d | null;
  convertToBlob?: (opts?: { type?: string; quality?: number }) => Promise<Blob>;
}

const g = globalThis as unknown as {
  createImageBitmap?: (b: Blob, opts?: { imageOrientation?: string }) => Promise<Bitmap>;
  OffscreenCanvas?: new (w: number, h: number) => Offscreen;
  ImageData?: new (data: Uint8ClampedArray, w: number, h: number) => unknown;
  fetch?: (u: string) => Promise<{ ok?: boolean; blob: () => Promise<Blob> }>;
  FileReaderSync?: new () => { readAsDataURL: (b: Blob) => string };
  FileReader?: new () => { result: unknown; onload: (() => void) | null; onerror: (() => void) | null; readAsDataURL: (b: Blob) => void };
};

/** Can pictures be decoded and encoded here without a document? */
export const hasOffscreenCodec = (): boolean =>
  typeof g.OffscreenCanvas === "function" && typeof g.createImageBitmap === "function" && typeof g.fetch === "function" && typeof g.ImageData === "function";

/**
 * Pictures a worker can open: the ones stored in the design itself (data:
 * URLs) and local blobs. Anything remote needs the page's own CORS handling,
 * and browsers don't rasterise SVG outside a document.
 */
export const decodableOffThread = (src: string): boolean => /^(data:image\/|blob:)/i.test(src) && !/^data:image\/svg/i.test(src);

/** Decode a picture to RGBA at its natural size, or stretched to `width` × `height`. */
export const decodeRgba = async (src: string, width?: number, height?: number): Promise<Pixels | null> => {
  if (!hasOffscreenCodec() || !decodableOffThread(src)) return null;
  const { createImageBitmap, OffscreenCanvas, fetch } = g as Required<typeof g>;
  try {
    const blob = await (await fetch(src)).blob();
    // As an <img> shows it: turned the way its EXIF data says.
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    try {
      const w = Math.max(1, Math.round(width ?? bitmap.width));
      const h = Math.max(1, Math.round(height ?? bitmap.height));
      if (!bitmap.width || !bitmap.height) return null;
      const ctx = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      // Stretched or shrunk, resample as a page draws an <img> (Chromium uses its mip-mapped filter for
      // those, and its plainer one for a bitmap unless told otherwise) — so both paths give the same pixels.
      if (w !== bitmap.width || h !== bitmap.height) ctx.imageSmoothingQuality = "medium";
      ctx.drawImage(bitmap, 0, 0, w, h);
      return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
    } finally {
      bitmap.close?.();
    }
  } catch {
    return null;
  }
};

/** One channel from RGBA: opaque greys carry the value in colour, an alpha-only mask carries it in alpha. */
export const rgbaToGray = (rgba: Pixels): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(rgba.width * rgba.height);
  const d = rgba.data;
  let alphaVaries = false;
  for (let i = 0; i < out.length; i += 1) {
    if (d[i * 4 + 3] !== 255) {
      alphaVaries = true;
      break;
    }
  }
  for (let i = 0; i < out.length; i += 1) {
    const lum = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
    out[i] = alphaVaries ? Math.round((lum * d[i * 4 + 3]) / 255) : lum;
  }
  return out;
};

/** A mask picture as one channel, `width` × `height`. */
export const decodeGray = async (src: string, width: number, height: number): Promise<Uint8ClampedArray | null> => {
  const rgba = await decodeRgba(src, width, height);
  return rgba ? rgbaToGray(rgba) : null;
};

const blobToDataUrl = (blob: Blob): Promise<string | null> => {
  // Workers can read a blob in one go; a page has to wait for the reader.
  if (g.FileReaderSync) {
    try {
      return Promise.resolve(new g.FileReaderSync().readAsDataURL(blob));
    } catch {
      return Promise.resolve(null);
    }
  }
  const Reader = g.FileReader;
  if (!Reader) return Promise.resolve(null);
  return new Promise((resolve) => {
    const reader = new Reader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
};

/** RGBA pixels as a compressed PNG data URL. */
export const encodePng = async (img: Pixels): Promise<string | null> => {
  if (!hasOffscreenCodec() || !img.width || !img.height) return null;
  const { OffscreenCanvas, ImageData } = g as Required<typeof g>;
  try {
    const canvas = new OffscreenCanvas(img.width, img.height);
    const ctx = canvas.getContext("2d");
    if (!ctx || !canvas.convertToBlob) return null;
    ctx.putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
    const url = await blobToDataUrl(await canvas.convertToBlob({ type: "image/png" }));
    return url && url.startsWith("data:image/png") ? url : null;
  } catch {
    return null;
  }
};

/** A picture file opened without a document, turned the way its EXIF data says. Close it when done. */
export interface OpenPicture {
  width: number;
  height: number;
  close: () => void;
  /** The engine's own handle on it. */
  bitmap: unknown;
}

/** Open a picture file (not an SVG: only a document rasterises those), or null where this engine can't. */
export const openPicture = async (file: Blob): Promise<OpenPicture | null> => {
  if (!hasOffscreenCodec() || /svg/i.test(file.type)) return null;
  try {
    const bitmap = await (g as Required<typeof g>).createImageBitmap(file, { imageOrientation: "from-image" });
    if (!bitmap.width || !bitmap.height) {
      bitmap.close?.();
      return null;
    }
    return { width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.(), bitmap };
  } catch {
    return null;
  }
};

/**
 * An opened picture drawn at `width` × `height` and compressed as `mime`.
 * Null where this engine can't; throws where it can but not in this format
 * (a browser that cannot write a format quietly writes PNG instead).
 */
export const writePicture = async (picture: OpenPicture, width: number, height: number, mime: string, quality: number, opaque: boolean): Promise<Blob | null> => {
  if (!hasOffscreenCodec()) return null;
  const canvas = new (g as Required<typeof g>).OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx || !canvas.convertToBlob) return null;
  if (opaque && ctx.fillRect) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(picture.bitmap as Bitmap, 0, 0, width, height);
  const blob = await canvas.convertToBlob(mime === "image/png" ? { type: mime } : { type: mime, quality });
  if (blob.type !== mime) throw new Error(tr("jobs.codec.thisBrowserCannotWriteFormatFiles", { format: mime.replace("image/", "").toUpperCase() }));
  return blob;
};

/** An opened picture's pixels at its own size, for filters to work on. */
export const picturePixels = (picture: OpenPicture): Pixels | null => {
  if (!hasOffscreenCodec()) return null;
  const ctx = new (g as Required<typeof g>).OffscreenCanvas(picture.width, picture.height).getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(picture.bitmap as Bitmap, 0, 0, picture.width, picture.height);
  return { width: picture.width, height: picture.height, data: ctx.getImageData(0, 0, picture.width, picture.height).data };
};

/** Pixels as a picture `writePicture` can draw (resized, on white, in any format). */
export const pixelsPicture = (img: Pixels): OpenPicture | null => {
  if (!hasOffscreenCodec()) return null;
  const { OffscreenCanvas, ImageData } = g as Required<typeof g>;
  const canvas = new OffscreenCanvas(img.width, img.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return { width: img.width, height: img.height, close: () => {}, bitmap: canvas };
};
