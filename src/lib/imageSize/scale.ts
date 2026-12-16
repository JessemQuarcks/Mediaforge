/**
 * A design scaled to a new print size, everything on it with it: as if the
 * whole label had been put through an enlarger.
 *
 * Every layer's box goes through the same fitting as Free Transform (so a
 * rotated, flipped or distorted layer stays exactly where it was in the
 * picture), and every length that belongs to a layer scales too: type size,
 * tracking, indents and paragraph spacing, borders and corner radii, the
 * effects' offsets and blurs and — with Scale Styles — the layer styles'
 * distances, sizes, strokes and pattern tiles. Guides, slices, saved paths,
 * annotations and animation frames move with the artwork.
 *
 * Proportional scaling is exact. Scaling width and height differently
 * stretches boxes along each axis; lengths that have no direction (type
 * size, a stroke's width) take the geometric mean of the two, so area is
 * kept.
 *
 * Not scaled: smart filter settings, which are in document pixels (1/300
 * inch) — as Photoshop leaves a smart filter's radius alone — and anything
 * already stored as fractions of its box (masks, vector masks, warps, image
 * crops, shape outlines, type on a path).
 *
 * Pixels are not touched here: see apply.ts.
 */
import type {
  Adjustment,
  AnimationFrame,
  Annotations,
  Border,
  LabelDesign,
  LabelElement,
  LayerEffect,
  LayerStyle,
  Typography,
} from "../../types";
import type { Pt } from "../transform";
import { apply, contentCorners, fitElement, scaling } from "../transform";
import { mapPath } from "../paths/bezier";

const BORDER_MAX_MM = 100;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

const scaleBorder = (b: Border, k: number): Border => ({ ...b, width: Math.min(BORDER_MAX_MM, r4(b.width * k)), radius: r4(b.radius * k) });

const scaleTypography = (t: Typography, k: number): Typography => {
  const out: Typography = { ...t, fontSize: r4(t.fontSize * k), letterSpacing: r4(t.letterSpacing * k) };
  for (const key of ["baselineShift", "indentLeft", "indentRight", "indentFirst", "spaceBefore", "spaceAfter"] as const) {
    if (t[key] !== undefined) out[key] = r4(t[key] * k);
  }
  return out;
};

const scaleEffects = (effects: LayerEffect[], sx: number, sy: number, k: number): LayerEffect[] =>
  effects.map((e) => {
    const out: LayerEffect = { ...e };
    if (e.kind === "blur") out.amount = r4(e.amount * k);
    if (e.offsetX !== undefined) out.offsetX = r4(e.offsetX * sx);
    if (e.offsetY !== undefined) out.offsetY = r4(e.offsetY * sy);
    if (e.radius !== undefined) out.radius = r4(e.radius * k);
    return out;
  });

/** Layer styles' lengths (mm) times k. */
export const scaleLayerStyle = (s: LayerStyle, k: number, sx = k, sy = k): LayerStyle => {
  const out: LayerStyle = { ...s };
  if (s.dropShadow) out.dropShadow = { ...s.dropShadow, distance: r4(s.dropShadow.distance * k), size: r4(s.dropShadow.size * k) };
  if (s.innerShadow) out.innerShadow = { ...s.innerShadow, distance: r4(s.innerShadow.distance * k), size: r4(s.innerShadow.size * k) };
  if (s.outerGlow) out.outerGlow = { ...s.outerGlow, size: r4(s.outerGlow.size * k) };
  if (s.innerGlow) out.innerGlow = { ...s.innerGlow, size: r4(s.innerGlow.size * k) };
  if (s.bevel) out.bevel = { ...s.bevel, size: r4(s.bevel.size * k), soften: r4(s.bevel.soften * k) };
  if (s.satin) out.satin = { ...s.satin, distance: r4(s.satin.distance * k), size: r4(s.satin.size * k) };
  if (s.patternOverlay) {
    const p = s.patternOverlay;
    out.patternOverlay = { ...p, pattern: { ...p.pattern, scale: r4(p.pattern.scale * k) }, offsetX: r4(p.offsetX * sx), offsetY: r4(p.offsetY * sy) };
  }
  if (s.strokes) out.strokes = s.strokes.map((st) => ({ ...st, size: r4(st.size * k) }));
  return out;
};

const scaleAdjustment = (a: Adjustment, k: number): Adjustment => {
  switch (a.kind) {
    case "patternFill":
      return { ...a, pattern: { ...a.pattern, scale: r4(a.pattern.scale * k) } };
    case "shadowsHighlights":
      return {
        ...a,
        ...(a.shadowRadius !== undefined ? { shadowRadius: r4(a.shadowRadius * k) } : {}),
        ...(a.highlightRadius !== undefined ? { highlightRadius: r4(a.highlightRadius * k) } : {}),
      };
    case "hdrToning":
      return { ...a, radius: r4(a.radius * k) };
    default:
      return a;
  }
};

export interface ScaleOptions {
  sx: number;
  sy: number;
  /** Scale layer styles too (Photoshop's Scale Styles). */
  scaleStyles: boolean;
}

/** One layer, scaled about the label's top-left corner. Pixels and pixel counts are left as they are. */
export const scaleElement = (el: LabelElement, { sx, sy, scaleStyles }: ScaleOptions): LabelElement => {
  const k = Math.sqrt(sx * sy);
  const m = scaling(sx, sy);
  const corners = contentCorners(el).map((p) => apply(m, p)) as ReturnType<typeof contentCorners>;
  const box = fitElement(el, corners);
  let next = { ...el, ...box } as LabelElement;
  // fitElement writes undefined for what it clears; leave no such keys behind.
  for (const key of ["flipX", "flipY", "distort"] as const) if (next[key] === undefined) delete next[key];
  if (scaleStyles && el.layerStyle) next = { ...next, layerStyle: scaleLayerStyle(el.layerStyle, k, sx, sy) };
  switch (next.type) {
    case "text":
    case "number":
      next = { ...next, typography: scaleTypography(next.typography, k) };
      break;
    case "shape":
      next = { ...next, border: scaleBorder(next.border, k) };
      break;
    case "adjustment":
      next = { ...next, adjustment: scaleAdjustment(next.adjustment, k) };
      break;
    default:
      break;
  }
  if ((next.type === "image" || next.type === "raster") && next.effects?.length) next = { ...next, effects: scaleEffects(next.effects, sx, sy, k) };
  return next;
};

/**
 * Where an animation frame's remembered position goes: its box's top-left,
 * re-found from the box's centre so a resized layer stays centred where it
 * was. `before` and `after` are the layer's box before and after.
 */
const movedFramePosition = (
  at: { x: number; y: number },
  before: { width: number; height: number },
  after: { width: number; height: number },
  map: (p: Pt) => Pt
) => {
  const c = map({ x: at.x + before.width / 2, y: at.y + before.height / 2 });
  return { x: r4(c.x - after.width / 2), y: r4(c.y - after.height / 2) };
};

/**
 * Annotations and animation frames moved by `map` (label mm → label mm),
 * for a design whose layers went from `beforeEls` to `afterEls`. Shared with
 * the canvas crop, which moves the artwork the same way.
 */
export const moveDesignExtras = (
  design: Pick<LabelDesign, "annotations" | "animation">,
  map: (p: Pt) => Pt,
  beforeEls: LabelElement[],
  afterEls: LabelElement[]
): Pick<LabelDesign, "annotations" | "animation"> => {
  const out: Pick<LabelDesign, "annotations" | "animation"> = {};
  const a = design.annotations;
  if (a) {
    const pt = (p: { x: number; y: number }) => {
      const q = map(p);
      return { x: r4(q.x), y: r4(q.y) };
    };
    const next: Annotations = {
      measures: a.measures.map((m) => ({ ...m, a: pt(m.a), b: pt(m.b), ...(m.c ? { c: pt(m.c) } : {}) })),
      counts: a.counts.map((c) => ({ ...c, ...pt(c) })),
      notes: a.notes.map((n) => ({ ...n, ...pt(n) })),
    };
    out.annotations = next;
  }
  if (design.animation) {
    const before = new Map(beforeEls.map((e) => [e.id, e]));
    const after = new Map(afterEls.map((e) => [e.id, e]));
    const frames: AnimationFrame[] = design.animation.frames.map((f) => ({
      ...f,
      layers: Object.fromEntries(
        Object.entries(f.layers).map(([id, l]) => {
          const b = before.get(id);
          const c = after.get(id);
          return [id, b && c ? { ...l, ...movedFramePosition(l, b, c, map) } : l];
        })
      ),
    }));
    out.animation = { ...design.animation, frames };
  }
  return out;
};

/** The design at its new print size. Its resolution and pixels are the caller's to set. */
export const scaleDesign = (design: LabelDesign, opts: ScaleOptions): LabelDesign => {
  const { sx, sy } = opts;
  if (sx === 1 && sy === 1) return design;
  const k = Math.sqrt(sx * sy);
  const map = (p: Pt): Pt => ({ x: p.x * sx, y: p.y * sy });
  const elements = design.elements.map((el) => scaleElement(el, opts));
  const next: LabelDesign = {
    ...design,
    width: r6(design.width * sx),
    height: r6(design.height * sy),
    border: scaleBorder(design.border, k),
    elements,
    ...moveDesignExtras(design, map, design.elements, elements),
  };
  if (!design.annotations) delete next.annotations;
  if (!design.animation) delete next.animation;
  if (design.guides) next.guides = design.guides.map((g) => ({ ...g, position: r4(g.position * (g.orientation === "vertical" ? sx : sy)) }));
  if (design.slices) next.slices = design.slices.map((s) => ({ ...s, x: r4(s.x * sx), y: r4(s.y * sy), width: r4(s.width * sx), height: r4(s.height * sy) }));
  if (design.paths) next.paths = design.paths.map((p) => ({ ...p, path: mapPath(p.path, (q) => ({ x: r4(q.x * sx), y: r4(q.y * sy) })) }));
  return next;
};
