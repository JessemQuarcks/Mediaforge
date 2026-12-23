/**
 * Copy, paste and clear a layer's style: everything the Layer Style dialog
 * edits, taken as one thing. That is the layer's opacity and its `layerStyle`
 * — blend mode, fill opacity, channels, knockout, Blend If, and every effect
 * (all its strokes, the shadows and glows, bevel, satin, the colour,
 * gradient and pattern overlays), switched on or off as they are.
 *
 * Not part of it: what the layer is or shows (its content, size, mask, the
 * image adjustments listed under an image layer), which stays the layer's own.
 */
import type { LabelElement, LayerStyle } from "../types";
import { isAdjustmentLayer } from "./adjustments";
import { tidyStyle } from "./layerStyle";
import { sameSettings } from "./sameSettings";

/** A copied style, and the layer it came from (for what the menus and messages say). */
export interface CopiedStyle {
  /** percent */
  opacity: number;
  layerStyle?: LayerStyle;
  /** The name of the layer it was copied from. */
  from: string;
}

type Styled = Pick<LabelElement, "opacity" | "layerStyle">;

/** The style as it is kept: opacity 100 and an empty style are the defaults, and are left unset. */
const normal = (s: Styled): { opacity?: number; layerStyle?: LayerStyle } => {
  const layerStyle = s.layerStyle ? tidyStyle(s.layerStyle) : undefined;
  const opacity = s.opacity === undefined || s.opacity === 100 ? undefined : s.opacity;
  return { ...(opacity !== undefined ? { opacity } : {}), ...(layerStyle ? { layerStyle } : {}) };
};

/** Whether a layer has any style at all to copy or clear — an effect (even one switched off), a blending option, or an opacity below 100%. */
export const hasLayerStyle = (el: Styled): boolean => Object.keys(normal(el)).length > 0;

/** Copy a layer's style: a deep copy, so later edits to the layer leave it alone. */
export const copyStyle = (el: Styled & Pick<LabelElement, "name">): CopiedStyle => {
  const n = normal(el);
  return { opacity: n.opacity ?? 100, ...(n.layerStyle ? { layerStyle: structuredClone(n.layerStyle) } : {}), from: el.name };
};

/**
 * What pasting `style` does to `target`: it takes the style whole, in place
 * of its own. An adjustment layer has no pixels of its own to style, so it
 * takes only the blend mode and opacity (as its Layer Style dialog allows).
 * Each layer gets its own copy, so restyling one later leaves the rest alone.
 */
export const pastedStyle = (style: Pick<CopiedStyle, "opacity" | "layerStyle">, target: LabelElement): Partial<LabelElement> => {
  const layerStyle = isAdjustmentLayer(target)
    ? style.layerStyle?.blendMode
      ? tidyStyle({ blendMode: style.layerStyle.blendMode })
      : undefined
    : style.layerStyle
      ? structuredClone(style.layerStyle)
      : undefined;
  return { opacity: style.opacity === 100 ? undefined : style.opacity, layerStyle };
};

/** What clearing a layer's style does: no effects, normal blending, fully opaque — a plain layer. */
export const CLEARED_STYLE: Partial<LabelElement> = { opacity: undefined, layerStyle: undefined };

/** Whether patching `el` with `patch` (from `pastedStyle` or `CLEARED_STYLE`) would change nothing. */
export const styleUnchanged = (el: LabelElement, patch: Partial<LabelElement>): boolean =>
  sameSettings(normal(el), normal({ opacity: patch.opacity, layerStyle: patch.layerStyle }));

/**
 * The patches that paste `style` onto every layer in `targets` — leaving out
 * the layers it would not change, so a paste that changes nothing is no undo
 * step. (Clearing: pass `null`.)
 */
export const styleChanges = (style: Pick<CopiedStyle, "opacity" | "layerStyle"> | null, targets: readonly LabelElement[]): Record<string, Partial<LabelElement>> => {
  const out: Record<string, Partial<LabelElement>> = {};
  for (const el of targets) {
    const patch = style ? pastedStyle(style, el) : CLEARED_STYLE;
    if (!styleUnchanged(el, patch)) out[el.id] = patch;
  }
  return out;
};
