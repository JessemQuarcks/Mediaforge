/**
 * Putting a trace on the label: each colour of the result as a shape layer
 * (a real vector shape, to recolour, restyle and reshape like any other), or
 * as a path in the Paths panel. And reading a layer's pixels to trace.
 *
 * The trace is of the layer as it sits in its own box, upright, so the
 * shapes are laid back through the layer's rotation (and skew or warp, if it
 * has any) to land exactly where the picture was.
 */
import type { DesignPath, LabelDesign, LabelElement, LayerGroup, ShapeElement, VectorPath } from "../../types";
import { NO_BORDER } from "../defaults";
import type { Pixels } from "../filters/noise";
import { fullFrame } from "../imageEdit";
import { canonicalize } from "../layers";
import { mapPath, pathBounds } from "../paths/bezier";
import { MAX_DESIGN_PATHS } from "../paths/normalize";
import { designPaths } from "../paths/targets";
import { composeRgba } from "../selection/compose";
import { loadImage } from "../selection/pixels";
import { MAX_ELEMENTS } from "../storage";
import { apply, boxToLabel, hasDistort, hasWarp } from "../transform";
import { newId } from "../units";
import type { TraceLayer } from "./trace";
import { tr } from "../../i18n";

/** The most pixels along the longer side a layer is traced at… */
export const TRACE_MAX_PX = 1400;
/** …and the fewest: a tiny picture is enlarged to this first, so its curves have room to be curves. */
export const TRACE_MIN_PX = 400;

/** Layers Image Trace works on: pictures, pixel layers and smart objects. */
export const canTrace = (el: LabelElement | null | undefined): el is LabelElement =>
  !!el && ((el.type === "image" && !!el.src) || (el.type === "raster" && !!el.src) || el.type === "smart");

/** How many pixels across the longer side `el` is traced at. */
const tracePx = async (el: LabelElement): Promise<number> => {
  const side = Math.max(el.width, el.height, 1e-6);
  let own = TRACE_MAX_PX;
  if (el.type === "raster") own = (Math.max(el.pxWidth, 1) / Math.max(el.width, 1e-6)) * side;
  else if (el.type === "image") {
    const img = await loadImage(el.src);
    // The picture's own pixels over the part of it the layer shows.
    if (img?.naturalWidth) own = (img.naturalWidth / Math.max(fullFrame(el).width, 1e-6)) * side;
  }
  return Math.round(Math.min(TRACE_MAX_PX, Math.max(TRACE_MIN_PX, own)));
};

/**
 * A layer's pixels to trace: as it shows in its own box — cropped, flipped
 * and masked as it is — but upright, at full strength and without its
 * styles. Null where this browser can't read them.
 */
export const traceSource = async (design: LabelDesign, el: LabelElement, number: number): Promise<Pixels | null> => {
  const flat = { ...el, rotation: 0, distort: undefined, warp: undefined, opacity: undefined, layerStyle: undefined, visible: true, groupId: undefined } as LabelElement;
  const d = { ...design, elements: design.elements.map((e) => (e.id === el.id ? flat : e)) };
  const pxPerMm = (await tracePx(el)) / Math.max(el.width, el.height, 1e-6);
  return composeRgba(d, { rect: { x: el.x, y: el.y, width: el.width, height: el.height }, pxPerMm, include: (e) => e.id === el.id, background: false, number });
};

/* -------------------------------------------------------------------------
 * The result as layers and paths
 * ---------------------------------------------------------------------- */

export type TraceOutput = "shapes" | "paths";

export interface ApplyOptions {
  output: TraceOutput;
  /** Keep the traced layer, hidden, under the result. Off: it is replaced. */
  keepOriginal: boolean;
}

export type ApplyResult =
  | { ok: true; design: LabelDesign; /** What to select: the new group, or the one new layer. */ select: string[]; /** The paths made, for the Paths panel. */ pathIds: string[]; layers: number }
  | { ok: false; reason: string };

/** The traced layer's geometry with the mirroring taken out: the pixels were read already mirrored. */
const frameOf = (el: LabelElement) => ({ ...el, flipX: false, flipY: false }) as LabelElement;

const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** One colour of a trace as a shape layer over (part of) the traced layer's box. */
export const traceShape = (source: LabelElement, layer: TraceLayer, id: string, name: string): ShapeElement | null => {
  const w = Math.max(source.width, 1e-6);
  const h = Math.max(source.height, 1e-6);
  const base = { id, type: "shape" as const, name, visible: true, shape: "path" as const, fill: layer.color, border: { ...NO_BORDER } };
  if (hasDistort(source) || hasWarp(source)) {
    // Skewed or warped: the shape takes the layer's whole box and its transform, and is bent exactly as the picture was.
    return {
      ...base,
      x: source.x,
      y: source.y,
      width: source.width,
      height: source.height,
      rotation: source.rotation,
      ...(source.distort ? { distort: source.distort } : {}),
      ...(source.warp ? { warp: source.warp } : {}),
      path: layer.path,
    };
  }
  // Otherwise the shape's box is drawn tightly round it, so it is picked, moved and resized by what it shows.
  const local = mapPath(layer.path, (p) => ({ x: p.x * w, y: p.y * h }));
  const b = pathBounds(local);
  if (!b) return null;
  const bw = Math.max(b.width, 0.01);
  const bh = Math.max(b.height, 0.01);
  // Its centre, carried through the layer's rotation: turning about its own centre then puts it exactly in place.
  const centre = apply(boxToLabel(frameOf(source)), { x: source.x + b.x + bw / 2, y: source.y + b.y + bh / 2 });
  return {
    ...base,
    x: round(centre.x - bw / 2),
    y: round(centre.y - bh / 2),
    width: round(bw),
    height: round(bh),
    rotation: source.rotation,
    path: mapPath(local, (p) => ({ x: Math.round(((p.x - b.x) / bw) * 1e5) / 1e5, y: Math.round(((p.y - b.y) / bh) * 1e5) / 1e5 })),
  };
};

/** One colour of a trace as a path in label millimetres. */
export const tracePath = (source: LabelElement, path: VectorPath): VectorPath => {
  const m = boxToLabel(frameOf(source));
  return mapPath(path, (p) => {
    const q = apply(m, { x: source.x + p.x * source.width, y: source.y + p.y * source.height });
    return { x: round(q.x), y: round(q.y) };
  });
};

/**
 * The design with a trace of layer `sourceId` put on it: shape layers above
 * the traced layer (in a group, when there are several), or paths. Nothing
 * is changed when it can't be done — `reason` says why.
 */
export const applyTrace = (design: LabelDesign, sourceId: string, layers: TraceLayer[], opts: ApplyOptions, makeId: () => string = newId): ApplyResult => {
  const index = design.elements.findIndex((e) => e.id === sourceId);
  const source = design.elements[index];
  if (!source) return { ok: false, reason: tr("trace.apply.theLayerIsNoLongerThere") };
  if (!layers.length) return { ok: false, reason: tr("trace.apply.thereIsNothingToTraceWith") };
  const original = (elements: LabelElement[]) =>
    opts.keepOriginal ? elements.map((e) => (e.id === sourceId ? ({ ...e, visible: false } as LabelElement) : e)) : elements.filter((e) => e.id !== sourceId);
  const color = (l: TraceLayer) => l.color.toUpperCase();

  if (opts.output === "paths") {
    const existing = designPaths(design);
    if (existing.length + layers.length > MAX_DESIGN_PATHS) return { ok: false, reason: tr("trace.apply.aDesignHoldsMaxPaths", { max: MAX_DESIGN_PATHS }) };
    const used = new Set(existing.map((p) => p.name));
    const made: DesignPath[] = layers.map((l) => {
      const base = layers.length > 1 ? tr("trace.apply.nameColor", { name: source.name, color: color(l) }) : tr("trace.apply.nameTrace", { name: source.name });
      let name = base;
      for (let i = 2; used.has(name); i += 1) name = `${base} ${i}`;
      used.add(name);
      return { id: makeId(), name, path: tracePath(source, l.path) };
    });
    // Paths outline the picture: the picture itself stays as it is.
    return { ok: true, design: { ...design, paths: [...existing, ...made] }, select: [], pathIds: made.map((p) => p.id), layers: made.length };
  }

  if (design.elements.length + layers.length - (opts.keepOriginal ? 0 : 1) > MAX_ELEMENTS) {
    return { ok: false, reason: tr("trace.apply.aDesignHoldsMaxLayers", { max: MAX_ELEMENTS, count: layers.length }) };
  }
  const group: LayerGroup | null =
    layers.length > 1
      ? { id: makeId(), name: tr("trace.apply.nameTrace", { name: source.name }), visible: true, collapsed: false, ...(source.groupId ? { parentId: source.groupId } : {}) }
      : null;
  const shapes = layers
    .map((l) => traceShape(source, l, makeId(), layers.length > 1 ? tr("trace.apply.nameColor", { name: source.name, color: color(l) }) : tr("trace.apply.nameTrace", { name: source.name })))
    .filter((s): s is ShapeElement => s !== null)
    .map((s) => ({ ...s, ...(group ? { groupId: group.id } : source.groupId ? { groupId: source.groupId } : {}) }));
  if (!shapes.length) return { ok: false, reason: tr("trace.apply.thereIsNothingToTraceWith") };
  // Just above the layer they were traced from.
  const elements = original([...design.elements.slice(0, index + 1), ...shapes, ...design.elements.slice(index + 1)]);
  const state = canonicalize({ elements, groups: [...(design.groups ?? []), ...(group ? [group] : [])] });
  return {
    ok: true,
    design: { ...design, elements: state.elements, ...(state.groups.length ? { groups: state.groups } : {}) },
    select: [group ? group.id : shapes[0].id],
    pathIds: [],
    layers: shapes.length,
  };
};
