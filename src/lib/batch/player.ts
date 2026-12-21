/**
 * Playing an action on a picture with no editor behind it.
 *
 * In the editor an action plays through the open document: each step waits
 * for a render, reads what is selected, and lands in the undo history. A
 * batch can't borrow that — hundreds of pictures would march through the
 * user's document and history while they work. So this is the same steps on
 * a document that exists only here: a design, what is selected in it, and a
 * pixel selection. Every step goes through the same library code the editor
 * uses (the filters, masks, layer order, alignment…), so a step does to a
 * batch picture what it does on the canvas.
 *
 * A step that can't apply stops the action with the reason in words; the
 * caller reports the picture as failed and goes on to the next.
 */
import type { LabelDesign, LabelElement, LayerGroup, RasterElement } from "../../types";
import type { ActionCommand, ActionDef, StepOp } from "../actions/model";
import { layerTypeName, playable } from "../actions/model";
import { editPatches, resolveTarget, selectionFor } from "../actions/apply";
import { align, alignReference, distribute } from "../align";
import { colorModeOf, convertColorMode, filterGalleryAvailability } from "../colorMode";
import { createElement } from "../defaults";
import { filterLayerPixels, filterMaskFromSelection, filterTarget, newSmartFilter, rasterizeLayer, releaseLayerPixels } from "../filterOps";
import { filterLabel, newSeed } from "../filters";
import { applyMaskToRaster, buildMask, clearRasterPixels, hideSelectionInMask, invertMask, layerViaCopy } from "../layerOps";
import type { LayerState } from "../layers";
import { arrangeItems, deleteItems, duplicateItems, expandSelection, groupItems, isGroupId, itemBounds, moveItems, stepItem, topLevelItems, ungroup } from "../layers";
import type { Selection } from "../selection/mask";
import { combine, fullSelection, invertSelection, isEmptySelection, regridSelection, selectionSize, withData } from "../selection/mask";
import { colorRangeMask, prepareColorRange } from "../selection/colorRange";
import { composeRgba } from "../selection/compose";
import { borderSelection, contractSelection, expandSelection as growSelection, featherSelection, smoothSelection } from "../selection/morph";
import { fillEllipse, fillPolygon, fillRect, simplifyPath } from "../selection/shapes";
import { convertToSmartObject, isSmartObject, pruneSources } from "../smartObjects";
import { MAX_ELEMENTS } from "../storage";
import { settleDesign } from "../settle";
import { newId } from "../units";
import { tr } from "../../i18n";

/** A document as an action sees it: the design, the selected layers and groups, and the pixel selection. */
export interface BatchDoc {
  design: LabelDesign;
  selectedIds: string[];
  selection: Selection | null;
}

/** A step couldn't apply to this picture. The message says which step and why. */
export class PlayError extends Error {}

export interface PlayOptions {
  signal?: AbortSignal;
  /** Called as each step starts: its place (from 0), how many there are, and its name. */
  onStep?: (index: number, total: number, label: string) => void;
  /** The serial number the design shows, where a step draws it. */
  number?: number;
}

/** What an op did: the document after it, or the reason it couldn't. */
type Result = BatchDoc | string;

const layersOf = (d: LabelDesign): LayerState => ({ elements: d.elements, groups: d.groups ?? [] });

const withLayers = (d: LabelDesign, next: LayerState): LabelDesign => {
  const { groups: _old, ...rest } = d;
  void _old;
  // Contents nothing points at any more (a deleted smart object) go too.
  return pruneSources({ ...rest, elements: next.elements, ...(next.groups.length ? { groups: next.groups } : {}) });
};

const patchedElement = (el: LabelElement, patch: Partial<LabelElement>): LabelElement => {
  const out = { ...el, ...patch } as Record<string, unknown>;
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out as unknown as LabelElement;
};

const patchMany = (doc: BatchDoc, patches: Record<string, Partial<LabelElement>>): BatchDoc => ({
  ...doc,
  design: { ...doc.design, elements: doc.design.elements.map((e) => (patches[e.id] ? patchedElement(e, patches[e.id]) : e)) },
});

const patchOne = (doc: BatchDoc, id: string, patch: Partial<LabelElement>): BatchDoc => patchMany(doc, { [id]: patch });

/** The one selected layer, as the editor's single-layer commands mean it. */
const single = (doc: BatchDoc): LabelElement | null =>
  doc.selectedIds.length === 1 ? doc.design.elements.find((e) => e.id === doc.selectedIds[0]) ?? null : null;

const hasPixels = (doc: BatchDoc): doc is BatchDoc & { selection: Selection } => !!doc.selection && !isEmptySelection(doc.selection);

const gridOf = (d: LabelDesign) => selectionSize(d.width, d.height);

const NEEDS_LAYER = "it needs one selected layer";
const NEEDS_LAYERS = "it needs selected layers";
const NEEDS_PIXELS = "it needs a pixel selection, and there is none";

const addElement = (doc: BatchDoc, element: LabelElement): Result => {
  if (doc.design.elements.length >= MAX_ELEMENTS) return "this design has reached its layer limit";
  const layers = layersOf(doc.design);
  const appended = { ...layers, elements: [...layers.elements, element] };
  // A new layer goes above the selected one (or inside the selected group), as in the editor.
  const anchor = doc.selectedIds[doc.selectedIds.length - 1];
  const placed = anchor && (isGroupId(anchor, layers.groups) || layers.elements.some((e) => e.id === anchor))
    ? moveItems(appended, [element.id], anchor, isGroupId(anchor, layers.groups) ? "inside" : "above")
    : appended;
  return { ...doc, design: withLayers(doc.design, placed), selectedIds: [element.id] };
};

const alignBoxes = (doc: BatchDoc) => {
  const layers = layersOf(doc.design);
  return topLevelItems(doc.selectedIds, layers)
    .map((id) => itemBounds(id, layers))
    .filter((b): b is NonNullable<typeof b> => !!b);
};

/** Move each aligned item (and, for a group, every layer in it) to where it was put. */
const applyMoves = (doc: BatchDoc, boxes: ReturnType<typeof alignBoxes>, moves: Record<string, { x: number; y: number }>): BatchDoc => {
  const layers = layersOf(doc.design);
  const patches: Record<string, Partial<LabelElement>> = {};
  for (const box of boxes) {
    const to = moves[box.id];
    if (!to) continue;
    for (const id of expandSelection([box.id], layers)) {
      const el = doc.design.elements.find((e) => e.id === id);
      if (el) patches[id] = { x: Math.round((el.x + to.x - box.x) * 1000) / 1000, y: Math.round((el.y + to.y - box.y) * 1000) / 1000 };
    }
  }
  return patchMany(doc, patches);
};

const runCommand = async (doc: BatchDoc, c: ActionCommand, opts: PlayOptions): Promise<Result> => {
  const { design } = doc;
  const one = single(doc);
  const grid = gridOf(design);
  switch (c.type) {
    case "filter": {
      if (!one) return NEEDS_LAYER;
      const target = filterTarget(one);
      if (target === "none") return tr("batch.player.nameHasNoPixelsForSettings", { name: one.name, settings: filterLabel(c.settings) });
      if (target === "needsConversion") return tr("batch.player.nameIsATypeLayerRecord", { name: one.name, type: layerTypeName(one.type) });
      if (c.settings.kind === "filterGallery") {
        const avail = filterGalleryAvailability(colorModeOf(design));
        if (!avail.ok) return avail.reason;
      }
      // Each picture gets its own grain, as each run from the menu does.
      const s = "seed" in c.settings ? ({ ...c.settings, seed: newSeed() } as typeof c.settings) : c.settings;
      if (isSmartObject(one)) {
        const mask = !one.filterMask ? filterMaskFromSelection(one, doc.selection) : null;
        return patchOne(doc, one.id, { filters: [...(one.filters ?? []), newSmartFilter(s)], ...(mask ? { filterMask: mask } : {}) } as Partial<LabelElement>);
      }
      if (one.type !== "raster" && one.type !== "image") return tr("batch.player.nameHasNoPixelsForSettings", { name: one.name, settings: filterLabel(c.settings) });
      try {
        // Behind anything the editor itself asks the workers for.
        const patch = await filterLayerPixels(one, s, doc.selection, { signal: opts.signal, priority: "background" });
        if (!patch) return `the pixels of “${one.name}” couldn’t be read`;
        return patchOne(doc, one.id, patch as Partial<LabelElement>);
      } finally {
        releaseLayerPixels();
      }
    }
    case "fill":
      return tr("batch.player.fillCantRunInABatch");
    case "reselect":
      return "there is no earlier selection to bring back";
    case "selectAll":
      return { ...doc, selection: fullSelection(grid) };
    case "deselect":
      return { ...doc, selection: null };
    case "invertSelection":
      return { ...doc, selection: doc.selection ? invertSelection(doc.selection) : fullSelection(grid) };
    case "modifySelection": {
      if (!hasPixels(doc)) return NEEDS_PIXELS;
      const px = c.amount * doc.selection.pxPerMm;
      const ops = { expand: growSelection, contract: contractSelection, feather: featherSelection, smooth: smoothSelection, border: borderSelection };
      return { ...doc, selection: ops[c.modify](doc.selection, px) };
    }
    case "selectShape": {
      const k = grid.pxPerMm;
      const r = { x: c.rect.x * k, y: c.rect.y * k, width: c.rect.width * k, height: c.rect.height * k };
      const shape = c.shape === "rect" ? fillRect(grid, r) : fillEllipse(grid, r);
      return { ...doc, selection: combine(doc.selection, shape, c.mode) };
    }
    case "selectLasso": {
      const pts = simplifyPath(
        c.points.map((p) => ({ x: p.x * grid.pxPerMm, y: p.y * grid.pxPerMm })),
        0.75
      );
      if (pts.length < 3) return c.mode === "new" ? { ...doc, selection: null } : doc;
      return { ...doc, selection: combine(doc.selection, fillPolygon(grid, pts), c.mode) };
    }
    case "addMask": {
      if (!one) return NEEDS_LAYER;
      const fromSelection = c.mask === "reveal-selection" || c.mask === "hide-selection";
      if (fromSelection && !hasPixels(doc)) return NEEDS_PIXELS;
      const mask = await buildMask(one, c.mask, hasPixels(doc) ? doc.selection : null);
      if (!mask) return NEEDS_PIXELS;
      const next = patchOne(doc, one.id, { mask });
      return fromSelection ? { ...next, selection: null } : next;
    }
    case "invertMask":
    case "applyMask":
    case "deleteMask": {
      if (!one) return NEEDS_LAYER;
      if (!one.mask) return tr("batch.player.nameHasNoLayerMask", { name: one.name });
      if (c.type === "deleteMask") return patchOne(doc, one.id, { mask: undefined });
      if (c.type === "invertMask") {
        const mask = await invertMask(one);
        return mask ? patchOne(doc, one.id, { mask }) : `the mask of “${one.name}” couldn’t be read`;
      }
      if (one.type !== "raster") return `only pixel layers can have their mask applied, and “${one.name}” is a ${layerTypeName(one.type)} layer`;
      const src = await applyMaskToRaster(one);
      return src ? patchOne(doc, one.id, { src, mask: undefined } as Partial<LabelElement>) : `the mask of “${one.name}” couldn’t be applied`;
    }
    case "clearPixels": {
      if (!one) return NEEDS_LAYER;
      if (!hasPixels(doc)) return NEEDS_PIXELS;
      if (one.type === "raster") {
        const src = await clearRasterPixels(one, doc.selection);
        return src ? patchOne(doc, one.id, { src } as Partial<LabelElement>) : `the pixels of “${one.name}” couldn’t be read`;
      }
      return patchOne(doc, one.id, { mask: await hideSelectionInMask(one, doc.selection) });
    }
    case "layerViaCopy": {
      if (!hasPixels(doc)) return NEEDS_PIXELS;
      const overrides = await layerViaCopy(design, doc.selection, one, opts.number ?? 1);
      if (!overrides) return "the selected pixels couldn’t be copied";
      return addElement(doc, { ...createElement("image", design), ...overrides, id: newId() } as LabelElement);
    }
    case "rasterize": {
      if (!one) return NEEDS_LAYER;
      if (one.type === "image" || one.type === "raster") return doc;
      if (one.type === "adjustment") return tr("batch.player.nameIsAnAdjustmentLayerIt", { name: one.name });
      const raster: RasterElement | null = await rasterizeLayer(one, design, opts.number ?? 1);
      if (!raster) return tr("batch.player.nameCouldntBeRasterized", { name: one.name });
      return { ...doc, design: pruneSources({ ...design, elements: design.elements.map((e) => (e.id === one.id ? raster : e)) }) };
    }
    case "convertToSmartObject": {
      if (doc.selectedIds.length === 0) return NEEDS_LAYERS;
      const made = convertToSmartObject({ ...layersOf(design), smartObjects: design.smartObjects ?? [] }, doc.selectedIds, newId);
      if (!made) return "the selected layers couldn’t be made into a smart object";
      const { groups: _old, ...rest } = design;
      void _old;
      return {
        ...doc,
        design: { ...rest, elements: made.elements, ...(made.groups.length ? { groups: made.groups } : {}), smartObjects: made.smartObjects },
        selectedIds: [made.id],
      };
    }
    case "duplicateLayers": {
      if (doc.selectedIds.length === 0) return NEEDS_LAYERS;
      const layers = layersOf(design);
      if (expandSelection(doc.selectedIds, layers).length > MAX_ELEMENTS - layers.elements.length) return "this design has reached its layer limit";
      const copy = duplicateItems(layers, doc.selectedIds, newId);
      return { ...doc, design: withLayers(design, { elements: copy.elements, groups: copy.groups }), selectedIds: copy.copies };
    }
    case "groupLayers": {
      if (doc.selectedIds.length === 0) return NEEDS_LAYERS;
      const layers = layersOf(design);
      const group: LayerGroup = { id: newId(), name: tr("batch.player.groupCount", { count: layers.groups.length + 1 }), visible: true, collapsed: false };
      return { ...doc, design: withLayers(design, groupItems(layers, doc.selectedIds, group)), selectedIds: [group.id] };
    }
    case "ungroupLayers": {
      const layers = layersOf(design);
      const targets = doc.selectedIds.filter((id) => isGroupId(id, layers.groups));
      if (targets.length === 0) return "it needs a selected group";
      const children = layers.elements
        .filter((e) => e.groupId && targets.includes(e.groupId))
        .map((e) => e.id)
        .concat(layers.groups.filter((g) => g.parentId && targets.includes(g.parentId)).map((g) => g.id));
      return { ...doc, design: withLayers(design, targets.reduce((acc, id) => ungroup(acc, id), layers)), selectedIds: children };
    }
    case "arrange":
      if (doc.selectedIds.length === 0) return NEEDS_LAYERS;
      return { ...doc, design: withLayers(design, arrangeItems(layersOf(design), doc.selectedIds, c.to)) };
    case "reorder":
      if (doc.selectedIds.length !== 1) return "it needs a selected layer";
      return { ...doc, design: withLayers(design, stepItem(layersOf(design), doc.selectedIds[0], c.direction)) };
    case "align": {
      const boxes = alignBoxes(doc);
      const ref = alignReference(boxes, c.target, design);
      if (!ref) return NEEDS_LAYERS;
      return applyMoves(doc, boxes, align(boxes, c.alignment, ref));
    }
    case "distribute": {
      const boxes = alignBoxes(doc);
      if (boxes.length < 2) return "it needs at least two selected layers";
      const ref = alignReference(boxes, "selection", design);
      if (!ref) return NEEDS_LAYERS;
      return applyMoves(doc, boxes, distribute(boxes, c.direction, ref));
    }
    case "colorMode":
      return { ...doc, design: { ...design, ...convertColorMode(design, c.mode) } };
    case "colorRange": {
      // Every layer, as the editor's Color Range reads the label by default.
      const rgba = await composeRgba(design, { pxPerMm: grid.pxPerMm, background: true, number: opts.number ?? 1 });
      if (!rgba || rgba.width !== grid.width || rgba.height !== grid.height) return "the picture's pixels couldn't be read";
      const shape = withData(grid, colorRangeMask(prepareColorRange(rgba), c.settings));
      return { ...doc, selection: combine(doc.selection, shape, c.mode) };
    }
  }
};

/** One op of a step. */
export const runOp = async (doc: BatchDoc, op: StepOp, opts: PlayOptions = {}): Promise<Result> => {
  const { design } = doc;
  switch (op.op) {
    case "command":
      return runCommand(doc, op.command, opts);
    case "editLayers": {
      const ids = resolveTarget(design, doc.selectedIds, op.target);
      if (!ids.ok) return ids.error;
      const patches = editPatches(design, ids.value, op);
      if (!patches.ok) return patches.error;
      return patchMany(doc, patches.value);
    }
    case "addLayer": {
      const element = { ...createElement(op.element.type, design), ...structuredClone(op.element), id: newId() } as LabelElement;
      delete element.groupId;
      // Fill and adjustment layers cover the whole picture, whatever size the one they were recorded on was.
      if (element.type === "adjustment") Object.assign(element, { x: 0, y: 0, width: design.width, height: design.height });
      return addElement(doc, element);
    }
    case "deleteLayers": {
      const ids = resolveTarget(design, doc.selectedIds, op.target);
      if (!ids.ok) return ids.error;
      return { ...doc, design: withLayers(design, deleteItems(layersOf(design), ids.value)), selectedIds: doc.selectedIds.filter((id) => !ids.value.includes(id)) };
    }
    case "selectLayers": {
      const ids = selectionFor(design, op);
      return ids.ok ? { ...doc, selectedIds: ids.value } : ids.error;
    }
    case "setDocument": {
      const next = { ...design, ...op.patch };
      const resized = next.width !== design.width || next.height !== design.height;
      // The pixel selection keeps its place on a document that changed size.
      return { ...doc, design: next, selection: doc.selection && resized ? regridSelection(doc.selection, gridOf(next)) : doc.selection };
    }
    case "addGuides":
      return { ...doc, design: { ...design, guides: [...(design.guides ?? []), ...op.guides.map((g) => ({ ...g, id: newId() }))] } };
    case "clearGuides": {
      const { guides: _old, ...rest } = design;
      void _old;
      return { ...doc, design: rest };
    }
    case "unsupported":
      return op.reason;
  }
};

const aborted = () => new DOMException("Cancelled", "AbortError");

/**
 * Play every step of `action` that is switched on, in order, on `doc`.
 * Resolves with the document as the action left it; rejects with a
 * `PlayError` naming the step that couldn't apply (the document passed in is
 * never changed, so a failure leaves nothing half done).
 */
export const playAction = async (doc: BatchDoc, action: ActionDef, opts: PlayOptions = {}): Promise<BatchDoc> => {
  const steps = action.steps.filter(playable);
  let current = doc;
  for (const [index, step] of steps.entries()) {
    if (opts.signal?.aborted) throw aborted();
    opts.onStep?.(index, steps.length, step.label);
    for (const op of step.ops) {
      let result: Result;
      try {
        result = await runOp(current, op, opts);
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") throw e;
        result = e instanceof Error && e.message ? e.message : tr("batch.player.somethingWentWrong");
      }
      if (typeof result === "string") throw new PlayError(tr("batch.player.stepIndexLabelResult", { index: index + 1, label: step.label, result: result.replace(/\.$/, "") }));
      // Point text and its box stay in step, and frames lay out again, as after any edit in the editor.
      current = result.design === current.design ? result : { ...result, design: settleDesign(current.design, result.design) };
    }
  }
  return current;
};
