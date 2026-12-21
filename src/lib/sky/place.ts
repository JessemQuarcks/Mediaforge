/**
 * Where a new sky goes, and how a sky replacement sits in the layers.
 *
 * The result is made of layers the editor already edits, nothing baked in:
 *
 *   Foreground lighting   Exposure,     clipped to the photo
 *   Foreground colour     Photo Filter, clipped to the photo
 *   Photo                 its pixels untouched, a layer mask hiding the old sky
 *   Sky                   a picture layer, behind the photo, cropped to its box
 *
 * The mask lives on the photo, so it stays registered to the photo's pixels
 * whatever happens to the sky: move, scale or swap the sky picture and the
 * cut-out stays put; paint the mask to tweak the blend. The adjustments are
 * clipped to the photo, so they adjust only what its mask lets show.
 *
 * Pure: tested as it is.
 */
import type { AdjustmentElement, ImageElement, LabelDesign, LabelElement, LayerMask } from "../../types";
import type { Rgba } from "../panorama/features";
import type { Rect } from "../imageEdit";
import { cropFromRect, fullFrame } from "../imageEdit";
import { MAX_ELEMENTS } from "../storage";
import { round } from "../units";
import type { LightingMatch } from "./match";

/** How the sky is fitted behind the photo, beyond lining up the horizons. */
export interface SkyFit {
  /** 100–300 %: larger than it has to be. */
  scale: number;
  /** −100…100: left … right, within the room the scale leaves. */
  offsetX: number;
  /** −50…50 % of the photo's height: the new horizon above (−) or below (+) the photo's. */
  offsetY: number;
  /** Mirror the sky left to right. */
  flip: boolean;
}

export const DEFAULT_FIT: SkyFit = { scale: 100, offsetX: 0, offsetY: 0, flip: false };

/** A sky picture's shape and where its horizon is (fraction of its height from the top). */
export interface SkyShape {
  aspect: number;
  horizon: number;
}

/** Where the photo's sky meets the land, as fractions of the photo's box height. */
export interface BoxLine {
  horizon: number;
  lowest: number;
}

/**
 * The sky picture's full frame, relative to the photo's box (box at 0,0,
 * `box.width` × `box.height`): scaled so the two horizons meet and the sky
 * reaches from above the top of the box down past the lowest sky in the
 * photo — and the whole box, when that costs little. The sky is no bigger
 * than that: blown up, its clouds would look too close.
 */
export const skyFrame = (box: { width: number; height: number }, sky: SkyShape, line: BoxLine, fit: SkyFit = DEFAULT_FIT): Rect => {
  const W = Math.max(1e-6, box.width);
  const H = Math.max(1e-6, box.height);
  const aspect = Math.max(0.05, sky.aspect);
  const hS = Math.min(0.995, Math.max(0.05, sky.horizon));
  const hP = Math.min(1, Math.max(0, line.horizon + fit.offsetY / 100));
  const byWidth = W / aspect;
  const byTop = (hP * H) / hS;
  const below = (cover: number) => (cover > hP ? ((cover - hP) * H) / (1 - hS) : 0);
  // Further reach is taken only while it doesn't blow the sky up: down to the
  // lowest sky (needed) at up to 3×, the rest of the box (behind the land,
  // only for painting more sky in later) at up to 1.25×.
  const reach = (have: number, need: number, most: number) => (need <= have * most ? Math.max(have, need) : have);
  const toLowest = reach(Math.max(byWidth, byTop), below(Math.min(1, Math.max(line.lowest, hP) + 0.02)), 3);
  const fh = reach(toLowest, below(1), 1.25) * Math.max(1, fit.scale / 100);
  const fw = fh * aspect;
  const slack = Math.max(0, fw - W) / 2;
  const x = (W - fw) / 2 + (Math.min(100, Math.max(-100, fit.offsetX)) / 100) * slack;
  const y = hP * H - hS * fh;
  return { x, y, width: fw, height: fh };
};

/**
 * The sky as it will show behind the photo: `frame` (relative to a box of
 * `boxW` × `boxH` units) drawn into `width` × `height` px over that box.
 * Mirrored inside its frame, as a flipped picture layer is.
 */
export const placeSkyPixels = (sky: Rgba, frame: Rect, flip: boolean, width: number, height: number, boxW: number, boxH: number): Rgba => {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const by = ((y + 0.5) / height) * boxH;
    const v = (by - frame.y) / frame.height;
    const sy = Math.min(sky.height - 1, Math.max(0, Math.floor(v * sky.height)));
    for (let x = 0; x < width; x += 1) {
      const bx = ((x + 0.5) / width) * boxW;
      let u = (bx - frame.x) / frame.width;
      if (flip) u = 1 - u;
      const sx = Math.min(sky.width - 1, Math.max(0, Math.floor(u * sky.width)));
      const s = (sy * sky.width + sx) * 4;
      const d = (y * width + x) * 4;
      out[d] = sky.data[s];
      out[d + 1] = sky.data[s + 1];
      out[d + 2] = sky.data[s + 2];
      out[d + 3] = 255;
    }
  }
  return { width, height, data: out };
};

/** What the dialog hands over: everything worked out, ready to become layers. */
export interface SkyReplacement {
  photoId: string;
  /** The photo's new layer mask (white = the photo shows, black = the sky). */
  mask: { src: string; pxWidth: number; pxHeight: number };
  sky: {
    src: string;
    name: string;
    /** The sky's full frame, relative to the photo's box, in mm. */
    frame: Rect;
    flip: boolean;
  };
  match: LightingMatch;
  names: { colour: string; lighting: string };
}

export interface PlacedSky {
  design: LabelDesign;
  skyId: string;
  colourId: string;
  lightingId: string;
}

/** The rectangle two rectangles share, or null. */
const intersect = (a: Rect, b: Rect): Rect | null => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.width, b.x + b.width);
  const btm = Math.min(a.y + a.height, b.y + b.height);
  return r > x && btm > y ? { x, y, width: r - x, height: btm - y } : null;
};

/**
 * The design with the sky replaced on one photo layer, or null when the photo
 * is gone or the design has no room for three more layers.
 */
export const placeSkyReplacement = (design: LabelDesign, r: SkyReplacement, makeId: () => string): PlacedSky | null => {
  const at = design.elements.findIndex((e) => e.id === r.photoId);
  const photo = design.elements[at];
  if (!photo || (photo.type !== "image" && photo.type !== "raster")) return null;
  if (design.elements.length + 3 > MAX_ELEMENTS) return null;

  // The sky's frame in label mm; the layer shows the part behind the photo's box.
  const frame: Rect = { x: photo.x + r.sky.frame.x, y: photo.y + r.sky.frame.y, width: r.sky.frame.width, height: r.sky.frame.height };
  const box: Rect = { x: photo.x, y: photo.y, width: photo.width, height: photo.height };
  const shown = intersect(frame, box) ?? box;
  const crop = cropFromRect(frame, shown);
  const skyId = makeId();
  const colourId = makeId();
  const lightingId = makeId();
  const common = { rotation: photo.rotation, visible: true, ...(photo.groupId ? { groupId: photo.groupId } : {}) };
  const sky: ImageElement = {
    id: skyId,
    type: "image",
    name: r.sky.name,
    x: round(shown.x, 4),
    y: round(shown.y, 4),
    width: round(shown.width, 4),
    height: round(shown.height, 4),
    ...common,
    src: r.sky.src,
    fit: "cover",
    ...(crop.left || crop.top || crop.right || crop.bottom ? { crop } : {}),
    ...(r.sky.flip ? { flipX: true } : {}),
  };
  // Adjustment layers cover the whole label, as in Photoshop; clipped, they reach only the photo.
  const adjustment = (id: string, name: string, adj: AdjustmentElement["adjustment"]): AdjustmentElement => ({
    id,
    type: "adjustment",
    name,
    x: 0,
    y: 0,
    width: design.width,
    height: design.height,
    ...common,
    rotation: 0,
    adjustment: adj,
    clip: true,
  });
  const colour = adjustment(colourId, r.names.colour, { kind: "photoFilter", color: r.match.color, density: r.match.density, preserveLuminosity: true });
  const lighting = adjustment(lightingId, r.names.lighting, { kind: "exposure", exposure: r.match.exposure, offset: 0, gamma: 1 });
  const mask: LayerMask = { src: r.mask.src, pxWidth: r.mask.pxWidth, pxHeight: r.mask.pxHeight, enabled: true };
  const masked = { ...photo, mask } as LabelElement;
  const elements = [...design.elements.slice(0, at), sky, masked, colour, lighting, ...design.elements.slice(at + 1)];
  return { design: { ...design, elements }, skyId, colourId, lightingId };
};

/** The photo's box and the rectangle its layer mask is stretched over, in label mm. */
export const photoGeometry = (photo: Extract<LabelElement, { type: "image" | "raster" }>): { box: Rect; frame: Rect } => ({
  box: { x: photo.x, y: photo.y, width: photo.width, height: photo.height },
  frame: photo.type === "image" ? fullFrame(photo) : { x: photo.x, y: photo.y, width: photo.width, height: photo.height },
});

/** A sky line measured over the mask frame, as fractions of the photo's visible box instead. */
export const lineInBox = (line: { horizon: number; lowest: number }, frame: Rect, box: Rect): BoxLine => {
  const toBox = (v: number) => Math.min(1, Math.max(0, (frame.y + v * frame.height - box.y) / box.height));
  return { horizon: toBox(line.horizon), lowest: toBox(line.lowest) };
};
