/**
 * The picture the panel shows for an asset: its content drawn by the
 * editor's own rasteriser, small, on nothing. Null where pictures can't be
 * drawn (the panel then draws the content itself, live).
 */
import { waitForDesignFonts } from "../fontLoader";
import { context2d, makeCanvas } from "../selection/pixels";
import { ensureSmartRenders, rasterizeDesign } from "../smartRender";
import type { AssetContent } from "./model";
import { contentAsDesign } from "./model";

/** The long side of a thumbnail, px: twice what the panel shows, for dense screens. */
export const THUMB_PX = 192;

export const renderThumb = async (content: AssetContent): Promise<string | null> => {
  if (typeof document === "undefined" || /jsdom/i.test(navigator.userAgent)) return null;
  try {
    const design = contentAsDesign(content);
    const k = THUMB_PX / Math.max(content.width, content.height);
    const width = Math.max(1, Math.round(content.width * k));
    const height = Math.max(1, Math.round(content.height * k));
    await waitForDesignFonts(design);
    await ensureSmartRenders(design, 1);
    const px = await rasterizeDesign(design, { width, height, number: 1 });
    if (!px) return null;
    const canvas = makeCanvas(width, height);
    const ctx = context2d(canvas);
    if (!ctx) return null;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(px.data), width, height), 0, 0);
    const url = canvas.toDataURL("image/png");
    canvas.width = canvas.height = 0;
    return url.startsWith("data:image/png") ? url : null;
  } catch {
    return null;
  }
};
