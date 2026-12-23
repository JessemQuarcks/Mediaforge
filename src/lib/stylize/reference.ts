/**
 * A reference image of the user's own, made ready for Style Transfer: read,
 * shrunk to the few hundred pixels a look needs, and re-encoded small — it
 * is kept inside the filter's settings, so that the filter can be redrawn
 * and edited later without the file. A module of its own, so tests can
 * stand in for the browser's decoder.
 */
import type { Pixels } from "../filters/noise";
import { imageNameOf } from "../imageFiles";
import { readPicture } from "../pictureFiles";
import { context2d, loadImage, makeCanvas } from "../selection/pixels";
import { REFERENCE_MAX_CHARS, REFERENCE_PX } from "./settings";
import { registerStylePicture } from "./render";

export interface LoadedReference {
  name: string;
  /** A data: URL, at most REFERENCE_PX a side. */
  src: string;
  /** Its pixels, where this browser could read them. */
  pixels: Pixels | null;
}

/** Thrown when the file is a picture this browser can't shrink and it is too large to keep whole. */
export class ReferenceTooLarge extends Error {}

export const loadReference = async (file: File): Promise<LoadedReference> => {
  // Checked whole and readable: a damaged picture is refused, not used as a look.
  const original = (await readPicture(file)).src;
  const name = imageNameOf(file);
  const img = await loadImage(original);
  if (img && img.naturalWidth > 0) {
    const k = Math.min(1, REFERENCE_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = makeCanvas(Math.max(1, Math.round(img.naturalWidth * k)), Math.max(1, Math.round(img.naturalHeight * k)));
    const ctx = context2d(canvas);
    if (ctx) {
      // On white: a look has no transparency, and the models are sent it flat.
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      try {
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const jpeg = canvas.toDataURL("image/jpeg", 0.9);
        const src = jpeg.startsWith("data:image/jpeg") ? jpeg : canvas.toDataURL("image/png");
        const pixels = { width: canvas.width, height: canvas.height, data: new Uint8ClampedArray(data.data) };
        registerStylePicture(src, pixels);
        return { name, src, pixels };
      } catch {
        // A canvas that can't be read back: the file is kept as it is, below.
      }
    }
  }
  if (original.length > REFERENCE_MAX_CHARS || !/^data:image\/(png|jpeg|webp);base64,/.test(original)) throw new ReferenceTooLarge();
  return { name, src: original, pixels: null };
};
