import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ActionCommand } from "../actions/model";
import type { LabelDesign, LabelElement } from "../../types";
import type { Rect } from "../imageEdit";
import type { SelectToolDefaults } from "../workspace";
import type { AiApi } from "../ai/useAi";
import { isCancel } from "../ai/useAi";
import type { Region } from "../ai/regions";
import { mmToRegionPx, regionForRect, regionForSelection, regionToSelection, selectionToRegion } from "../ai/regions";
import { maskPixelsToSelection } from "../masks";
import type { Selection, SelectionMode, SelectionSize } from "./mask";
import {
  combine,
  fullSelection,
  invertSelection,
  isEmptySelection,
  regridSelection,
  sameGrid,
  selectionSize,
  withData,
} from "./mask";
import type { Pt } from "./shapes";
import { fillEllipse, fillPolygon, fillRect, simplifyPath } from "./shapes";
import {
  borderSelection,
  contractSelection,
  expandSelection,
  featherSelection,
  smoothSelection,
} from "./morph";
import { magicWand, quickSelect } from "./wand";
import { findSubject } from "./subject";
import type { Rgba } from "./wand";
import { outlinePath } from "./contour";
import { composeRgba } from "./compose";
import { decodeToGray, encodeGrayPng, encodeRgbaPng } from "./pixels";
import type { ColorRangeSettings, PreparedImage, SampleSize } from "./colorRange";
import { colorRangeMask, DEFAULT_COLOR_RANGE, MAX_SAMPLES, prepareColorRange, rgbToLab, sampleColor } from "./colorRange";
import type { RefineSettings } from "./refine";
import { DEFAULT_REFINE, refineSelection } from "./refine";
import { tr } from "../../i18n";

/** A finished gesture from one of the selection tools, in label mm. */
export type SelectionGesture =
  | { kind: "rect" | "ellipse"; rect: Rect | null; mode: SelectionMode }
  | { kind: "lasso"; points: Pt[]; mode: SelectionMode }
  | { kind: "wand"; point: Pt; mode: SelectionMode }
  | { kind: "quick"; points: Pt[]; mode: SelectionMode }
  | { kind: "object"; point?: Pt; box?: Rect; mode: SelectionMode };

export type ModifyKind = "expand" | "contract" | "feather" | "smooth" | "border";

export type RefineView = "overlay" | "black" | "white" | "bw" | "ants";

/** Select and Mask settings, in the units the dialog shows (mm and %). */
export interface RefineUi {
  radiusMm: number;
  hair: boolean;
  smoothMm: number;
  featherMm: number;
  contrast: number;
  shiftEdge: number;
}

export const DEFAULT_REFINE_UI: RefineUi = { radiusMm: 0, hair: false, smoothMm: 0, featherMm: 0, contrast: 0, shiftEdge: 0 };

export interface RefineSession {
  /** The selection when the dialog opened. */
  base: Selection;
  settings: RefineUi;
  view: RefineView;
  /** Overlay opacity, 0–100. */
  opacity: number;
  /** The live result. */
  preview: Selection;
}

/** What a click on the canvas does while Color Range is open: Shift adds and Alt subtracts whatever this is. */
export type Eyedropper = "sample" | "add" | "subtract";

/** Select ▸ Color Range, while it is open. */
export interface ColorRangeSession {
  /** The selection when it opened: what the result is combined with. */
  base: Selection | null;
  settings: ColorRangeSettings;
  /** How the colour range meets the selection there was. */
  combine: SelectionMode;
  eyedropper: Eyedropper;
  sampleSize: SampleSize;
  /** How the result shows on the canvas: Select and Mask's views ("ants" is None, "bw" Grayscale, "overlay" Quick Mask). */
  view: RefineView;
  /** Matte / Quick Mask opacity, 0–100. */
  opacity: number;
  /** The live result: what OK makes the selection. */
  preview: Selection;
  /** The picture it reads, at selection size, for the panel's thumbnail. */
  image: Rgba;
}

/** Selection pixels a drag must cover before it samples again. */
const DRAG_SAMPLE_PX = 4;

export const SKY_PROMPT = "sky";

const toRefine = (ui: RefineUi, pxPerMm: number): RefineSettings => ({
  ...DEFAULT_REFINE,
  radius: ui.radiusMm * pxPerMm,
  hair: ui.hair,
  smooth: ui.smoothMm * pxPerMm,
  feather: ui.featherMm * pxPerMm,
  contrast: ui.contrast,
  shiftEdge: ui.shiftEdge,
});

interface Deps {
  design: LabelDesign;
  /** The primary selected layer, used when not sampling all layers. */
  layer: LabelElement | null;
  prefs: SelectToolDefaults;
  ai: AiApi;
  previewNumber: number;
  notify: (tone: "info" | "error", message: string) => void;
  /**
   * Every design's selection, kept by the design store so that selection
   * changes are undo steps like any other edit.
   */
  store: Record<string, Selection | null>;
  /** Replace one design's selection, as an undo step called `label`. */
  commit: (designId: string, value: Selection | null, label: string) => void;
  /** Run an edit that is a recordable command (see lib/actions). Optional: without it, nothing is recorded. */
  asCommand?: <T>(cmd: ActionCommand, fn: () => T) => T;
}

/**
 * The pixel selection for the active design and everything that changes it:
 * the selection tools' gestures, Select ▸ commands (including the AI ones),
 * loading a layer's pixels or mask, and the Select and Mask session.
 */
export const useSelection = ({ design, layer, prefs, ai, previewNumber, notify, store, commit, asCommand }: Deps) => {
  const size: SelectionSize = useMemo(() => selectionSize(design.width, design.height), [design.width, design.height]);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const recordRef = useRef(asCommand);
  recordRef.current = asCommand;
  /** An edit that is the command `cmd`, for recording actions. */
  const rec = <T,>(cmd: ActionCommand, fn: () => T): T => (recordRef.current ? recordRef.current(cmd, fn) : fn());
  const previous = useRef<Record<string, Selection | null>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [refine, setRefine] = useState<RefineSession | null>(null);
  const [colorRange, setColorRange] = useState<ColorRangeSession | null>(null);

  const raw = store[design.id] ?? null;
  // Keep the selection where it was (in mm) if the label is resized.
  const selection = useMemo(() => (raw && !sameGrid(raw, size) ? regridSelection(raw, size) : raw), [raw, size]);
  const outline = useMemo(() => (selection ? outlinePath(selection) : ""), [selection]);
  const hasSelection = !!selection && !isEmptySelection(selection, 8);

  const latest = useRef({ selection, design, layer, prefs, size, previewNumber });
  latest.current = { selection, design, layer, prefs, size, previewNumber };

  /**
   * Replace the selection (null deselects), as an undo step called `label`.
   * Empty selections count as none.
   */
  const setSelection = useCallback((next: Selection | null, label = tr("common.selection")) => {
    const id = latest.current.design.id;
    const value = next && !isEmptySelection(next, 2) ? next : null;
    const current = latest.current.selection;
    if (current && !value) previous.current[id] = current;
    commitRef.current(id, value, label);
    // Two changes in one tick (Select All, then Inverse) build on each other.
    latest.current = { ...latest.current, selection: value };
  }, []);

  const apply = useCallback(
    (shape: Selection, mode: SelectionMode, label = tr("common.selection")) =>
      setSelection(combine(latest.current.selection, shape, mode), label),
    [setSelection]
  );

  const deselect = useCallback(() => rec({ type: "deselect" }, () => setSelection(null, tr("common.deselect"))), [setSelection]);
  const reselect = useCallback(() => {
    const prev = previous.current[latest.current.design.id];
    if (prev) rec({ type: "reselect" }, () => setSelection(prev, tr("common.reselect")));
  }, [setSelection]);
  const selectAll = useCallback(() => rec({ type: "selectAll" }, () => setSelection(fullSelection(latest.current.size), tr("selection.useSelection.selectAll"))), [setSelection]);
  const invert = useCallback(() => {
    const { selection: sel, size: sz } = latest.current;
    rec({ type: "invertSelection" }, () => setSelection(sel ? invertSelection(sel) : fullSelection(sz), tr("selection.useSelection.selectInverse")));
  }, [setSelection]);

  /** Select ▸ Modify, with `amountMm` in label millimetres. */
  const modify = useCallback(
    (kind: ModifyKind, amountMm: number) => {
      const sel = latest.current.selection;
      if (!sel) return;
      const px = amountMm * sel.pxPerMm;
      const ops: Record<ModifyKind, (s: Selection, r: number) => Selection> = {
        expand: expandSelection,
        contract: contractSelection,
        feather: featherSelection,
        smooth: smoothSelection,
        border: borderSelection,
      };
      const labels: Record<ModifyKind, string> = {
        expand: tr("selection.useSelection.expandSelection"),
        contract: tr("selection.useSelection.contractSelection"),
        feather: tr("selection.useSelection.featherSelection"),
        smooth: tr("selection.useSelection.smoothSelection"),
        border: tr("selection.useSelection.borderSelection"),
      };
      rec({ type: "modifySelection", modify: kind, amount: amountMm }, () => setSelection(ops[kind](sel, px), labels[kind]));
    },
    [setSelection]
  );

  /* ---------- pixels to analyse ---------- */

  /** Sample all layers, or just the selected one if it has pixels of its own. */
  const sourceFilter = useCallback(() => {
    const { prefs: p, layer: l } = latest.current;
    if (p.sampleAll || !l || (l.type !== "image" && l.type !== "raster")) return undefined;
    return (el: LabelElement) => el.id === l.id;
  }, []);

  const sourceKey = () => {
    const { design: d, layer: l, prefs: p, previewNumber: n } = latest.current;
    return [d.id, p.sampleAll ? "all" : l?.id ?? "all", n];
  };

  /** RGBA of the label at selection resolution; cached until the design changes. */
  const fullCache = useRef<{ elements: unknown; background: string; key: string; rgba: Rgba } | null>(null);
  const fullRgba = useCallback(async (): Promise<Rgba | null> => {
    const { design: d, size: sz, previewNumber: n } = latest.current;
    const key = JSON.stringify([...sourceKey(), sz.width, sz.height]);
    const c = fullCache.current;
    if (c && c.elements === d.elements && c.background === d.background && c.key === key) return c.rgba;
    const include = sourceFilter();
    const rgba = await composeRgba(d, { pxPerMm: sz.pxPerMm, include, background: !include, number: n });
    if (!rgba || rgba.width !== sz.width || rgba.height !== sz.height) return rgba;
    fullCache.current = { elements: d.elements, background: d.background, key, rgba };
    return rgba;
  }, [sourceFilter]);

  /**
   * A region of the label as a PNG for the AI server. Repeated clicks on an
   * unchanged design send the identical image, so the server's embedding
   * cache makes them fast.
   */
  const pngCache = useRef<{ elements: unknown; key: string; png: string } | null>(null);
  const regionPng = useCallback(
    async (region: Region): Promise<string | null> => {
      const { design: d, previewNumber: n } = latest.current;
      const key = JSON.stringify([...sourceKey(), region.rect, region.width, region.height]);
      const c = pngCache.current;
      if (c && c.elements === d.elements && c.key === key) return c.png;
      const include = sourceFilter();
      const rgba = await composeRgba(d, { rect: region.rect, pxPerMm: region.pxPerMm, include, background: !include, number: n });
      if (!rgba) return null;
      const png = encodeRgbaPng(rgba);
      pngCache.current = { elements: d.elements, key, png };
      return png;
    },
    [sourceFilter]
  );

  /** The whole label as one region, at a resolution segmentation models like. */
  const labelRegion = useCallback(() => {
    const d = latest.current.design;
    return regionForRect({ x: 0, y: 0, width: d.width, height: d.height }, d, { minPx: 1024, maxPx: 1536 });
  }, []);

  /** Run an AI step that returns a mask for `region`, and fold it into the selection. */
  const aiMask = useCallback(
    async (
      label: string,
      region: Region,
      call: (image: string) => Promise<{ mask: string; found?: boolean }>,
      mode: SelectionMode,
      transform?: (sel: Selection) => Selection
    ) => {
      setBusy(label);
      try {
        const image = await regionPng(region);
        if (!image) throw new Error(tr("selection.useSelection.thisBrowserCantReadTheLabels"));
        const out = await call(image);
        if (out.found === false) {
          notify("info", tr("selection.useSelection.labelNothingFound", { label }));
          return;
        }
        const gray = await decodeToGray(out.mask, region.width, region.height);
        if (!gray) throw new Error(tr("selection.useSelection.theAiServerReturnedAMask"));
        let shape = regionToSelection(gray, region.width, region.height, region, latest.current.size);
        if (transform) shape = transform(shape);
        if (isEmptySelection(shape, 8) && mode !== "intersect") {
          // Keep the current selection rather than silently dropping it.
          notify("info", tr("selection.useSelection.labelNothingFoundThereTryAnother", { label }));
          return;
        }
        apply(shape, mode, label);
      } catch (e) {
        if (!isCancel(e)) notify("error", e instanceof Error ? e.message : tr("selection.useSelection.labelFailed", { label }));
      } finally {
        setBusy(null);
      }
    },
    [apply, notify, regionPng]
  );

  /** Select Subject without the AI server: the built-in finder, on the label at selection resolution. */
  const builtInSubject = useCallback(
    async (label: string, mode: SelectionMode, background: boolean) => {
      setBusy(label);
      try {
        const { design: d, layer: l, size: sz, previewNumber: n } = latest.current;
        // With a picture selected, look for the subject of that picture alone:
        // on the whole label, the picture itself is what stands out.
        const picture = l && (l.type === "image" || l.type === "raster") ? l : null;
        const rgba = picture
          ? await composeRgba(d, { pxPerMm: sz.pxPerMm, include: (el) => el.id === picture.id, background: false, number: n })
          : await fullRgba();
        if (!rgba || rgba.width !== sz.width || rgba.height !== sz.height) {
          throw new Error(tr("selection.useSelection.thisBrowserCantReadTheLabels"));
        }
        const gray = findSubject(rgba);
        if (!gray) {
          notify("info", tr("selection.useSelection.noSubjectStandsOut"));
          return;
        }
        const shape = withData(sz, gray);
        apply(background ? invertSelection(shape) : shape, mode, label);
        notify("info", tr("selection.useSelection.selectedWithTheBuiltInFinder"));
      } catch (e) {
        notify("error", e instanceof Error ? e.message : tr("selection.useSelection.labelFailed", { label }));
      } finally {
        setBusy(null);
      }
    },
    [apply, fullRgba, notify]
  );

  const selectSubject = useCallback(
    (mode: SelectionMode = "new", background = false) => {
      const label = background ? tr("selection.useSelection.selectBackground") : tr("common.selectSubject");
      // The AI server's model when there is one; otherwise the built-in finder.
      if (!ai.can("subject")) return void builtInSubject(label, mode, background);
      const region = labelRegion();
      if (!region) return;
      void aiMask(
        label,
        region,
        (image) => ai.run("subject", { image }, tr("common.selectSubject")),
        mode,
        background ? invertSelection : undefined
      );
    },
    [ai, aiMask, builtInSubject, labelRegion]
  );

  const selectByText = useCallback(
    (prompt: string, mode: SelectionMode = "new") => {
      const region = labelRegion();
      const text = prompt.trim();
      if (!region || !text) return;
      void aiMask(
        text === SKY_PROMPT ? tr("selection.useSelection.selectSky") : tr("selection.useSelection.selectText", { text }),
        region,
        (image) => ai.run("segment_text", { image, prompt: text }, tr("common.selectByDescription")),
        mode
      );
    },
    [ai, aiMask, labelRegion]
  );

  /* ---------- gestures ---------- */

  const featherNew = (shape: Selection) => {
    const f = latest.current.prefs.feather;
    return f > 0 ? featherSelection(shape, f * shape.pxPerMm) : shape;
  };

  const toPx = (p: Pt): Pt => ({ x: p.x * latest.current.size.pxPerMm, y: p.y * latest.current.size.pxPerMm });

  const handleGesture = useCallback(
    async (g: SelectionGesture) => {
      const { size: sz, prefs: p, selection: current } = latest.current;
      switch (g.kind) {
        case "rect":
        case "ellipse": {
          if (!g.rect) {
            // A plain click with a marquee drops the selection, as in Photoshop.
            if (g.mode === "new") deselect();
            return;
          }
          const r = { x: g.rect.x * sz.pxPerMm, y: g.rect.y * sz.pxPerMm, width: g.rect.width * sz.pxPerMm, height: g.rect.height * sz.pxPerMm };
          const shape = g.kind === "rect" ? fillRect(sz, r, p.antiAlias) : fillEllipse(sz, r, p.antiAlias);
          const rect = g.rect;
          rec({ type: "selectShape", shape: g.kind, rect: { ...rect }, mode: g.mode }, () =>
            apply(featherNew(shape), g.mode, g.kind === "rect" ? tr("selection.useSelection.rectangularMarquee") : tr("selection.useSelection.ellipticalMarquee"))
          );
          return;
        }
        case "lasso": {
          const pts = simplifyPath(g.points.map(toPx), 0.75);
          if (pts.length < 3) {
            if (g.mode === "new") deselect();
            return;
          }
          rec({ type: "selectLasso", points: g.points.map((q) => ({ x: q.x, y: q.y })), mode: g.mode }, () => apply(featherNew(fillPolygon(sz, pts, p.antiAlias)), g.mode, tr("selection.useSelection.lasso")));
          return;
        }
        case "wand": {
          setBusy("Magic wand");
          try {
            const rgba = await fullRgba();
            if (!rgba) throw new Error(tr("selection.useSelection.thisBrowserCantReadTheLabels"));
            const at = toPx(g.point);
            const mask = magicWand(rgba, at.x, at.y, { tolerance: p.tolerance, contiguous: p.contiguous, antiAlias: p.antiAlias });
            apply(withData(sz, mask), g.mode, tr("selection.useSelection.magicWand"));
          } catch (e) {
            notify("error", e instanceof Error ? e.message : tr("selection.useSelection.magicWandFailed"));
          } finally {
            setBusy(null);
          }
          return;
        }
        case "quick": {
          // Like Photoshop, after the first stroke the brush adds by default.
          const mode = g.mode === "new" && current ? "add" : g.mode;
          if (p.aiAssist && ai.can("segment")) {
            const region = labelRegion();
            if (!region) return;
            // A handful of points spread along the stroke tell the model what was meant.
            const n = Math.min(8, g.points.length);
            const points = Array.from({ length: n }, (_, i) => {
              const q = mmToRegionPx(region, g.points[Math.floor((i * (g.points.length - 1)) / Math.max(1, n - 1))]);
              return { x: Math.round(q.x), y: Math.round(q.y), label: 1 as const };
            });
            await aiMask(tr("selection.useSelection.quickSelection"), region, (image) => ai.run("segment", { image, points }, tr("selection.useSelection.quickSelection")), mode);
            return;
          }
          setBusy("Quick selection");
          try {
            const rgba = await fullRgba();
            if (!rgba) throw new Error(tr("selection.useSelection.thisBrowserCantReadTheLabels"));
            const mask = quickSelect(rgba, g.points.map(toPx), {
              radius: (p.size / 2) * sz.pxPerMm,
              tolerance: p.tolerance,
              reach: 6,
            });
            apply(withData(sz, mask), mode, tr("selection.useSelection.quickSelection2"));
          } catch (e) {
            notify("error", e instanceof Error ? e.message : tr("selection.useSelection.quickSelectionFailed"));
          } finally {
            setBusy(null);
          }
          return;
        }
        case "object": {
          const region = labelRegion();
          if (!region) return;
          if (!ai.can("segment")) {
            notify("error", tr("selection.useSelection.objectSelectionNeedsTheLocalAi"));
            return;
          }
          const params = g.box
            ? (() => {
                const a = mmToRegionPx(region, { x: g.box.x, y: g.box.y });
                const b = mmToRegionPx(region, { x: g.box.x + g.box.width, y: g.box.y + g.box.height });
                return { boxes: [[Math.round(a.x), Math.round(a.y), Math.round(b.x), Math.round(b.y)]] as [number, number, number, number][] };
              })()
            : (() => {
                const q = mmToRegionPx(region, g.point ?? { x: 0, y: 0 });
                return { points: [{ x: Math.round(q.x), y: Math.round(q.y), label: 1 as const }] };
              })();
          await aiMask(tr("common.objectSelection"), region, (image) => ai.run("segment", { image, ...params }, tr("common.objectSelection")), g.mode);
          return;
        }
      }
    },
    [ai, aiMask, apply, deselect, fullRgba, labelRegion, notify]
  );

  /* ---------- from layers ---------- */

  /** Select ▸ Load selection from a layer's pixels (its transparency). */
  const loadLayerPixels = useCallback(
    async (el: LabelElement, mode: SelectionMode = "new") => {
      const { design: d, size: sz, previewNumber: n } = latest.current;
      const rgba = await composeRgba(d, { pxPerMm: sz.pxPerMm, include: (e) => e.id === el.id, background: false, number: n });
      if (!rgba || rgba.width !== sz.width || rgba.height !== sz.height) {
        notify("error", tr("selection.useSelection.couldntReadThatLayersPixelsIn"));
        return;
      }
      const alpha = new Uint8ClampedArray(sz.width * sz.height);
      for (let i = 0; i < alpha.length; i += 1) alpha[i] = rgba.data[i * 4 + 3];
      apply(withData(sz, alpha), mode, tr("common.loadSelection"));
    },
    [apply, notify]
  );

  /** Select ▸ Load selection from a layer mask. */
  const loadLayerMask = useCallback(
    async (el: LabelElement, mode: SelectionMode = "new") => {
      if (!el.mask) return;
      const gray = await decodeToGray(el.mask.src, el.mask.pxWidth, el.mask.pxHeight);
      if (!gray) {
        notify("error", tr("selection.useSelection.couldntReadThatMaskInThis"));
        return;
      }
      apply(maskPixelsToSelection(gray, el.mask.pxWidth, el.mask.pxHeight, el, latest.current.size), mode, tr("common.loadSelection"));
    },
    [apply, notify]
  );

  /* ---------- Select and Mask ---------- */

  const refineImage = useRef<Rgba | null>(null);

  const openRefine = useCallback(async () => {
    if (colorRange) return;
    const sel = latest.current.selection;
    if (!sel) {
      notify("info", tr("selection.useSelection.makeASelectionFirstThenRefine"));
      return;
    }
    refineImage.current = await fullRgba();
    setRefine({ base: sel, settings: { ...DEFAULT_REFINE_UI }, view: "overlay", opacity: 50, preview: sel });
  }, [colorRange, fullRgba, notify]);

  const patchRefine = useCallback((patch: Partial<Omit<RefineSession, "settings" | "preview">> & { settings?: Partial<RefineUi> }) => {
    setRefine((r) => (r ? { ...r, ...patch, settings: { ...r.settings, ...(patch.settings ?? {}) } } : r));
  }, []);

  // Recompute the preview shortly after settings settle.
  const refineSettings = refine?.settings;
  const refineBase = refine?.base;
  useEffect(() => {
    if (!refineSettings || !refineBase) return;
    const t = window.setTimeout(() => {
      const preview = refineSelection(refineBase, refineImage.current, toRefine(refineSettings, refineBase.pxPerMm));
      setRefine((r) => (r && r.base === refineBase ? { ...r, preview } : r));
    }, 120);
    return () => window.clearTimeout(t);
  }, [refineSettings, refineBase]);

  /** Refine hair with the AI matting model, or the built-in hair filter without one. */
  const refineHair = useCallback(async () => {
    const r = refine;
    if (!r) return;
    const d = latest.current.design;
    if (!ai.can("matte")) {
      patchRefine({ settings: { hair: true, radiusMm: Math.max(r.settings.radiusMm, 1.5) } });
      notify("info", tr("selection.useSelection.refinedWithTheBuiltInHair"));
      return;
    }
    const region = regionForSelection(r.base, d, { margin: 0.1, minPx: 768, maxPx: 1536 });
    if (!region) return;
    setBusy("Refine hair");
    try {
      const image = await regionPng(region);
      if (!image) throw new Error(tr("selection.useSelection.thisBrowserCantReadTheLabels2"));
      const patch = selectionToRegion(r.base, region);
      const mask = encodeGrayPng(patch, region.width, region.height);
      const radius = Math.max(4, Math.round(Math.max(r.settings.radiusMm, 1) * region.pxPerMm));
      const out = await ai.run("matte", { image, mask, radius }, tr("common.refineHair"));
      const gray = await decodeToGray(out.mask, region.width, region.height);
      if (!gray) throw new Error(tr("selection.useSelection.theAiServerReturnedAMask"));
      const inRegion = regionToSelection(gray, region.width, region.height, region, latest.current.size);
      // Keep the old selection outside the analysed region.
      const regionSel = regionToSelection(new Uint8ClampedArray(region.width * region.height).fill(255), region.width, region.height, region, latest.current.size);
      const merged = withData(
        r.base,
        Uint8ClampedArray.from(r.base.data, (v, i) => (regionSel.data[i] > 127 ? inRegion.data[i] : v))
      );
      patchRefine({ base: merged });
    } catch (e) {
      if (!isCancel(e)) notify("error", e instanceof Error ? e.message : tr("selection.useSelection.refineHairFailed"));
    } finally {
      setBusy(null);
    }
  }, [ai, notify, patchRefine, refine, regionPng]);

  /* ---------- Color Range ---------- */

  /** The picture Color Range reads, in L*a*b*, worked out once when it opens. */
  const rangeImage = useRef<PreparedImage | null>(null);
  /** The last sample a drag took, to space the next one out. */
  const lastSample = useRef<{ x: number; y: number } | null>(null);

  const rangeResult = (img: PreparedImage, s: ColorRangeSettings, base: Selection | null, mode: SelectionMode, size: SelectionSize): Selection =>
    combine(base, withData(size, colorRangeMask(img, s)), mode);

  /** Select ▸ Color Range…: start a session on the label as it is now. False when it can't open. */
  const openColorRange = useCallback(async (): Promise<boolean> => {
    if (refine || colorRange) return false;
    setBusy("Color Range");
    try {
      const rgba = await fullRgba();
      const sz = latest.current.size;
      if (!rgba || rgba.width !== sz.width || rgba.height !== sz.height) {
        notify("error", tr("selection.useSelection.thisBrowserCantReadTheLabels"));
        return false;
      }
      rangeImage.current = prepareColorRange(rgba);
      const base = latest.current.selection;
      const settings = { ...DEFAULT_COLOR_RANGE, samples: [] };
      setColorRange({
        base,
        settings,
        combine: "new",
        eyedropper: "sample",
        sampleSize: 3,
        // Quick Mask: the art stays in view, with what is not selected tinted.
        view: "overlay",
        opacity: 50,
        preview: rangeResult(rangeImage.current, settings, base, "new", sz),
        image: rgba,
      });
      return true;
    } finally {
      setBusy(null);
    }
  }, [colorRange, fullRgba, notify, refine]);

  /**
   * The session with its preview brought up to date — in the same update as
   * the change, so the canvas, the thumbnail and the readout never show a
   * result for settings that are no longer the panel's. Only a change to
   * what is selected (not to how it is shown) works it out again.
   */
  const withPreview = (next: ColorRangeSession, prev: ColorRangeSession): ColorRangeSession => {
    const img = rangeImage.current;
    if (!img || (next.settings === prev.settings && next.combine === prev.combine)) return next;
    return { ...next, preview: rangeResult(img, next.settings, next.base, next.combine, latest.current.size) };
  };

  const patchColorRange = useCallback(
    (patch: Partial<Omit<ColorRangeSession, "settings" | "preview" | "base" | "image">> & { settings?: Partial<ColorRangeSettings> }) =>
      setColorRange((c) => (c ? withPreview({ ...c, ...patch, settings: patch.settings ? { ...c.settings, ...patch.settings } : c.settings }, c) : c)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- withPreview reads refs only
    []
  );

  /**
   * An eyedropper click (or drag) at `point` (label mm) while Color Range is
   * open. Shift adds the colour, Alt takes it out; otherwise the panel's
   * eyedropper decides. A plain sample replaces what was sampled — dragging
   * follows the pointer — while adding and subtracting collect colours along
   * the drag.
   */
  const sampleColorRange = useCallback(
    (point: Pt, mods: { shiftKey?: boolean; altKey?: boolean }, phase: "start" | "move") => {
      const img = rangeImage.current;
      if (!img) return;
      const sz = latest.current.size;
      const x = point.x * sz.pxPerMm;
      const y = point.y * sz.pxPerMm;
      if (phase === "move" && lastSample.current && Math.hypot(x - lastSample.current.x, y - lastSample.current.y) < DRAG_SAMPLE_PX) return;
      setColorRange((c) => {
        if (!c) return c;
        const rgb = sampleColor({ width: img.width, height: img.height, data: img.rgba }, x, y, c.sampleSize);
        if (!rgb) return c;
        lastSample.current = { x, y };
        const tool: Eyedropper = mods.altKey ? "subtract" : mods.shiftKey ? "add" : c.eyedropper;
        const sample = { rgb, subtract: tool === "subtract", at: { u: Math.min(1, Math.max(0, x / img.width)), v: Math.min(1, Math.max(0, y / img.height)) } };
        // Sampling a colour means "this colour": a preset gives way to it.
        const current = c.settings.kind === "sampled" ? c.settings.samples : [];
        let samples: typeof current;
        if (tool === "sample") samples = [sample];
        else {
          // A drag over one colour adds it once.
          const [L, A, B] = rgbToLab(...rgb);
          const again = current.some((s) => s.subtract === sample.subtract && Math.hypot(...rgbToLab(...s.rgb).map((v, i) => v - [L, A, B][i])) < 1);
          if (again && !c.settings.localized) return c;
          if (current.length >= MAX_SAMPLES) return c;
          samples = [...current, sample];
        }
        return withPreview({ ...c, settings: { ...c.settings, kind: "sampled", samples } }, c);
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- withPreview reads refs only
    []
  );

  const removeColorSample = useCallback(
    (index: number) =>
      setColorRange((c) => (c ? withPreview({ ...c, settings: { ...c.settings, samples: c.settings.samples.filter((_, i) => i !== index) } }, c) : c)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- withPreview reads refs only
    []
  );

  /** Close Color Range: OK makes the result the selection, as one undo step (and one step of an action being recorded). */
  const closeColorRange = useCallback(
    (keep: boolean) => {
      const c = colorRange;
      const img = rangeImage.current;
      setColorRange(null);
      rangeImage.current = null;
      lastSample.current = null;
      if (!keep || !c || !img) return;
      if (c.settings.kind === "sampled" && !c.settings.samples.some((s) => !s.subtract)) {
        notify("info", tr("selection.useSelection.noColourWasSampledSoThe"));
        return;
      }
      const result = c.preview;
      if (isEmptySelection(result, 127)) notify("info", tr("selection.useSelection.noPixelsAreMoreThan50"));
      rec({ type: "colorRange", settings: c.settings, mode: c.combine }, () => setSelection(result, tr("common.colorRange")));
    },
    [colorRange, notify, setSelection]
  );

  // Another design shown, or the label resized: what was read no longer matches.
  const sessionKey = `${design.id}|${size.width}x${size.height}`;
  useEffect(() => {
    setColorRange(null);
    rangeImage.current = null;
  }, [sessionKey]);

  /** Playing a recorded Color Range: the same settings on the label as it is now. The reason it couldn't, or null. */
  const applyColorRange = useCallback(
    async (settings: ColorRangeSettings, mode: SelectionMode): Promise<string | null> => {
      const rgba = await fullRgba();
      const sz = latest.current.size;
      if (!rgba || rgba.width !== sz.width || rgba.height !== sz.height) return "the label's pixels couldn't be read";
      apply(withData(sz, colorRangeMask(prepareColorRange(rgba), settings)), mode, tr("common.colorRange"));
      return null;
    },
    [apply, fullRgba]
  );

  /** The ants of Color Range's result, in its None view. */
  const rangeAnts = colorRange?.view === "ants" ? colorRange.preview : null;
  const rangeOutline = useMemo(() => (rangeAnts ? outlinePath(rangeAnts) : ""), [rangeAnts]);

  /** In Select and Mask's ants view, the ants follow the refined result. */
  const refineAnts = refine?.view === "ants" ? refine.preview : null;
  const refineOutline = useMemo(() => (refineAnts ? outlinePath(refineAnts) : ""), [refineAnts]);

  /** Close Select and Mask; returns the refined selection when kept. */
  const closeRefine = useCallback(
    (keep: boolean): Selection | null => {
      const r = refine;
      // The preview may lag the last slider move by a tick; compute it fresh.
      const result = r && keep ? refineSelection(r.base, refineImage.current, toRefine(r.settings, r.base.pxPerMm)) : null;
      setRefine(null);
      refineImage.current = null;
      return result;
    },
    [refine]
  );

  return {
    size,
    selection,
    hasSelection,
    /** The ants to draw: the selection's, or the preview's in Select and Mask or Color Range. */
    outline: refine?.view === "ants" ? refineOutline : colorRange?.view === "ants" ? rangeOutline : outline,
    busy,
    setBusy,
    setSelection,
    apply,
    deselect,
    reselect,
    canReselect: !!previous.current[design.id],
    selectAll,
    invert,
    modify,
    handleGesture,
    selectSubject,
    selectByText,
    loadLayerPixels,
    loadLayerMask,
    fullRgba,
    regionPng,
    refine,
    openRefine,
    patchRefine,
    refineHair,
    closeRefine,
    colorRange,
    openColorRange,
    patchColorRange,
    sampleColorRange,
    removeColorSample,
    closeColorRange,
    applyColorRange,
  };
};

export type SelectionApi = ReturnType<typeof useSelection>;
