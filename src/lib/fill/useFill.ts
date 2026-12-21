/**
 * Fill commands for the editor: Edit ▸ Fill…, the quick-fill keys, Fill
 * Path, the Paint Bucket and Define Pattern. One place decides what a fill
 * paints on, which area it covers and what it is made of, so all of them
 * behave alike and share their settings.
 */
import type { ActionCommand } from "../actions/model";
import { useCallback, useMemo, useRef, useState } from "react";
import type { LabelDesign, LabelElement, RasterElement, VectorPath } from "../../types";
import { DEFAULT_PATTERN } from "../gradients";
import type { PaintTarget } from "../../components/Canvas";
import type { SelectionApi } from "../selection/useSelection";
import { selectionBounds, boundsToMm } from "../selection/mask";
import { composeRgba } from "../selection/compose";
import { decodeToRgba, encodePhoto, encodeRgbaPng, rgbaToCanvas } from "../selection/pixels";
import { outlineOf } from "../transform";
import { isAdjustmentLayer } from "../adjustments";
import type { PatternSource } from "./patternMaker";
import { resizeWrap } from "./patternMaker";
import type { Pt } from "../paths/bezier";
import type { Rgba } from "./blend";
import type { FillSettings, PatternTiling } from "./settings";
import { DEFAULT_FILL, solidColorOf, tilingOf } from "./settings";
import type { CustomPattern, PatternTile } from "./patterns";
import { applyAffine, CUSTOM_TILE_MAX_PX, MAX_CUSTOM_PATTERNS, PATTERN_SRC_MAX, presetTile } from "./patterns";
import { addPreset, deletePresets, nameKey, patternIdOf, patternPresetId, presetsOf, renamePreset, uniqueName, updatePatternData, useLibrary } from "../presets/library";
import {
  applyFill,
  bucketCoverage,
  bucketCoverageFromLabel,
  contentAwareToFill,
  coverageBounds,
  fullCoverage,
  gridOf,
  intersectCoverage,
  pathCoverage,
  patternFill,
  planContentAware,
  pxPerMmOf,
  selectionCoverage,
  solidFill,
  targetPixels,
} from "./engine";
import type { Bounds, Grid } from "./engine";
import { runContentAware } from "./contentAwareRunner";
import { isCancelled } from "../jobs";
import { withActivity } from "../jobs/activity";
import { tr } from "../../i18n";

export interface FillDeps {
  design: LabelDesign;
  previewNumber: number;
  sel: SelectionApi;
  settings: FillSettings;
  setSettings: (patch: Partial<FillSettings>) => void;
  colors: { foreground: string; background: string };
  /** What a fill paints on (the selected pixel layer, its mask, or a new layer); null cancels. */
  beginPaint: () => PaintTarget | null;
  /** Write the fill's pixels as one undo step called `label`. */
  commitPaint: (target: PaintTarget, src: string, label?: string) => void;
  newPixelLayer: () => RasterElement | null;
  notify: (tone: "info" | "error", message: string) => void;
  /** The AI server's prompt-free removal of the selection; null when it isn't available. */
  aiRemove: (() => void) | null;
  /** Run an edit that is a recordable command (see lib/actions). Optional: without it, nothing is recorded. */
  asCommand?: <T>(cmd: ActionCommand, fn: () => T) => T;
}

/** Where a fill goes: the whole target or selection, or a path's area. */
export type FillArea = { kind: "selection" } | { kind: "path"; path: VectorPath; featherMm: number; antiAlias: boolean };

const blank = (w: number, h: number): Rgba => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });

/** The Pattern Maker reads its picture at most this many pixels along the longer side. */
const MAKER_CAPTURE_PX = 768;
/** A made pattern is kept in at most about this much browser storage (the library shares it with the designs). */
export const PATTERN_BUDGET = 900_000;

/**
 * A made tile as compact a picture as keeps it: WebP where the browser
 * writes it (it keeps transparency), else PNG — whichever is smaller —
 * shrunk (repeating, so still without a seam) until it fits the budget.
 * Null if even a small one doesn't.
 */
const compactTile = (img: Rgba): string | null => {
  let tile = img;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const canvas = rgbaToCanvas(tile);
    const webp = canvas ? encodePhoto(canvas) : "";
    const png = encodeRgbaPng(tile);
    const best = webp.startsWith("data:image/webp") && webp.length < png.length ? webp : png;
    if (best.length <= Math.min(PATTERN_BUDGET, PATTERN_SRC_MAX)) return best;
    if (Math.max(tile.width, tile.height) < 48) return null;
    tile = resizeWrap(tile, Math.max(8, Math.round(tile.width * 0.8)), Math.max(8, Math.round(tile.height * 0.8)));
  }
  return null;
};

export const useFill = (deps: FillDeps) => {
  const latest = useRef(deps);
  latest.current = deps;
  const [busy, setBusy] = useState<string | null>(null);
  // The defined patterns are the preset library's Patterns: one list, whichever window changes it.
  const library = useLibrary();
  const patterns = useMemo(
    () => presetsOf(library, "pattern").map((p): CustomPattern => ({ id: patternIdOf(p), name: p.name, ...p.data, ...(p.group ? { group: p.group } : {}), created: p.created })),
    [library]
  );

  const patternsRef = useRef(patterns);
  patternsRef.current = patterns;

  /** The label as RGBA over `rect` (mm), every visible layer and the background. */
  const renderLabel = useCallback(async (rect: { x: number; y: number; width: number; height: number }, pxPerMm: number) => {
    const { design, previewNumber } = latest.current;
    return composeRgba(design, { rect, pxPerMm, background: true, number: previewNumber });
  }, []);

  /** The tile for the chosen pattern, at a resolution that suits the target. */
  const resolveTile = useCallback(async (s: FillSettings, grid: Grid): Promise<PatternTile | null> => {
    const ref = s.pattern.pattern;
    const scale = s.pattern.scale / 100;
    const perMm = pxPerMmOf(grid);
    if (ref.type === "preset") {
      const mm = Math.max(0.2, ref.spec.scale);
      return { img: presetTile(ref.spec, Math.min(1024, Math.max(8, mm * scale * perMm))), widthMm: mm, heightMm: mm, seamless: true };
    }
    const custom = patternsRef.current.find((p) => p.id === ref.id);
    if (!custom) return null;
    const img = await decodeToRgba(custom.src);
    return img ? { img, widthMm: custom.widthMm, heightMm: custom.heightMm } : null;
  }, []);

  /** Where a fill goes, in the target's pixels. */
  const areaOf = (target: PaintTarget, area: FillArea, grid: Grid): Uint8ClampedArray => {
    const { sel } = latest.current;
    if (area.kind === "path") return pathCoverage(target, area.path, area.antiAlias, area.featherMm);
    if (sel.hasSelection && sel.selection) return selectionCoverage(target, sel.selection);
    return fullCoverage(grid.width, grid.height);
  };

  /** The content-aware fill pixels over the target's grid. */
  const contentAware = async (
    s: FillSettings,
    base: Rgba,
    grid: Grid,
    cov: Uint8ClampedArray,
    ownPixels: boolean
  ): Promise<Rgba | null> => {
    const ca = s.contentAware;
    const b = coverageBounds(cov, grid.width, grid.height);
    if (!b) return null;
    const perMm = pxPerMmOf(grid);
    const margin = ca.samplingMargin * perMm;
    let plan;
    if (ca.sampleAll || !ownPixels) {
      // Learn from the label as it looks: render the area (plus margin) at the target's resolution.
      const { design } = latest.current;
      const corners = [
        applyAffine(grid.toLabel, b.x0, b.y0),
        applyAffine(grid.toLabel, b.x1, b.y0),
        applyAffine(grid.toLabel, b.x0, b.y1),
        applyAffine(grid.toLabel, b.x1, b.y1),
      ];
      const mm = ca.samplingMargin;
      let x0 = Math.min(...corners.map((p) => p.x)) - mm;
      let y0 = Math.min(...corners.map((p) => p.y)) - mm;
      let x1 = Math.max(...corners.map((p) => p.x)) + mm;
      let y1 = Math.max(...corners.map((p) => p.y)) + mm;
      if (ca.sampling === "whole") {
        x0 = 0;
        y0 = 0;
        x1 = design.width;
        y1 = design.height;
      }
      x0 = Math.max(0, x0);
      y0 = Math.max(0, y0);
      x1 = Math.min(design.width, x1);
      y1 = Math.min(design.height, y1);
      if (x1 - x0 <= 0 || y1 - y0 <= 0) return null;
      // No finer than the target, and no finer than needed (synthesis scales it down anyway).
      const renderPerMm = Math.min(perMm, Math.sqrt(1_600_000 / ((x1 - x0) * (y1 - y0))));
      const label = await renderLabel({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, renderPerMm);
      if (!label) return null;
      const kx = (x1 - x0) / label.width;
      const ky = (y1 - y0) / label.height;
      // Label-render px → label mm → target px.
      const t = grid.toPx;
      const sourceToTarget = {
        a: t.a * kx,
        b: t.b * kx,
        c: t.c * ky,
        d: t.d * ky,
        e: t.a * x0 + t.c * y0 + t.e,
        f: t.b * x0 + t.d * y0 + t.f,
      };
      plan = planContentAware(label, sourceToTarget, { x0: 0, y0: 0, x1: label.width, y1: label.height }, grid, cov, ca, Date.now() & 0xffff);
    } else {
      const region: Bounds =
        ca.sampling === "whole"
          ? { x0: 0, y0: 0, x1: grid.width, y1: grid.height }
          : {
              x0: Math.max(0, Math.floor(b.x0 - margin)),
              y0: Math.max(0, Math.floor(b.y0 - margin)),
              x1: Math.min(grid.width, Math.ceil(b.x1 + margin)),
              y1: Math.min(grid.height, Math.ceil(b.y1 + margin)),
            };
      plan = planContentAware(base, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, region, grid, cov, ca, Date.now() & 0xffff);
    }
    if (!plan) return null;
    // In a worker, with its progress — and Cancel — in the indicator.
    const result = await withActivity(tr("fill.useFill.contentAwareFill"), undefined, (io) => runContentAware(plan.input, io));
    return contentAwareToFill(result, plan, grid, cov);
  };

  /** Run one fill. Resolves true when something was painted. */
  const run = useCallback(
    async (s: FillSettings, area: FillArea = { kind: "selection" }, label = tr("common.fill")): Promise<boolean> => {
      const d = latest.current;
      if (s.contents === "content-aware" && s.contentAware.engine === "ai") {
        if (area.kind === "path") {
          d.notify("info", tr("fill.useFill.theAiEngineFillsSelectionsLoad"));
          return false;
        }
        if (!d.sel.hasSelection) {
          d.notify("info", tr("fill.useFill.selectTheAreaToFillFirst"));
          return false;
        }
        if (!d.aiRemove) {
          d.notify("error", tr("fill.useFill.theAiEngineNeedsTheLocal"));
          return false;
        }
        d.aiRemove();
        return true;
      }
      if (s.contents === "content-aware" && area.kind === "selection" && !d.sel.hasSelection) {
        d.notify("info", tr("fill.useFill.contentAwareFillsASelectionSelect"));
        return false;
      }

      let target: PaintTarget | null;
      if (s.newLayer) {
        const created = d.newPixelLayer();
        target = created ? { kind: "layer", element: created } : null;
      } else {
        target = d.beginPaint();
      }
      if (!target) return false;
      if (s.contents === "content-aware" && target.kind === "mask") {
        d.notify("info", tr("fill.useFill.contentAwareWorksOnPixelsNot"));
        return false;
      }

      setBusy(s.contents === "content-aware" ? "Content-Aware Fill" : label);
      try {
        const grid = gridOf(target);
        const base = s.newLayer ? blank(grid.width, grid.height) : await targetPixels(target);
        if (!base) {
          d.notify("error", tr("fill.useFill.couldntReadThisLayersPixelsIn"));
          return false;
        }
        const cov = areaOf(target, area, grid);
        if (!coverageBounds(cov, grid.width, grid.height)) {
          d.notify("info", tr("fill.useFill.theAreaToFillDoesntTouch"));
          return false;
        }
        let fill: Rgba | null = null;
        const solid = solidColorOf(s.contents, { ...d.colors, color: s.color });
        if (solid) fill = solidFill(grid, solid);
        else if (s.contents === "pattern") {
          const tile = await resolveTile(s, grid);
          if (!tile) {
            d.notify("error", tr("fill.useFill.thatPatternIsNoLongerAvailable"));
            return false;
          }
          fill = patternFill(grid, cov, tile, s.pattern);
        } else {
          const ownPixels = !s.newLayer && target.kind === "layer" && !!target.element.src;
          fill = await contentAware(s, base, grid, cov, ownPixels);
          if (!fill) {
            d.notify("error", tr("fill.useFill.contentAwareFillFoundNothingTo"));
            return false;
          }
        }
        if (!fill) return false;
        const src = applyFill({ target, base, cov, fill, settings: s });
        const commit = () => d.commitPaint(target, src, s.contents === "content-aware" ? tr("fill.useFill.contentAwareFill") : label);
        // Recorded with the colour it used, so an action fills the same colour whatever the toolbar's are then.
        const recorded: FillSettings = solid && (s.contents === "foreground" || s.contents === "background") ? { ...s, contents: "color", color: solid } : s;
        if (d.asCommand && area.kind === "selection") d.asCommand({ type: "fill", settings: recorded }, commit);
        else commit();
        return true;
      } catch (e) {
        if (isCancelled(e)) d.notify("info", tr("fill.useFill.contentAwareFillCancelled"));
        else d.notify("error", e instanceof Error ? e.message : tr("fill.useFill.theFillFailed"));
        return false;
      } finally {
        setBusy(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolveTile, renderLabel]
  );

  /** Edit ▸ Fill… with the dialog's settings, which are also remembered. */
  const fill = useCallback(
    (s: FillSettings, area?: FillArea) => {
      latest.current.setSettings(s);
      return run(s, area);
    },
    [run]
  );

  /** Alt+Backspace / Ctrl+Backspace: foreground or background, Normal at 100%, Shift keeps transparency. */
  const quickFill = useCallback(
    (contents: "foreground" | "background", preserveTransparency: boolean) =>
      run(
        { ...latest.current.settings, contents, blendMode: "normal", opacity: 100, preserveTransparency, newLayer: false },
        { kind: "selection" },
        contents === "foreground" ? tr("fill.useFill.fillWithForeground") : tr("fill.useFill.fillWithBackground")
      ),
    [run]
  );

  /** A Paint Bucket click at `at` (label mm). */
  const bucket = useCallback(
    async (at: Pt) => {
      const d = latest.current;
      const s = d.settings;
      const b = s.bucket;
      const target = d.beginPaint();
      if (!target) return false;
      setBusy("Paint Bucket");
      try {
        const grid = gridOf(target);
        const base = await targetPixels(target);
        if (!base) {
          d.notify("error", tr("fill.useFill.couldntReadThisLayersPixelsIn"));
          return false;
        }
        const opts = { tolerance: b.tolerance, contiguous: b.contiguous, antiAlias: b.antiAlias };
        let cov: Uint8ClampedArray;
        if (b.sampleAll) {
          const size = d.sel.size;
          const label = await renderLabel({ x: 0, y: 0, width: d.design.width, height: d.design.height }, size.pxPerMm);
          if (!label) {
            d.notify("error", tr("fill.useFill.thisBrowserCantReadTheLabels"));
            return false;
          }
          cov = bucketCoverageFromLabel(target, label, label.width / d.design.width, at, opts);
        } else {
          const px = applyAffine(grid.toPx, at.x, at.y);
          if (px.x < 0 || px.y < 0 || px.x >= grid.width || px.y >= grid.height) {
            d.notify("info", tr("fill.useFill.clickInsideTheLayerToFill"));
            return false;
          }
          cov = bucketCoverage(base, px, opts);
        }
        if (d.sel.hasSelection && d.sel.selection) cov = intersectCoverage(cov, selectionCoverage(target, d.sel.selection));
        if (!coverageBounds(cov, grid.width, grid.height)) return false;
        let fill: Rgba | null;
        if (b.source === "pattern") {
          const tile = await resolveTile(s, grid);
          if (!tile) {
            d.notify("error", tr("fill.useFill.thatPatternIsNoLongerAvailable"));
            return false;
          }
          fill = patternFill(grid, cov, tile, s.pattern);
        } else {
          fill = solidFill(grid, d.colors.foreground);
        }
        if (!fill) return false;
        d.commitPaint(target, applyFill({ target, base, cov, fill, settings: s }), tr("fill.useFill.paintBucket"));
        return true;
      } catch (e) {
        d.notify("error", e instanceof Error ? e.message : tr("fill.useFill.thePaintBucketFailed"));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [renderLabel, resolveTile]
  );

  /* ---------- patterns from the picture ---------- */

  /** Say why the library refused, if it did. */
  const settled = useCallback((result: { ok: true } | { ok: false; reason: string; message: string }): boolean => {
    if (result.ok) return true;
    latest.current.notify("error", result.reason === "storage" ? tr("fill.useFill.browserStorageIsFullDeleteSome") : result.message);
    return false;
  }, []);

  /**
   * What is visible inside the selection (or the whole label, without one)
   * as a picture, its shape kept as transparency, at most `maxPx` along its
   * longer side.
   */
  const captureVisible = useCallback(
    async (maxPx: number): Promise<PatternSource | null> => {
      const d = latest.current;
      const sel = d.sel.hasSelection ? d.sel.selection : null;
      const b = sel ? selectionBounds(sel, 4) : null;
      const rect = sel && b ? boundsToMm(sel, b) : { x: 0, y: 0, width: d.design.width, height: d.design.height };
      if (rect.width <= 0 || rect.height <= 0) return null;
      const perMm = Math.min(300 / 25.4, maxPx / Math.max(rect.width, rect.height));
      const rgba = await renderLabel(rect, perMm);
      if (!rgba) return null;
      if (sel) {
        // Keep the selection's shape: outside it the tile is transparent.
        for (let y = 0; y < rgba.height; y += 1) {
          for (let x = 0; x < rgba.width; x += 1) {
            const mx = rect.x + ((x + 0.5) / rgba.width) * rect.width;
            const my = rect.y + ((y + 0.5) / rgba.height) * rect.height;
            const sx = Math.min(sel.width - 1, Math.max(0, Math.floor(mx * sel.pxPerMm)));
            const sy = Math.min(sel.height - 1, Math.max(0, Math.floor(my * sel.pxPerMm)));
            const i = (y * rgba.width + x) * 4 + 3;
            rgba.data[i] = Math.round((rgba.data[i] * sel.data[sy * sel.width + sx]) / 255);
          }
        }
      }
      return { img: rgba, widthMm: rect.width, heightMm: rect.height };
    },
    [renderLabel]
  );

  /** One layer as it is seen — turned, masked, with its effects — over the box it covers, on transparency. */
  const captureLayer = useCallback(async (el: LabelElement, maxPx: number): Promise<PatternSource | null> => {
    const { design, previewNumber } = latest.current;
    const pts = outlineOf(el);
    const x0 = Math.max(0, Math.min(...pts.map((p) => p.x)));
    const y0 = Math.max(0, Math.min(...pts.map((p) => p.y)));
    const x1 = Math.min(design.width, Math.max(...pts.map((p) => p.x)));
    const y1 = Math.min(design.height, Math.max(...pts.map((p) => p.y)));
    const rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    if (rect.width <= 0 || rect.height <= 0) return null;
    const perMm = Math.min(300 / 25.4, maxPx / Math.max(rect.width, rect.height));
    const img = await composeRgba(design, { rect, pxPerMm: perMm, include: (e) => e.id === el.id, background: false, number: previewNumber });
    return img ? { img, widthMm: rect.width, heightMm: rect.height } : null;
  }, []);

  /**
   * Store a tile in the library under a name no other pattern has, and make
   * it the pattern Edit ▸ Fill and the Paint Bucket use. `tiling`, when
   * given, is kept with it and comes back each time it is picked.
   */
  const storePattern = useCallback(
    (name: string, src: string, widthMm: number, heightMm: number, tiling?: PatternTiling): CustomPattern | null => {
      const d = latest.current;
      if (patternsRef.current.length >= MAX_CUSTOM_PATTERNS) {
        d.notify("error", tr("fill.useFill.theLibraryHoldsAtMostMaxcustompatterns", { maxCustomPatterns: MAX_CUSTOM_PATTERNS }));
        return null;
      }
      // Two patterns never share a name: the second "Dots" is "Dots (2)".
      const taken = new Set(patternsRef.current.map((p) => nameKey(p.name)));
      const result = addPreset("pattern", uniqueName(name.trim() || tr("fill.useFill.patternCount", { count: patternsRef.current.length + 1 }), taken), {
        src,
        widthMm,
        heightMm,
        ...(tiling ? { tiling } : {}),
      });
      if (!settled(result) || !result.ok) return null;
      const pattern: CustomPattern = { id: patternIdOf(result.preset), name: result.preset.name, ...result.preset.data };
      // The new pattern is ready to use — laid out as it was made to be.
      d.setSettings({ pattern: { ...d.settings.pattern, ...(tiling ?? {}), pattern: { type: "custom", id: pattern.id } } });
      return pattern;
    },
    [settled]
  );

  /**
   * Edit ▸ Define Pattern…: what is visible inside the selection (or the
   * whole label) becomes a tile, its shape kept as transparency.
   */
  const definePattern = useCallback(
    async (name: string): Promise<CustomPattern | null> => {
      const d = latest.current;
      const captured = await captureVisible(CUSTOM_TILE_MAX_PX);
      if (!captured) {
        d.notify("error", tr("fill.useFill.thisBrowserCantReadTheLabels"));
        return null;
      }
      const pattern = storePattern(name, encodeRgbaPng(captured.img), captured.widthMm, captured.heightMm);
      if (pattern) d.notify("info", tr("fill.useFill.patternNameDefinedPickInEdit", { name: pattern.name }));
      return pattern;
    },
    [captureVisible, storePattern]
  );

  /**
   * Edit ▸ Pattern Maker…: the picture a pattern is made from — the
   * selection's, a layer's, or the whole label's — at a resolution the
   * pattern can use. Null where it can't be read (or there is nothing).
   */
  const patternSource = useCallback(
    async (from: { kind: "selection" | "label" } | { kind: "layer"; id: string }): Promise<PatternSource | null> => {
      const d = latest.current;
      if (from.kind === "layer") {
        const el = d.design.elements.find((e) => e.id === from.id);
        return el && !isAdjustmentLayer(el) ? captureLayer(el, MAKER_CAPTURE_PX) : null;
      }
      if (from.kind === "selection" && !d.sel.hasSelection) return null;
      if (from.kind === "label" && d.sel.hasSelection) {
        // The whole label, whatever is selected.
        const { design, previewNumber } = d;
        const perMm = Math.min(300 / 25.4, MAKER_CAPTURE_PX / Math.max(design.width, design.height));
        const img = await composeRgba(design, { pxPerMm: perMm, background: true, number: previewNumber });
        return img ? { img, widthMm: design.width, heightMm: design.height } : null;
      }
      return captureVisible(MAKER_CAPTURE_PX);
    },
    [captureVisible, captureLayer]
  );

  /**
   * Save a pattern the Pattern Maker made. Its repeat is baked into the
   * tile and its edges already meet, so it is kept with a plain tiling —
   * no layout, no seamless edges — which picking it puts back: laid out
   * again or blended again, it would no longer be what was made.
   */
  const savePattern = useCallback(
    (name: string, made: { img: Rgba; widthMm: number; heightMm: number }): CustomPattern | null => {
      const d = latest.current;
      const src = compactTile(made.img);
      if (!src) {
        d.notify("error", tr("fill.useFill.patternTooLargeToKeep"));
        return null;
      }
      const tiling: PatternTiling = { ...tilingOf(DEFAULT_FILL.pattern), scale: 100, angle: 0, offsetX: 0, offsetY: 0, script: "none", seamless: 0 };
      const pattern = storePattern(name, src, made.widthMm, made.heightMm, tiling);
      if (pattern) d.notify("info", tr("fill.useFill.patternMadeSaved", { name: pattern.name }));
      return pattern;
    },
    [storePattern]
  );

  const deletePattern = useCallback(
    (id: string) => {
      const d = latest.current;
      if (!settled(deletePresets([patternPresetId(id)]))) return;
      const ref = d.settings.pattern.pattern;
      if (ref.type === "custom" && ref.id === id) {
        d.setSettings({ pattern: { ...d.settings.pattern, pattern: { type: "preset", spec: { ...DEFAULT_PATTERN } } } });
      }
    },
    [settled]
  );

  /** False, with the reason shown, when the name is taken or empty. */
  const renamePattern = useCallback((id: string, name: string) => settled(renamePreset(patternPresetId(id), name)), [settled]);

  /**
   * Keep a tiling with a pattern — scale, angle, offsets, layout, seamless
   * edges — so picking the pattern later lays it out the same way again.
   * Null forgets it.
   */
  const savePatternTiling = useCallback(
    (id: string, tiling: PatternTiling | null): boolean => {
      const p = patternsRef.current.find((x) => x.id === id);
      if (!p) return false;
      return settled(updatePatternData(id, { src: p.src, widthMm: p.widthMm, heightMm: p.heightMm, ...(tiling ? { tiling } : {}) }));
    },
    [settled]
  );

  return { busy, patterns, run, fill, quickFill, bucket, definePattern, patternSource, savePattern, deletePattern, renamePattern, savePatternTiling };
};

export type FillApi = ReturnType<typeof useFill>;
