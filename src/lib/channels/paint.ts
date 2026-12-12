/**
 * Painting with the Channels panel in play: the stand-in that lets an alpha
 * channel be painted like a layer mask, and holding an edit of a pixel
 * layer to the colour channels that are targeted.
 */
import type { AlphaChannel, LabelDesign, RasterElement } from "../../types";
import { decodeToRgba, encodeRgbaPng } from "../selection/pixels";
import type { ColorChannel } from "./channels";
import { mergeChannels } from "./channels";

/**
 * An alpha channel as the "layer" a mask stroke needs: a box over the whole
 * label, unrotated. It is never part of the design.
 */
export const channelStandIn = (design: Pick<LabelDesign, "width" | "height">, ch: AlphaChannel): RasterElement => ({
  id: `channel:${ch.id}`,
  type: "raster",
  name: ch.name,
  x: 0,
  y: 0,
  width: design.width,
  height: design.height,
  rotation: 0,
  visible: true,
  src: "",
  pxWidth: ch.pxWidth,
  pxHeight: ch.pxHeight,
});

/**
 * A pixel layer's new PNG with the edit kept to `channels`: `after` is what
 * the tool made, `before` what the layer held ("" for an empty one). Null
 * where this browser can't read the pixels.
 */
export const holdToChannels = async (
  before: string,
  after: string,
  pxWidth: number,
  pxHeight: number,
  channels: ColorChannel[]
): Promise<string | null> => {
  const [next, old] = await Promise.all([decodeToRgba(after, pxWidth, pxHeight), before ? decodeToRgba(before, pxWidth, pxHeight) : null]);
  if (!next || (before && !old)) return null;
  return encodeRgbaPng(mergeChannels(old, next, channels));
};
