/**
 * Drawing smart objects that have smart filters.
 *
 * Without filters, a smart object's contents are drawn live, as HTML, at
 * any size. Filters such as Median or Reduce Noise need real pixels, so a
 * filtered smart object is rendered here instead: its contents are
 * rasterised at print resolution for the layer's current size, the filter
 * stack runs (in a Web Worker), and the result is cached as a PNG keyed on
 * everything that affects it. The contents themselves are never changed.
 *
 * Keys are built from object identity (designs are immutable), so working
 * out whether a cached picture is still right costs almost nothing per
 * render.
 */
import { useEffect, useReducer } from "react";
import type { FilterSettings, LabelDesign, LabelElement, NodeGraph, SmartObjectElement, SmartObjectSource } from "../types";
import type { Pixels } from "./filters";
import { isFillKind } from "./adjustments";
import type { GraphEnv } from "./graph/evaluate";
import { evaluateNode, nodeKeys } from "./graph/evaluate";
import { MAIN_PORT, feedsOutput, inputOf, isOn, layerRefs, topoOrder } from "./graph/model";
import { activeFilters, stackBleed } from "./filters";
import { withActivity } from "./jobs/activity";
import { isCancelled, runJob } from "./jobs";
import { encodePng, renderPixels } from "./jobs/render";
import { RASTER_DPI, RASTER_MAX_PX } from "./raster";
import { composeCanvas, composeRgba } from "./selection/compose";
import { context2d, decodeToGray, makeCanvas } from "./selection/pixels";
import { contentDesign, findSource, hasActiveFilters, isSmartObject, usesNumber } from "./smartObjects";
import { isEffectivelyVisible } from "./layers";
import { tr } from "../i18n";

/** Document pixels per mm: smart filter radii are measured in these. */
export const DOC_PX_PER_MM = RASTER_DPI / 25.4;

/* -------------------------------------------------------------------------
 * Rasterising a design
 * ---------------------------------------------------------------------- */

/** Draws a design to exactly `width` × `height` pixels (stretched), transparent where empty. */
export type DesignRasterizer = (design: LabelDesign, opts: { width: number; height: number; number: number }) => Promise<Pixels | null>;

let domRasterizer: DesignRasterizer | null = null;

/**
 * The faithful rasteriser — the label's own HTML drawn through an SVG
 * <foreignObject> — is registered by the Label component, which owns that
 * markup. Without it (or where the browser refuses it) the canvas
 * compositor the selection tools use stands in.
 */
export const registerDomRasterizer = (fn: DesignRasterizer | null) => {
  domRasterizer = fn;
};

const composeFallback: DesignRasterizer = async (design, { width, height, number }) => {
  const canvas = await composeCanvas(design, { pxPerMm: width / design.width, background: false, number });
  if (!canvas) return null;
  const out = makeCanvas(width, height);
  const ctx = context2d(out);
  if (!ctx) return null;
  ctx.drawImage(canvas, 0, 0, width, height);
  try {
    const data = ctx.getImageData(0, 0, width, height);
    return { width, height, data: data.data };
  } catch {
    return null;
  }
};

export const rasterizeDesign: DesignRasterizer = async (design, opts) => {
  if (domRasterizer) {
    try {
      const px = await domRasterizer(design, opts);
      if (px) return px;
    } catch {
      // Fall through to the compositor.
    }
  }
  return composeFallback(design, opts);
};

/* -------------------------------------------------------------------------
 * Keys
 * ---------------------------------------------------------------------- */

const ids = new WeakMap<object, number>();
let counter = 0;
const idOf = (o: object | undefined | null) => {
  if (!o) return 0;
  let v = ids.get(o);
  if (!v) {
    counter += 1;
    v = counter;
    ids.set(o, v);
  }
  return v;
};

/**
 * A filter's settings as a cache key. Most are a line of JSON; a Liquify
 * mesh or a picture pasted into Vanishing Point can be megabytes, so those
 * are keyed by a fingerprint — worked out once per settings object, which
 * never changes after it is made.
 */
const settingsKeys = new WeakMap<object, string>();
const settingsKey = (settings: object): string => {
  let key = settingsKeys.get(settings);
  if (key === undefined) {
    const json = JSON.stringify(settings);
    if (json.length <= 2048) key = json;
    else {
      // Two independent 32-bit hashes and the length: as good as the text itself.
      let a = 0x811c9dc5;
      let b = 0x9747b28c;
      for (let i = 0; i < json.length; i += 1) {
        const c = json.charCodeAt(i);
        a = Math.imul(a ^ c, 0x01000193);
        b = Math.imul(b + c, 0x5bd1e995) ^ (b >>> 13);
      }
      key = `#${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}.${json.length}`;
    }
    settingsKeys.set(settings, key);
  }
  return key;
};

const filtersKey = (filters: { settings: object; enabled?: boolean; blendMode: string; opacity: number }[]): string =>
  filters.map((f) => `${f.enabled === false ? "-" : "+"}${f.blendMode}:${f.opacity}:${settingsKey(f.settings)}`).join("\u0001");

/** Identity of a source and of every source nested in it. */
const contentKey = (source: SmartObjectSource, sources: SmartObjectSource[] | undefined, seen = new Set<string>()): string => {
  if (seen.has(source.id)) return "∞";
  seen.add(source.id);
  let key = String(idOf(source));
  for (const e of source.elements) {
    if (!isSmartObject(e)) continue;
    const inner = findSource(sources, e.sourceId);
    key += `(${inner ? contentKey(inner, sources, seen) : "-"}:${e.filters ? `${e.filtersEnabled === false ? "off" : ""}${filtersKey(e.filters)}` : ""}:${idOf(e.filterMask)}:${e.graph ? `${e.filtersEnabled === false ? "off" : ""}${idOf(e.graph)}` : ""})`;
  }
  return key;
};

/** The pixel size a smart object's filters run at: print resolution for its box, capped. */
export const renderSize = (el: Pick<SmartObjectElement, "width" | "height">) => {
  const s = Math.min(DOC_PX_PER_MM, RASTER_MAX_PX / Math.max(el.width, el.height, 1e-6));
  return {
    width: Math.max(1, Math.round(el.width * s)),
    height: Math.max(1, Math.round(el.height * s)),
    /** Buffer pixels per document pixel (below 1 only when capped). */
    pxScale: s / DOC_PX_PER_MM,
  };
};

/**
 * Blurs spread what is drawn past the layer's box, as they do in Photoshop.
 * The filtered picture is therefore rendered with a transparent margin
 * around the box: `px` buffer pixels per side, which is `x` and `y` as
 * fractions of the box's width and height. Zero when no filter spreads.
 */
export const smartBleed = (el: SmartObjectElement) => {
  const { width, height, pxScale } = renderSize(el);
  const px = hasActiveFilters(el) ? stackBleed(spreading(el), pxScale, width, height) : 0;
  return { px, x: px / width, y: px / height };
};

/** The filters whose reach the margin has to hold: the list's, or every one the graph's output passes through. */
const spreading = (el: SmartObjectElement): { settings: FilterSettings }[] => {
  if (!el.graph) return activeFilters(el.filters, el.filtersEnabled !== false);
  const used = feedsOutput(el.graph);
  return el.graph.nodes.flatMap((n) => (n.kind === "filter" && isOn(n) && used.has(n.id) ? [{ settings: n.settings }] : []));
};

export type Bleed = Pick<ReturnType<typeof smartBleed>, "x" | "y">;
const NO_BLEED: Bleed = { x: 0, y: 0 };

export const smartRenderKey = (el: SmartObjectElement, design: Pick<LabelDesign, "smartObjects">, number: number): string | null => {
  const source = findSource(design.smartObjects, el.sourceId);
  if (!source || !hasActiveFilters(el)) return null;
  const { width, height } = renderSize(el);
  if (el.graph) {
    // The output node's key says everything: the graph, the contents, and each other layer and mask it draws on.
    const out = el.graph.nodes.find((g) => g.kind === "output");
    const env = graphEnv(el, design as LabelDesign, number);
    return `G|${width}x${height}|${(out && nodeKeys(el.graph, env, settingsKey).get(out.id)) ?? "-"}`;
  }
  const stack = activeFilters(el.filters, el.filtersEnabled !== false);
  const mask = el.filterMask?.enabled ? idOf(el.filterMask) : 0;
  const n = usesNumber(source, design.smartObjects) ? number : "";
  return `${contentKey(source, design.smartObjects)}|${width}x${height}|${n}|${mask}|${filtersKey(stack)}`;
};

/* -------------------------------------------------------------------------
 * Filter graphs
 * ---------------------------------------------------------------------- */

const transparent = (width: number, height: number): Pixels => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });

/** A picture with `pad` transparent pixels added on every side. */
const padded = (px: Pixels, pad: number): Pixels => {
  if (pad <= 0) return px;
  const out = transparent(px.width + 2 * pad, px.height + 2 * pad);
  for (let y = 0; y < px.height; y += 1) out.data.set(px.data.subarray(y * px.width * 4, (y + 1) * px.width * 4), ((y + pad) * out.width + pad) * 4);
  return out;
};

/** A picture at another size, nearest pixel (for the odd pixel of rounding, and for small previews of sharp sources). */
const resized = (px: Pixels, width: number, height: number): Pixels => {
  if (px.width === width && px.height === height) return px;
  const out = transparent(width, height);
  const src = new Uint32Array(px.data.buffer, px.data.byteOffset, px.width * px.height);
  const dst = new Uint32Array(out.data.buffer);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(px.height - 1, Math.floor(((y + 0.5) / height) * px.height));
    for (let x = 0; x < width; x += 1) dst[y * width + x] = src[sy * px.width + Math.min(px.width - 1, Math.floor(((x + 0.5) / width) * px.width))];
  }
  return out;
};

/** A picture shrunk to `width` × `height` by averaging: what a preview of it should look like. */
const shrunk = (px: Pixels, width: number, height: number): Pixels => {
  if (px.width === width && px.height === height) return px;
  const out = transparent(width, height);
  const d = px.data;
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor((y * px.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * px.height) / height));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor((x * px.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * px.width) / width));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let yy = y0; yy < y1; yy += 1) {
        for (let xx = x0; xx < x1; xx += 1) {
          const i = (yy * px.width + xx) * 4;
          const al = d[i + 3];
          r += d[i] * al;
          g += d[i + 1] * al;
          b += d[i + 2] * al;
          a += al;
        }
      }
      const o = (y * width + x) * 4;
      if (a > 0) {
        out.data[o] = Math.round(r / a);
        out.data[o + 1] = Math.round(g / a);
        out.data[o + 2] = Math.round(b / a);
        out.data[o + 3] = Math.round(a / ((x1 - x0) * (y1 - y0)));
      }
    }
  }
  return out;
};

/** A mask (one byte per pixel) as an opaque grey picture. */
const grayPicture = (gray: Uint8ClampedArray, width: number, height: number): Pixels => {
  const out = transparent(width, height);
  for (let i = 0; i < gray.length; i += 1) {
    const p = i * 4;
    out.data[p] = out.data[p + 1] = out.data[p + 2] = gray[i];
    out.data[p + 3] = 255;
  }
  return out;
};

/** Does drawing `layer` need `el` drawn first — through its own graph, or one it leans on in turn? */
const leansOn = (design: Pick<LabelDesign, "elements">, layer: LabelElement, el: SmartObjectElement, seen = new Set<string>()): boolean => {
  if (layer.id === el.id) return true;
  if (seen.has(layer.id) || !isSmartObject(layer) || !layer.graph) return false;
  seen.add(layer.id);
  return layerRefs(layer.graph).some((id) => {
    const next = design.elements.find((e) => e.id === id);
    return !!next && leansOn(design, next, el, seen);
  });
};

/** The layers of a design a graph on `el` may bring in: any but itself and those that would go round in a circle. */
export const graphLayerChoices = (el: SmartObjectElement, design: Pick<LabelDesign, "elements">): LabelElement[] =>
  design.elements.filter((e) => e.type !== "adjustment" && !leansOn(design, e, el));

export interface GraphEnvOptions {
  /** Draw no larger than this on the longer side: the graph editor's previews. Unset: at print size. */
  maxPx?: number;
  /** How urgent the pixel jobs are. */
  priority?: "interactive" | "background";
  signal?: AbortSignal;
  depth?: number;
}

/**
 * Everything a smart object's graph needs from outside it, at a resolution:
 * its contents, the other layers and the masks its nodes name, and the
 * workers that run its filters. Making one costs nothing; pictures are
 * fetched only when a node asks for them.
 */
export const graphEnv = (el: SmartObjectElement, design: LabelDesign, number: number, opts: GraphEnvOptions = {}): GraphEnv => {
  const full = renderSize(el);
  const k = opts.maxPx ? Math.min(1, opts.maxPx / Math.max(full.width, full.height)) : 1;
  const inner = { width: Math.max(1, Math.round(full.width * k)), height: Math.max(1, Math.round(full.height * k)) };
  const pxScale = full.pxScale * k;
  const pad = el.graph || hasActiveFilters(el) ? stackBleed(spreading(el), pxScale, inner.width, inner.height) : 0;
  const width = inner.width + 2 * pad;
  const height = inner.height + 2 * pad;
  /** Buffer pixels per mm of the label, each way. */
  const sx = inner.width / Math.max(el.width, 1e-6);
  const sy = inner.height / Math.max(el.height, 1e-6);
  const source = findSource(design.smartObjects, el.sourceId);
  const numbered = !!source && usesNumber(source, design.smartObjects);
  const job = { priority: opts.priority ?? "background", signal: opts.signal } as const;
  const box = `${el.x},${el.y},${el.width},${el.height}`;

  /** A picture laid over the whole label (an alpha channel), seen through this layer's box and margin. */
  const fromLabel = async (src: string, pxWidth: number, pxHeight: number): Promise<Pixels | null> => {
    const gray = await decodeToGray(src, pxWidth, pxHeight);
    if (!gray) return null;
    const out = new Uint8ClampedArray(width * height);
    for (let y = 0; y < height; y += 1) {
      const cy = Math.floor(((el.y + (y - pad + 0.5) / sy) / design.height) * pxHeight);
      if (cy < 0 || cy >= pxHeight) continue;
      for (let x = 0; x < width; x += 1) {
        const cx = Math.floor(((el.x + (x - pad + 0.5) / sx) / design.width) * pxWidth);
        if (cx >= 0 && cx < pxWidth) out[y * width + x] = gray[cy * pxWidth + cx];
      }
    }
    return grayPicture(out, width, height);
  };
  /** A mask over this layer's own box: its edge carries on into the margin. */
  const fromBox = async (src: string): Promise<Pixels | null> => {
    const gray = await decodeToGray(src, inner.width, inner.height);
    if (!gray) return null;
    const out = new Uint8ClampedArray(width * height);
    for (let y = 0; y < height; y += 1) {
      const cy = Math.min(inner.height - 1, Math.max(0, y - pad));
      for (let x = 0; x < width; x += 1) out[y * width + x] = gray[cy * inner.width + Math.min(inner.width - 1, Math.max(0, x - pad))];
    }
    return grayPicture(out, width, height);
  };

  return {
    width,
    height,
    pad,
    pxScale,
    source: {
      key: source ? `${contentKey(source, design.smartObjects)}|${numbered ? number : ""}` : "-",
      get: async () => {
        const px = await smartContentPixels(el, design, number, opts.depth ?? 0);
        return px ? padded(shrunk(px, inner.width, inner.height), pad) : null;
      },
    },
    layer: (node) => {
      const layer = design.elements.find((e) => e.id === node.layerId);
      if (!layer || leansOn(design, layer, el)) return null;
      const inside = isSmartObject(layer) ? findSource(design.smartObjects, layer.sourceId) : null;
      // A layer that shows the serial number is a different picture on every label.
      const perLabel = layer.type === "number" || layer.type === "barcode" || (!!inside && usesNumber(inside, design.smartObjects));
      return {
        key: `${idOf(layer)}|${inside ? contentKey(inside, design.smartObjects) : ""}|${node.fit}|${box}|${perLabel ? number : ""}`,
        get: async () => {
          // Drawn even when hidden: a hidden layer is the usual place to keep a texture or a mask.
          const shown = { ...design, elements: design.elements.map((e) => (e.id === layer.id ? ({ ...e, visible: true } as LabelElement) : e)) };
          const only = (e: LabelElement) => e.id === layer.id;
          if (node.fit === "stretch") {
            const scale = inner.width / Math.max(layer.width, 1e-6);
            const px = await composeRgba(shown, { rect: { x: layer.x, y: layer.y, width: layer.width, height: layer.height }, pxPerMm: scale, include: only, background: false, number });
            return px ? padded(resized(px, inner.width, inner.height), pad) : null;
          }
          const px = await composeRgba(shown, {
            rect: { x: el.x - pad / sx, y: el.y - pad / sy, width: el.width + (2 * pad) / sx, height: el.height + (2 * pad) / sy },
            pxPerMm: sx,
            include: only,
            background: false,
            number,
          });
          return px ? resized(px, width, height) : null;
        },
      };
    },
    mask: (node) => {
      if (node.from === "filterMask" || node.from === "layerMask") {
        const mask = node.from === "filterMask" ? el.filterMask : el.mask;
        // A mask that is switched off masks nothing.
        if (!mask?.src || mask.enabled === false) return null;
        return { key: `${idOf(mask)}`, get: () => fromBox(mask.src) };
      }
      const picture = node.from === "channel" ? design.channels?.find((c) => c.id === node.channelId) : node.own;
      if (!picture?.src) return null;
      return { key: `${idOf(picture)}|${box}|${design.width}x${design.height}`, get: () => fromLabel(picture.src, picture.pxWidth, picture.pxHeight) };
    },
    filter: async (img, entry) => {
      const out = await renderPixels({ img, stack: [entry], pxScale, pad }, job);
      return out.img ?? img;
    },
    adjust: async (img, adjustment) => {
      const fill = isFillKind(adjustment.kind);
      if (!img && !fill) return null;
      // Drawn exactly as an adjustment layer over a pixel layer is: a small design of the two, rasterised.
      const mm = { width: width / sx, height: height / sy };
      const frame = { x: 0, y: 0, ...mm, rotation: 0, visible: true };
      const below: LabelElement[] = img ? [{ ...frame, id: "graph-in", type: "raster", name: "", src: await encodePng(img, job), pxWidth: width, pxHeight: height }] : [];
      const stage: LabelDesign = {
        id: "graph-adjustment",
        name: "",
        ...mm,
        unit: "mm",
        background: "transparent",
        border: { style: "none", width: 0, color: "#000000", radius: 0 },
        fonts: design.fonts,
        elements: [...below, { ...frame, id: "graph-adjust", type: "adjustment", name: "", adjustment }],
      };
      return (await rasterizeDesign(stage, { width, height, number: 1 })) ?? img;
    },
    combine: (req) => runJob("combine", req, job),
  };
};


/** The smart object as its graph draws it: a PNG data URL, or null where it can't be drawn. */
const renderGraph = async (el: SmartObjectElement, graph: NodeGraph, design: LabelDesign, number: number, depth: number): Promise<string | null> => {
  const out = graph.nodes.find((n) => n.kind === "output");
  if (!out) return null;
  return withActivity(tr("smartRender.filterGraph"), el.name, async ({ signal }) => {
    const env = graphEnv(el, design, number, { signal, depth });
    const px = await evaluateNode(graph, out.id, env, nodeKeys(graph, env, settingsKey), signal);
    return encodePng(px ?? transparent(env.width, env.height), { priority: "background", signal });
  });
};

/**
 * Every node's picture at preview size, for the graph editor: `onNode` hears
 * each as it is ready (null: an empty picture), in the order they are drawn.
 */
export const previewGraph = async (
  el: SmartObjectElement,
  graph: NodeGraph,
  design: LabelDesign,
  number: number,
  maxPx: number,
  onNode: (id: string, px: Pixels | null) => void,
  signal?: AbortSignal
): Promise<void> => {
  const env = graphEnv({ ...el, graph }, design, number, { maxPx, priority: "interactive", signal });
  const keys = nodeKeys(graph, env, settingsKey);
  for (const id of topoOrder(graph)) {
    if (signal?.aborted) return;
    try {
      onNode(id, await evaluateNode(graph, id, env, keys, signal));
    } catch (error) {
      if (isCancelled(error) || signal?.aborted) return;
      onNode(id, null);
    }
  }
};

/** The picture wired into a node's main input, at preview size: what a filter's dialog shows it working on. */
export const graphInputPixels = async (
  el: SmartObjectElement,
  graph: NodeGraph,
  nodeId: string,
  design: LabelDesign,
  number: number,
  maxPx: number
): Promise<{ px: Pixels; pxScale: number; pad: number } | null> => {
  const node = graph.nodes.find((n) => n.id === nodeId);
  const port = node ? MAIN_PORT[node.kind] : null;
  const from = port ? inputOf(graph, nodeId, port) : null;
  if (!from) return null;
  const env = graphEnv({ ...el, graph }, design, number, { maxPx, priority: "interactive" });
  const px = await evaluateNode(graph, from, env, nodeKeys(graph, env, settingsKey));
  return px ? { px, pxScale: env.pxScale, pad: env.pad } : null;
};

/* -------------------------------------------------------------------------
 * Cache
 * ---------------------------------------------------------------------- */

const RESULT_LIMIT = 24;
const PIXEL_LIMIT = 6;
const results = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();
const contentPixels = new Map<string, Pixels>();
/** The last finished picture per layer (and serial number, if it shows one), shown while a newer one renders. */
const lastGood = new Map<string, { url: string; bleed: Bleed }>();
const goodKey = (el: SmartObjectElement, design: Pick<LabelDesign, "smartObjects">, number: number) => {
  const source = findSource(design.smartObjects, el.sourceId);
  // Never show one label's number on another while it renders.
  return source && usesNumber(source, design.smartObjects) ? `${el.id}|${number}` : el.id;
};

const remember = <V>(map: Map<string, V>, key: string, value: V, limit: number) => {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) map.delete(map.keys().next().value as string);
};

/** The render each layer's on-screen picture is waiting for, by layer id. */
const rendering = new Map<string, Promise<unknown>>();

/** The cached picture for this smart object as it is now, or undefined if it has not been rendered. */
export const peekSmartRender = (el: SmartObjectElement, design: Pick<LabelDesign, "smartObjects">, number: number): string | null | undefined => {
  const key = smartRenderKey(el, design, number);
  return key ? results.get(key) : undefined;
};

/** Forget everything (tests). */
export const clearSmartRenders = () => {
  results.clear();
  inflight.clear();
  contentPixels.clear();
  lastGood.clear();
  rendering.clear();
};

/** Render every filtered smart object in a design first — needed before the design itself is rasterised. */
export const ensureSmartRenders = async (design: LabelDesign, number: number, depth = 0): Promise<void> => {
  if (depth > 8) return;
  const jobs = design.elements
    .filter((e): e is SmartObjectElement => isSmartObject(e) && isEffectivelyVisible(e, design.groups) && hasActiveFilters(e))
    .map((e) => renderSmartObject(e, design, number, depth));
  await Promise.all(jobs);
};

/**
 * The smart object's contents, unfiltered, as pixels the size of
 * `renderSize(el)` — what its first smart filter works on.
 */
export const smartContentPixels = async (
  el: SmartObjectElement,
  design: LabelDesign,
  number: number,
  depth = 0
): Promise<Pixels | null> => {
  const source = findSource(design.smartObjects, el.sourceId);
  if (!source) return null;
  const { width, height } = renderSize(el);
  const numbered = usesNumber(source, design.smartObjects);
  const pxKey = `${contentKey(source, design.smartObjects)}|${width}x${height}|${numbered ? number : ""}`;
  const hit = contentPixels.get(pxKey);
  if (hit) return hit;
  const content = contentDesign(source, design);
  const n = numbered ? number : 1;
  await ensureSmartRenders(content, n, depth + 1);
  const px = await rasterizeDesign(content, { width, height, number: n });
  if (px) remember(contentPixels, pxKey, px, PIXEL_LIMIT);
  return px;
};

/**
 * The smart object with its smart filters applied, as a PNG data URL the
 * size of `renderSize(el)` plus `smartBleed(el).px` on every side. Null when it can't be drawn here (no canvas).
 */
export const renderSmartObject = (el: SmartObjectElement, design: LabelDesign, number: number, depth = 0): Promise<string | null> => {
  const key = smartRenderKey(el, design, number);
  const source = findSource(design.smartObjects, el.sourceId);
  if (!key || !source) return Promise.resolve(null);
  if (results.has(key)) return Promise.resolve(results.get(key) ?? null);
  const running = inflight.get(key);
  if (running) return running;
  const job = (async (): Promise<string | null> => {
    if (el.graph) return renderGraph(el, el.graph, design, number, depth);
    const { pxScale } = renderSize(el);
    const px = await smartContentPixels(el, design, number, depth);
    if (!px) return null;
    // Room around the box for blurs to spread into; the mask's edge carries on outwards.
    const pad = smartBleed(el).px;
    const stack = activeFilters(el.filters, el.filtersEnabled !== false);
    // Everything from here happens in a worker: the room, the mask, the filters and the PNG. It waits its
    // turn behind whatever the user is doing right now, and shows in the progress indicator while it runs.
    const out = await withActivity(tr("smartRender.smartFilters"), el.name, ({ signal, onProgress }) =>
      renderPixels(
        {
          // The contents stay in the cache: the worker gets a copy.
          img: px,
          grow: pad,
          stack,
          maskSrc: el.filterMask?.enabled ? el.filterMask.src : undefined,
          pxScale,
          encode: true,
        },
        { priority: "background", signal, onProgress }
      )
    );
    return out.url ?? null;
  })().then(
    (url) => {
      inflight.delete(key);
      remember(results, key, url, RESULT_LIMIT);
      if (url) {
        const { x, y } = smartBleed(el);
        lastGood.set(goodKey(el, design, number), { url, bleed: { x, y } });
      }
      return url;
    },
    (error: unknown) => {
      inflight.delete(key);
      // Cancelled from the progress indicator: not a failure to remember — it renders again when next asked for.
      if (!isCancelled(error)) remember(results, key, null, RESULT_LIMIT);
      return null;
    }
  );
  inflight.set(key, job);
  return job;
};

/**
 * For the Label component: the filtered picture to show, re-rendering once
 * it is ready. While a new one renders the previous picture stays up, so
 * dragging a slider doesn't flash the unfiltered contents.
 */
export const useSmartRender = (el: SmartObjectElement, design: LabelDesign, number: number) => {
  const key = smartRenderKey(el, design, number);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!key || results.has(key)) return;
    let live = true;
    // A short pause lets a burst of changes (a slider drag) settle first. And
    // one render per layer at a time: while one runs, only the newest request
    // waits for it — the ones in between are never started, so a slow filter
    // can't fall further and further behind the slider.
    const start = () => {
      if (!live) return;
      const job = renderSmartObject(el, design, number);
      rendering.set(el.id, job);
      void job.then(() => {
        if (rendering.get(el.id) === job) rendering.delete(el.id);
        if (live) bump();
      });
    };
    const timer = window.setTimeout(() => {
      const running = rendering.get(el.id);
      if (running) void running.then(start, start);
      else start();
    }, 40);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // The key captures everything about el and design that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!key) return { url: null, pending: false, bleed: NO_BLEED };
  const done = results.get(key);
  if (done) return { url: done, pending: false, bleed: smartBleed(el) as Bleed };
  // The previous picture, laid out with the margin it was rendered with.
  const prev = lastGood.get(goodKey(el, design, number));
  return { url: prev?.url ?? null, pending: done === undefined, bleed: prev?.bleed ?? NO_BLEED };
};
