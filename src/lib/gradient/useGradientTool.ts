/**
 * The Gradient tool for the editor: what a drag across the canvas lands on,
 * what is shown while it is dragged, and what is written when it is let go.
 *
 * A drag goes, in this order, to:
 *
 *  1. the selected gradient fill layer — its line is moved, nothing else
 *     about it changes, so it can be dragged again any time;
 *  2. the layer mask (or alpha channel) being painted on — the gradient goes
 *     in as greys;
 *  3. a new gradient fill layer, when the tool is set to leave one;
 *  4. the selected pixel layer (or a new one), as pixels.
 *
 * In every case the selection limits where it lands, and the fill follows
 * the pointer: the label is drawn with the gradient in place (`applyPreview`)
 * without the design being touched until the button is let go.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import type { AdjustmentElement, Gradient, GradientLine, GradientStyle, LabelDesign, LabelElement, LayerMask } from "../../types";
import type { PaintTarget } from "../../components/Canvas";
import type { GradientDragLine } from "../../components/GradientTool";
import type { SelectionApi } from "../selection/useSelection";
import { encodeRgbaPng } from "../selection/pixels";
import { maskFromPixels, selectionToMaskPixels } from "../masks";
import { createElement } from "../defaults";
import { gradientFillSpan, renderGradient } from "../gradients";
import { BLEND_MODES as LAYER_BLEND_MODES } from "../layerStyle";
import { targetGrid } from "../paths/paint";
import type { Rgba } from "../fill/blend";
import { compositeFill, greyRgba } from "../fill/blend";
import { applyFill, coverageBounds, fullCoverage, gridOf, selectionCoverage, targetPixels } from "../fill/engine";
import { applyAffine } from "../fill/patterns";
import type { GradientToolSettings } from "./settings";
import { tr } from "../../i18n";

/** The id of the stand-in layer that shows a gradient while it is dragged. Never saved. */
export const GRADIENT_PREVIEW_ID = "gradient-preview";

/** The most pixels a mask is previewed at while dragging; the real fill is at full size. */
const PREVIEW_MASK_PIXELS = 160_000;

export interface GradientToolDeps {
  design: LabelDesign;
  /** The one selected layer, if exactly one is. */
  selected: LabelElement | null;
  sel: SelectionApi;
  settings: GradientToolSettings;
  /** The brush is on a layer mask or an alpha channel: the gradient goes there too. */
  onMask: boolean;
  /** What a fill paints on (the selected pixel layer, its mask, or a new layer); null cancels. */
  beginPaint: () => PaintTarget | null;
  commitPaint: (target: PaintTarget, src: string, label?: string) => unknown;
  addElement: (type: "adjustment", overrides: Partial<LabelElement>) => string | null;
  /** Patch layers as one undo step; calls sharing `key` join it. */
  patchElements: (patches: Record<string, Partial<LabelElement>>, key: string, label?: string) => void;
  batch: <T>(label: string, fn: () => T) => T;
  notify: (tone: "info" | "error", message: string) => void;
}

/** The gradient fill layer a drag would re-lay, if that is what is selected. */
export const gradientFillLayer = (el: LabelElement | null): (AdjustmentElement & { adjustment: { kind: "gradientFill" } }) | null =>
  el?.type === "adjustment" && el.adjustment.kind === "gradientFill" ? (el as AdjustmentElement & { adjustment: { kind: "gradientFill" } }) : null;

/** A line on the label (mm) as fractions of a layer's box. */
export const lineInBox = (line: GradientDragLine, box: { x: number; y: number; width: number; height: number }): GradientLine => {
  const w = Math.max(box.width, 1e-6);
  const h = Math.max(box.height, 1e-6);
  const r = (v: number) => Math.round(v * 1e5) / 1e5;
  return { x1: r((line.a.x - box.x) / w), y1: r((line.a.y - box.y) / h), x2: r((line.b.x - box.x) / w), y2: r((line.b.y - box.y) / h) };
};

/** What the label is drawn with while a gradient is dragged. */
type Preview =
  | { kind: "line"; id: string; line: GradientLine }
  | { kind: "overlay"; element: AdjustmentElement; above: string | null }
  | { kind: "mask"; id: string; mask: LayerMask };

/** One drag, from its first move to its release. */
type Session =
  | { kind: "line"; id: string }
  | { kind: "overlay"; base: AdjustmentElement; above: string | null; newLayer: boolean }
  | { kind: "mask"; target: PaintTarget; low: { target: PaintTarget; base: Rgba | null; cov: Uint8ClampedArray | null } | null };

const fillOf = (s: { gradient: Gradient; style: GradientStyle; reverse: boolean }, line: GradientLine) =>
  ({ kind: "gradientFill", gradient: s.gradient, style: s.style, angle: 0, scale: 100, reverse: s.reverse, line }) as const;

export const useGradientTool = (deps: GradientToolDeps) => {
  const latest = useRef(deps);
  latest.current = deps;
  const [preview, setPreview] = useState<Preview | null>(null);
  const session = useRef<Session | null>(null);
  const busy = useRef(false);

  const fillLayer = deps.onMask ? null : gradientFillLayer(deps.selected);

  /** The line shown with handles: the selected gradient fill layer's, on the label. */
  const line = useMemo<GradientDragLine | null>(() => {
    if (!fillLayer) return null;
    const span = gradientFillSpan(fillLayer.adjustment, fillLayer.width, fillLayer.height);
    return { a: { x: fillLayer.x + span.ax, y: fillLayer.y + span.ay }, b: { x: fillLayer.x + span.bx, y: fillLayer.y + span.by } };
  }, [fillLayer]);

  /** The stand-in fill layer for a gradient on its way to pixels or to a new fill layer. */
  const standIn = (d: GradientToolDeps, newLayer: boolean): { base: AdjustmentElement; above: string | null } => {
    // Pixels land on the selected pixel layer, so the gradient is shown in its box; anything else is the whole label.
    const onto = !newLayer && d.selected?.type === "raster" ? d.selected : null;
    const made = createElement("adjustment", d.design) as AdjustmentElement;
    const s = d.settings;
    const mode = LAYER_BLEND_MODES.find((m) => m === s.blendMode);
    const base: AdjustmentElement = {
      ...made,
      id: GRADIENT_PREVIEW_ID,
      ...(onto ? { x: onto.x, y: onto.y, width: onto.width, height: onto.height, rotation: onto.rotation } : {}),
      adjustment: fillOf(s, { x1: 0, y1: 0, x2: 1, y2: 0 }),
      ...(s.opacity < 100 ? { opacity: s.opacity } : {}),
      ...(mode && mode !== "normal" ? { layerStyle: { blendMode: mode } } : {}),
    };
    if (d.sel.hasSelection && d.sel.selection) {
      const px = selectionToMaskPixels(d.sel.selection, base);
      base.mask = maskFromPixels(px.data, px.pxWidth, px.pxHeight);
    }
    return { base, above: d.selected?.id ?? null };
  };

  const begin = (d: GradientToolDeps): Session | null => {
    const layer = d.onMask ? null : gradientFillLayer(d.selected);
    if (layer) return { kind: "line", id: layer.id };
    if (d.onMask) {
      // On a mask or channel this neither makes a layer nor says anything: it is safe to ask now.
      const target = d.beginPaint();
      if (!target || target.kind !== "mask") return null;
      const s: Session = { kind: "mask", target, low: null };
      // A channel isn't a layer's mask: there is nothing on the label to show it on until it lands.
      if (!target.channel) {
        const k = Math.min(1, Math.sqrt(PREVIEW_MASK_PIXELS / Math.max(1, target.pxWidth * target.pxHeight)));
        const small: PaintTarget = { ...target, pxWidth: Math.max(1, Math.round(target.pxWidth * k)), pxHeight: Math.max(1, Math.round(target.pxHeight * k)) };
        const low = { target: small, base: null as Rgba | null, cov: null as Uint8ClampedArray | null };
        s.low = low;
        void targetPixels(small).then((base) => {
          low.base = base;
          low.cov = d.sel.hasSelection && d.sel.selection ? selectionCoverage(small, d.sel.selection) : fullCoverage(small.pxWidth, small.pxHeight);
        });
      }
      return s;
    }
    return { kind: "overlay", ...standIn(d, d.settings.fillLayer), newLayer: d.settings.fillLayer };
  };

  /** The gradient over a paint target's own pixels, laid as the tool is set to. */
  const paintOn = (target: PaintTarget, base: Rgba, cov: Uint8ClampedArray, drag: GradientDragLine, s: GradientToolSettings): Rgba | null => {
    const grid = targetGrid(target);
    const bounds = coverageBounds(cov, grid.pxWidth, grid.pxHeight);
    if (!bounds) return null;
    const a = grid.toPx(drag.a);
    const b = grid.toPx(drag.b);
    const fill = renderGradient(grid.pxWidth, grid.pxHeight, s.gradient, s.style, s.reverse, { ax: a.x, ay: a.y, bx: b.x, by: b.y }, bounds);
    return compositeFill(base, target.kind === "mask" ? greyRgba(fill) : fill, cov, { mode: s.blendMode, opacity: s.opacity, preserveTransparency: false });
  };

  const show = (s: Session, drag: GradientDragLine, d: GradientToolDeps) => {
    if (s.kind === "line") {
      const layer = d.design.elements.find((e) => e.id === s.id);
      if (layer) setPreview({ kind: "line", id: s.id, line: lineInBox(drag, layer) });
    } else if (s.kind === "overlay") {
      const element = { ...s.base, adjustment: fillOf(d.settings, lineInBox(drag, s.base)) };
      setPreview({ kind: "overlay", element, above: s.above });
    } else if (s.low?.base && s.low.cov) {
      const out = paintOn(s.low.target, s.low.base, s.low.cov, drag, d.settings);
      const el = s.target.element;
      if (out && el.mask) setPreview({ kind: "mask", id: el.id, mask: { ...el.mask, src: encodeRgbaPng(out), pxWidth: out.width, pxHeight: out.height } });
    }
  };

  /** Write a gradient into pixels: the selected pixel layer, a new one, a mask or a channel. */
  const paint = async (target: PaintTarget, drag: GradientDragLine, d: GradientToolDeps): Promise<boolean> => {
    const grid = gridOf(target);
    const base = await targetPixels(target);
    if (!base) {
      d.notify("error", tr("fill.useFill.couldntReadThisLayersPixelsIn"));
      return false;
    }
    const cov = d.sel.hasSelection && d.sel.selection ? selectionCoverage(target, d.sel.selection) : fullCoverage(grid.width, grid.height);
    const bounds = coverageBounds(cov, grid.width, grid.height);
    if (!bounds) {
      d.notify("info", tr("fill.useFill.theAreaToFillDoesntTouch"));
      return false;
    }
    const a = applyAffine(grid.toPx, drag.a.x, drag.a.y);
    const b = applyAffine(grid.toPx, drag.b.x, drag.b.y);
    const s = d.settings;
    const fill = renderGradient(grid.width, grid.height, s.gradient, s.style, s.reverse, { ax: a.x, ay: a.y, bx: b.x, by: b.y }, bounds);
    const src = applyFill({ target, base, cov, fill, settings: { blendMode: s.blendMode, opacity: s.opacity, preserveTransparency: false } });
    await d.commitPaint(target, src, tr("common.gradient"));
    return true;
  };

  const finish = async (s: Session, drag: GradientDragLine, d: GradientToolDeps) => {
    const label = tr("common.gradient");
    if (s.kind === "line") {
      const layer = gradientFillLayer(d.design.elements.find((e) => e.id === s.id) ?? null);
      if (layer) d.patchElements({ [layer.id]: { adjustment: { ...layer.adjustment, line: lineInBox(drag, layer) } } as Partial<LabelElement> }, `gradient-line:${Date.now()}`, label);
      return;
    }
    if (s.kind === "overlay" && s.newLayer) {
      const n = d.design.elements.filter((e) => gradientFillLayer(e)).length + 1;
      const { id: _id, ...rest } = { ...s.base, adjustment: fillOf(d.settings, lineInBox(drag, s.base)) };
      void _id;
      d.batch(tr("gradient.newGradientFillLayer"), () => {
        const id = d.addElement("adjustment", { ...rest, name: n > 1 ? `${label} ${n}` : label } as Partial<LabelElement>);
        if (!id) d.notify("error", tr("app.thisDesignHasReachedItsLayer"));
        // The selection is the new layer's mask now.
        else if (rest.mask) d.sel.deselect();
      });
      return;
    }
    const target = s.kind === "mask" ? s.target : d.beginPaint();
    if (!target) return;
    try {
      await paint(target, drag, d);
    } catch (e) {
      d.notify("error", e instanceof Error ? e.message : tr("fill.useFill.theFillFailed"));
    }
  };

  /** A drag across the canvas with the Gradient tool. */
  const onDrag = useCallback((drag: GradientDragLine, phase: "move" | "end") => {
    const d = latest.current;
    if (busy.current) return;
    if (!session.current) session.current = begin(d);
    const s = session.current;
    if (!s) return;
    if (phase === "move") {
      show(s, drag, d);
      return;
    }
    session.current = null;
    // A drag of no length says nothing about direction.
    if (Math.hypot(drag.b.x - drag.a.x, drag.b.y - drag.a.y) < 1e-3) {
      setPreview(null);
      return;
    }
    busy.current = true;
    // What was shown stays until the real thing is there, so nothing flickers in between.
    void finish(s, drag, d).finally(() => {
      busy.current = false;
      setPreview(null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the latest deps through a ref
  }, []);

  const onCancel = useCallback(() => {
    session.current = null;
    setPreview(null);
  }, []);

  /** The design as the canvas should draw it: with the gradient being dragged in place. */
  const applyPreview = useCallback(
    (design: LabelDesign): LabelDesign => {
      if (!preview) return design;
      if (preview.kind === "overlay") {
        const at = preview.above ? design.elements.findIndex((e) => e.id === preview.above) : -1;
        const elements = [...design.elements];
        elements.splice(at < 0 ? elements.length : at + 1, 0, preview.element);
        return { ...design, elements };
      }
      return {
        ...design,
        elements: design.elements.map((e) => {
          if (e.id !== preview.id) return e;
          if (preview.kind === "mask") return { ...e, mask: preview.mask };
          const layer = gradientFillLayer(e);
          return layer ? ({ ...layer, adjustment: { ...layer.adjustment, line: preview.line } } as LabelElement) : e;
        }),
      };
    },
    [preview]
  );

  return { line, onDrag, onCancel, applyPreview, previewing: preview !== null };
};

export type GradientToolApi = ReturnType<typeof useGradientTool>;
