/**
 * The compare view: the label as it is now ("after") beside or instead of
 * an earlier or plainer version of it ("before"). This file is the part
 * that needs no React — what can be compared against, and how each "before"
 * is made from a design.
 *
 * A "before" is always a whole design, drawn by the same code that draws the
 * canvas, so what is compared is exactly what would have been on screen.
 */
import type { LabelDesign, LabelElement, LayerStyle } from "../../types";
import { isAdjustmentLayer } from "../adjustments";
import { ancestorChain } from "../layers";

/** What the label is compared against. */
export type CompareSource =
  /** The document as it was when it was first opened in this session. */
  | { kind: "original" }
  /** The document as a step of the undo history left it. */
  | { kind: "history"; id: number }
  /** A state the user pinned as a reference. */
  | { kind: "pin"; id: string }
  /** The label without the selected layers: what they add. */
  | { kind: "withoutSelected" }
  /** The selected layers without their filters, effects and styles. */
  | { kind: "plainSelected" }
  /** The whole label without adjustment layers, filters, effects and styles. */
  | { kind: "ungraded" }
  /** Another layer (usually a hidden original) shown in place of the selected ones. */
  | { kind: "layer"; id: string }
  /** Another open document. */
  | { kind: "design"; id: string };

/** The whole label as it was, the divider between the two, or the label as it is. */
export type CompareView = "before" | "split" | "after";

export interface CompareState {
  on: boolean;
  view: CompareView;
  source: CompareSource;
  /** Where the divider is, 0–1 across (or down) the label. */
  split: number;
  /** A vertical divider (before and after side by side) or a horizontal one. */
  orientation: "vertical" | "horizontal";
  /** Before on the right (or bottom) instead of the left (or top). */
  swapped: boolean;
}

export const DEFAULT_COMPARE: CompareState = {
  on: false,
  view: "split",
  source: { kind: "original" },
  split: 0.5,
  orientation: "vertical",
  swapped: false,
};

/** A source as the value of a picker option, and back. */
export const sourceKey = (s: CompareSource): string => ("id" in s ? `${s.kind}:${s.id}` : s.kind);
export const parseSource = (key: string): CompareSource | null => {
  const at = key.indexOf(":");
  const kind = at < 0 ? key : key.slice(0, at);
  const id = at < 0 ? "" : key.slice(at + 1);
  switch (kind) {
    case "original":
    case "withoutSelected":
    case "plainSelected":
    case "ungraded":
      return { kind };
    case "history": {
      const n = Number(id);
      return id && Number.isInteger(n) ? { kind, id: n } : null;
    }
    case "pin":
    case "layer":
    case "design":
      return id ? { kind, id } : null;
    default:
      return null;
  }
};

/** A state pinned as a reference: the design exactly as it was, kept for the session. */
export interface ComparePin {
  id: string;
  /** When it was pinned, ms. */
  at: number;
  design: LabelDesign;
}

export const MAX_PINS = 8;

/* -------------------------------------------------------------------------
 * Making a "before" out of the label as it is
 * ---------------------------------------------------------------------- */

/** The label with these layers switched off. */
export const withoutLayers = (design: LabelDesign, ids: string[]): LabelDesign => {
  const off = new Set(ids);
  if (!design.elements.some((e) => off.has(e.id) && e.visible)) return design;
  return { ...design, elements: design.elements.map((e) => (off.has(e.id) && e.visible ? ({ ...e, visible: false } as LabelElement) : e)) };
};

/** How a layer blends is how it sits in the picture, not something done to it: that much of its style stays. */
const blendingOnly = (style: LayerStyle | undefined): LayerStyle | undefined => {
  if (!style) return undefined;
  const { blendMode, fillOpacity, channels, knockout, blendIf } = style;
  const kept = { blendMode, fillOpacity, channels, knockout, blendIf };
  return Object.values(kept).some((v) => v !== undefined) ? (JSON.parse(JSON.stringify(kept)) as LayerStyle) : undefined;
};

/** Whether anything has been done to a layer that `plainLayer` would take away. */
export const hasEdits = (el: LabelElement): boolean => {
  const s = el.layerStyle;
  if (s && (s.dropShadow || s.innerShadow || s.outerGlow || s.innerGlow || s.bevel || s.satin || s.colorOverlay || s.gradientOverlay || s.patternOverlay || s.strokes?.length)) return true;
  if ("effects" in el && el.effects?.length) return true;
  return el.type === "smart" && el.filtersEnabled !== false && (!!el.filters?.some((f) => f.enabled) || !!el.graph);
};

/**
 * A layer as it was before anything was done to it: no smart filters or
 * filter graph, no effects, no layer styles. Its pixels, its mask, its
 * opacity and how it blends stay — they are the layer, not edits of it.
 */
export const plainLayer = (el: LabelElement): LabelElement => {
  if (!hasEdits(el)) return el;
  const out = { ...el, layerStyle: blendingOnly(el.layerStyle) } as LabelElement;
  if ("effects" in out) out.effects = undefined;
  if (out.type === "smart") out.filtersEnabled = false;
  return out;
};

/** The label with these layers plain (see `plainLayer`). */
export const withPlainLayers = (design: LabelDesign, ids: string[]): LabelDesign => {
  const plain = new Set(ids);
  if (!design.elements.some((e) => plain.has(e.id) && hasEdits(e))) return design;
  return { ...design, elements: design.elements.map((e) => (plain.has(e.id) ? plainLayer(e) : e)) };
};

/**
 * The label ungraded: every adjustment layer off (fill layers paint, and
 * stay), and every layer plain.
 */
export const ungraded = (design: LabelDesign): LabelDesign => {
  if (!design.elements.some((e) => (isAdjustmentLayer(e) && e.visible) || hasEdits(e))) return design;
  return {
    ...design,
    elements: design.elements.map((e) => (isAdjustmentLayer(e) ? (e.visible ? ({ ...e, visible: false } as LabelElement) : e) : plainLayer(e))),
  };
};

/**
 * The label with layer `id` showing in place of `instead` (the selected
 * layers): the usual way to look back at an original kept hidden beneath a
 * retouched copy. Null when the layer is gone.
 */
export const withLayerShown = (design: LabelDesign, id: string, instead: string[]): LabelDesign | null => {
  const target = design.elements.find((e) => e.id === id);
  if (!target) return null;
  const hide = new Set(instead.filter((x) => x !== id));
  // In a hidden group it would stay hidden: for this picture it steps out of the group, in the same place in the stack.
  const groups = design.groups ?? [];
  const inHidden = ancestorChain(target.groupId, groups).some((g) => groups.find((x) => x.id === g)?.visible === false);
  return {
    ...design,
    elements: design.elements.map((e) => {
      if (e.id === id) return { ...e, visible: true, ...(inHidden ? { groupId: undefined } : {}) } as LabelElement;
      return hide.has(e.id) && e.visible ? ({ ...e, visible: false } as LabelElement) : e;
    }),
  };
};

/* -------------------------------------------------------------------------
 * Laying a "before" over the label
 * ---------------------------------------------------------------------- */

/**
 * How a "before" of another size (another document, or a step before the
 * canvas was resized) lies over the label: scaled to fit inside it, centred.
 * `scale` multiplies the before's own millimetres; the offsets are in the
 * label's millimetres.
 */
export const fitOver = (before: { width: number; height: number }, label: { width: number; height: number }) => {
  const same = Math.abs(before.width - label.width) < 1e-6 && Math.abs(before.height - label.height) < 1e-6;
  if (same) return { scale: 1, x: 0, y: 0 };
  const scale = Math.min(label.width / Math.max(before.width, 1e-6), label.height / Math.max(before.height, 1e-6));
  return { scale, x: (label.width - before.width * scale) / 2, y: (label.height - before.height * scale) / 2 };
};

/** The divider's position kept on the label, a little in from either edge so its handle can always be caught. */
export const clampSplit = (v: number) => Math.min(0.98, Math.max(0.02, Number.isFinite(v) ? v : 0.5));

/**
 * The CSS `clip-path` that leaves the "before" picture showing on its side
 * of the divider. Undefined for the whole label.
 */
export const beforeClip = (state: Pick<CompareState, "view" | "split" | "orientation" | "swapped">): string | undefined => {
  if (state.view !== "split") return undefined;
  const pct = (v: number) => `${Math.round(v * 10000) / 100}%`;
  const p = clampSplit(state.split);
  if (state.orientation === "vertical") return state.swapped ? `inset(0 0 0 ${pct(p)})` : `inset(0 ${pct(1 - p)} 0 0)`;
  return state.swapped ? `inset(${pct(p)} 0 0 0)` : `inset(0 0 ${pct(1 - p)} 0)`;
};
