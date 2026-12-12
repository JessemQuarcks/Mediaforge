/**
 * "Delete cropped pixels": after a canvas crop, throw away what pixel and
 * image layers hold outside the new edges. Type, shapes and smart objects
 * are not pixels and stay whole, as in Photoshop.
 *
 * A layer is trimmed in its own (unrotated) frame: its box shrinks to the
 * part the canvas can show, and — for a layer that sits at an angle to the
 * canvas — the corners still outside are cleared.
 */
import type { ImageElement, LabelDesign, LabelElement, RasterElement, VectorMask } from "../../types";
import type { Rect } from "../imageEdit";
import { fullFrame } from "../imageEdit";
import type { Pt } from "../transform";
import { apply, hasDistort, hasWarp, labelToBox, localToLabel } from "../transform";
import { mapPath } from "../paths/bezier";
import type { Rgba } from "../selection/wand";
import { decodeToRgba, encodePhoto, encodeRgbaPng, loadImage, rgbaToCanvas } from "../selection/pixels";
import { layerPixels } from "../selection/compose";
import { remapMask } from "../layerOps";

/* -------------------------------------------------------------------------
 * Geometry (pure)
 * ---------------------------------------------------------------------- */

/** Clip a convex polygon to the rectangle 0…w × 0…h (Sutherland–Hodgman). */
export const clipToRect = (poly: Pt[], w: number, h: number): Pt[] => {
  type Edge = { inside: (p: Pt) => boolean; cut: (a: Pt, b: Pt) => Pt };
  const atX = (x: number) => (a: Pt, b: Pt): Pt => ({ x, y: a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) });
  const atY = (y: number) => (a: Pt, b: Pt): Pt => ({ x: a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y), y });
  const edges: Edge[] = [
    { inside: (p) => p.x >= 0, cut: atX(0) },
    { inside: (p) => p.x <= w, cut: atX(w) },
    { inside: (p) => p.y >= 0, cut: atY(0) },
    { inside: (p) => p.y <= h, cut: atY(h) },
  ];
  let out = poly;
  for (const e of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i += 1) {
      const a = input[i];
      const b = input[(i + 1) % input.length];
      const ain = e.inside(a);
      const bin = e.inside(b);
      if (ain) out.push(a);
      if (ain !== bin) out.push(e.cut(a, b));
    }
    if (out.length === 0) break;
  }
  return out;
};

const insideConvex = (p: Pt, poly: Pt[], eps = 1e-6): boolean => {
  let sign = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(c) <= eps) continue;
    const s = c > 0 ? 1 : -1;
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
};

export type TrimPlan =
  /** Every pixel is on the canvas: nothing to do. */
  | { kind: "inside" }
  /** No pixel is on the canvas. */
  | { kind: "outside" }
  /** The layer can't be trimmed in its own frame (distorted or warped): it stays whole. */
  | { kind: "skip" }
  | {
      kind: "trim";
      /** What is kept, in the layer's own frame: mm from its box's top-left. */
      rect: Rect;
      /** The canvas in that frame. */
      canvas: Pt[];
      /** The canvas is at an angle to the layer: the corners of `rect` outside it are cleared too. */
      clip: boolean;
    };

/** What a canvas of `width` × `height` mm keeps of a layer's box. */
export const trimPlan = (el: LabelElement, canvas: { width: number; height: number }): TrimPlan => {
  if (hasDistort(el) || hasWarp(el)) return { kind: "skip" };
  const inv = labelToBox(el);
  if (!inv || !(el.width > 0) || !(el.height > 0)) return { kind: "skip" };
  const poly = [
    { x: 0, y: 0 },
    { x: canvas.width, y: 0 },
    { x: canvas.width, y: canvas.height },
    { x: 0, y: canvas.height },
  ].map((p) => {
    const q = apply(inv, p);
    return { x: q.x - el.x, y: q.y - el.y };
  });
  const corners = [
    { x: 0, y: 0 },
    { x: el.width, y: 0 },
    { x: el.width, y: el.height },
    { x: 0, y: el.height },
  ];
  if (corners.every((p) => insideConvex(p, poly, 1e-4))) return { kind: "inside" };
  const kept = clipToRect(poly, el.width, el.height);
  if (kept.length < 3) return { kind: "outside" };
  const xs = kept.map((p) => p.x);
  const ys = kept.map((p) => p.y);
  const x0 = Math.max(0, Math.min(...xs));
  const y0 = Math.max(0, Math.min(...ys));
  const x1 = Math.min(el.width, Math.max(...xs));
  const y1 = Math.min(el.height, Math.max(...ys));
  if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) return { kind: "outside" };
  const turn = ((el.rotation % 90) + 90) % 90;
  const clip = Math.min(turn, 90 - turn) > 0.01;
  return { kind: "trim", rect: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, canvas: poly, clip };
};

export interface Trimmed {
  pixels: Rgba;
  /** What was kept, on the picture's own pixel grid. */
  px: { x: number; y: number; width: number; height: number };
}

/**
 * Cut a layer's picture down to a plan. `img` covers the layer's box, so
 * the plan's millimetres become pixels by the picture's own density; the
 * kept rectangle is whole pixels, and nothing is resampled.
 */
export const trimRgba = (img: Rgba, boxMm: { width: number; height: number }, plan: Extract<TrimPlan, { kind: "trim" }>): Trimmed | null => {
  const sx = img.width / boxMm.width;
  const sy = img.height / boxMm.height;
  const x0 = Math.max(0, Math.floor(plan.rect.x * sx + 1e-6));
  const y0 = Math.max(0, Math.floor(plan.rect.y * sy + 1e-6));
  const x1 = Math.min(img.width, Math.ceil((plan.rect.x + plan.rect.width) * sx - 1e-6));
  const y1 = Math.min(img.height, Math.ceil((plan.rect.y + plan.rect.height) * sy - 1e-6));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 1 || h < 1) return null;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const from = ((y0 + y) * img.width + x0) * 4;
    data.set(img.data.subarray(from, from + w * 4), y * w * 4);
  }
  if (plan.clip) {
    const poly = plan.canvas.map((p) => ({ x: p.x * sx, y: p.y * sy }));
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (!insideConvex({ x: x0 + x + 0.5, y: y0 + y + 0.5 }, poly)) data[(y * w + x) * 4 + 3] = 0;
      }
    }
  }
  return { pixels: { width: w, height: h, data }, px: { x: x0, y: y0, width: w, height: h } };
};

/** The layer's new box once only `rect` (mm, in its own frame) of it is kept: same rotation, same place on the label. */
export const trimmedBox = (el: LabelElement, rect: Rect): Pick<LabelElement, "x" | "y" | "width" | "height"> => {
  const c = apply(localToLabel(el), { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
  const r = (n: number) => Math.round(n * 1e4) / 1e4;
  return { x: r(c.x - rect.width / 2), y: r(c.y - rect.height / 2), width: r(rect.width), height: r(rect.height) };
};

/** A vector mask (fractions of the old mask frame) over the new, smaller frame. Both frames in mm from the old box's corner. */
export const trimVectorMask = (vm: VectorMask, oldFrame: Rect, kept: Rect): VectorMask => ({
  ...vm,
  path: mapPath(vm.path, (p) => ({
    x: (oldFrame.x + p.x * oldFrame.width - kept.x) / kept.width,
    y: (oldFrame.y + p.y * oldFrame.height - kept.y) / kept.height,
  })),
});

/* -------------------------------------------------------------------------
 * Pixels (needs a browser)
 * ---------------------------------------------------------------------- */

/** Longest side an image layer is baked at, px. */
const IMAGE_MAX_PX = 4096;

const encode = (img: Rgba, photo: boolean): string => {
  if (photo) {
    const canvas = rgbaToCanvas(img);
    const url = canvas ? encodePhoto(canvas) : "";
    if (url) return url;
  }
  return encodeRgbaPng(img);
};

const trimRaster = async (el: RasterElement, plan: Extract<TrimPlan, { kind: "trim" }>): Promise<LabelElement | null> => {
  const img = await decodeToRgba(el.src, el.pxWidth, el.pxHeight);
  const cut = img && trimRgba(img, el, plan);
  if (!img || !cut) return null;
  // Whole pixels were kept: the box follows them exactly.
  const kept: Rect = {
    x: (cut.px.x * el.width) / img.width,
    y: (cut.px.y * el.height) / img.height,
    width: (cut.px.width * el.width) / img.width,
    height: (cut.px.height * el.height) / img.height,
  };
  const next: RasterElement = { ...el, ...trimmedBox(el, kept), src: encode(cut.pixels, false), pxWidth: cut.px.width, pxHeight: cut.px.height };
  if (el.vectorMask) next.vectorMask = trimVectorMask(el.vectorMask, { x: 0, y: 0, width: el.width, height: el.height }, kept);
  if (el.mask) next.mask = (await remapMask(el, next)) ?? el.mask;
  return next;
};

const trimImage = async (el: ImageElement, plan: Extract<TrimPlan, { kind: "trim" }>, design: LabelDesign, number: number): Promise<LabelElement | null> => {
  // A mirrored picture carries its vector mask mirrored with it: left whole rather than guessed at.
  if (el.vectorMask && (el.flipX || el.flipY)) return null;
  const picture = await loadImage(el.src);
  if (!picture?.naturalWidth) return null;
  const frame = fullFrame(el);
  // The picture's own density, so nothing is lost that the crop keeps.
  const perMm = Math.min(
    Math.max(picture.naturalWidth / frame.width, picture.naturalHeight / frame.height),
    IMAGE_MAX_PX / Math.max(el.width, el.height)
  );
  // The layer's own pixels over its box: its crop, fit and flips drawn in, its masks left off.
  const bare = { ...el, mask: undefined, vectorMask: undefined } as ImageElement;
  const img = await layerPixels(bare, design, perMm, number);
  const cut = img && trimRgba(img, el, plan);
  if (!img || !cut) return null;
  const kept: Rect = {
    x: (cut.px.x * el.width) / img.width,
    y: (cut.px.y * el.height) / img.height,
    width: (cut.px.width * el.width) / img.width,
    height: (cut.px.height * el.height) / img.height,
  };
  const { crop: _crop, flipX: _fx, flipY: _fy, ...rest } = el;
  void _crop;
  void _fx;
  void _fy;
  // The new picture is exactly what the box shows: no crop, no fitting, no flips left to apply.
  const next: ImageElement = { ...rest, ...trimmedBox(el, kept), src: encode(cut.pixels, true), fit: "fill" };
  if (el.vectorMask) {
    next.vectorMask = trimVectorMask(el.vectorMask, { x: frame.x - el.x, y: frame.y - el.y, width: frame.width, height: frame.height }, kept);
  }
  if (el.mask) next.mask = (await remapMask(el, next)) ?? el.mask;
  return next;
};

export interface DeleteReport {
  design: LabelDesign;
  /** Layers cut down to the canvas. */
  trimmed: number;
  /** Layers wholly outside it: pixel layers emptied, image layers removed. */
  cleared: number;
  /** Layers that reach outside but could not be cut (warped, or unreadable here): left whole. */
  kept: string[];
}

/**
 * The (already cropped) design with the pixels outside its canvas deleted.
 * A layer that can't be cut is left whole and named in `kept`.
 */
export const deleteCroppedPixels = async (design: LabelDesign, number: number): Promise<DeleteReport> => {
  const report: DeleteReport = { design, trimmed: 0, cleared: 0, kept: [] };
  const elements: LabelElement[] = [];
  for (const el of design.elements) {
    const pixels = (el.type === "raster" || el.type === "image") && !!el.src;
    if (!pixels) {
      elements.push(el);
      continue;
    }
    const plan = trimPlan(el, design);
    if (plan.kind === "inside") {
      elements.push(el);
    } else if (plan.kind === "skip") {
      report.kept.push(el.name);
      elements.push(el);
    } else if (plan.kind === "outside") {
      report.cleared += 1;
      // An emptied pixel layer stays to paint on; a picture with nothing left to show goes.
      if (el.type === "raster") elements.push({ ...el, src: "" });
    } else {
      let next: LabelElement | null = null;
      try {
        next = el.type === "raster" ? await trimRaster(el, plan) : await trimImage(el as ImageElement, plan, design, number);
      } catch {
        next = null;
      }
      if (next) report.trimmed += 1;
      else report.kept.push(el.name);
      elements.push(next ?? el);
    }
  }
  if (report.trimmed || report.cleared) report.design = { ...design, elements };
  return report;
};
