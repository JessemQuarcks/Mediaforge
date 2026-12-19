/**
 * The Freeform Gradient tool for the editor: what a press on the canvas
 * does to the selected freeform gradient fill layer, what is shown while it
 * is dragged, and what is written when it is let go.
 *
 * Points mode — press on a point to take hold of it and drag it; on the
 * selected point's ring knob to change its spread; anywhere else on the
 * layer to drop a new point in the foreground colour (and drag it where it
 * goes). Mesh mode — press on a node to drag it; anywhere else on the mesh
 * to add a row and a column through that spot, the new node taking the
 * foreground colour. In both, Alt-click deletes (a mesh node takes its
 * inner row and column with it), Shift-click recolours with the foreground
 * colour, and Delete removes the selected point or lines.
 *
 * With no freeform gradient selected, a press picks the one under it — or
 * makes a new one over the whole label (the selection, if there is one,
 * becomes its mask).
 *
 * Every drag is one undo step. While it lasts the canvas draws the layer
 * with the gradient as dragged (`applyPreview`), without the design being
 * touched until the button is let go.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import type { AdjustmentElement, FreeformMode, LabelDesign, LabelElement } from "../../types";
import type { SelectionApi } from "../selection/useSelection";
import { maskFromPixels, selectionToMaskPixels } from "../masks";
import { createElement } from "../defaults";
import type { Pt } from "../transform";
import { apply, boxToLabel, invert } from "../transform";
import type { FreeformToolSettings } from "./settings";
import type { FreeformFill } from "./model";
import {
  addPoint,
  asDraft,
  defaultFreeform,
  insertMeshLines,
  meshFromPoints,
  meshLines,
  meshParamAt,
  removeMeshLines,
  removePoint,
  resizeMesh,
  updateNode,
  updatePoint,
  withMode,
} from "./model";
import { newId } from "../units";
import { tr } from "../../i18n";

export type FreeformLayer = AdjustmentElement & { adjustment: FreeformFill };

/** The freeform gradient fill layer the tool works on, if that is what this is. */
export const freeformLayer = (el: LabelElement | null | undefined): FreeformLayer | null =>
  el?.type === "adjustment" && el.adjustment.kind === "freeformGradient" ? (el as FreeformLayer) : null;

/** Which handle is picked: a point (by id) or a mesh node (by index). */
export type FreeformHandle = { kind: "point"; id: string } | { kind: "node"; index: number };

/** What the canvas draws over the layer, in label mm. */
export interface FreeformHandles {
  mode: FreeformMode;
  /** The layer's box, corner by corner. */
  box: Pt[];
  points: { id: string; at: Pt; color: string; radius: number; knob: Pt; selected: boolean }[];
  nodes: { index: number; at: Pt; color: string; selected: boolean }[];
  /** The mesh's lines as the surface bends them. */
  lines: Pt[][];
}

export interface FreeformMods {
  alt: boolean;
  shift: boolean;
}

/** A press that turned into something to drag. */
export interface FreeformDrag {
  move: (at: Pt) => void;
  end: () => void;
  cancel: () => void;
}

export interface FreeformToolDeps {
  design: LabelDesign;
  /** The one selected layer, if exactly one is. */
  selected: LabelElement | null;
  sel: SelectionApi;
  settings: FreeformToolSettings;
  /** The colour new points and nodes take: the foreground colour. */
  color: string;
  addElement: (type: "adjustment", overrides: Partial<LabelElement>) => string | null;
  selectLayer: (id: string) => void;
  /** Patch layers as one undo step; calls sharing `key` join it. */
  patchElements: (patches: Record<string, Partial<LabelElement>>, key: string, label?: string) => void;
  batch: <T>(label: string, fn: () => T) => T;
  notify: (tone: "info" | "error", message: string) => void;
}

/** Box fractions ⇄ label mm, through the layer's rotation, flips and distortion. */
export const boxMapping = (el: LabelElement) => {
  const m = boxToLabel(el);
  const inv = invert(m);
  return {
    toLabel: (x: number, y: number): Pt => apply(m, { x: el.x + x * el.width, y: el.y + y * el.height }),
    toBox: (p: Pt): Pt => {
      const b = inv ? apply(inv, p) : p;
      return { x: (b.x - el.x) / Math.max(el.width, 1e-9), y: (b.y - el.y) / Math.max(el.height, 1e-9) };
    },
  };
};

const diagonal = (el: Pick<LabelElement, "width" | "height">) => Math.max(Math.hypot(el.width, el.height), 1e-9);
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** The handles of a layer, with `fill` standing in for its own while it is dragged. */
export const handlesOf = (el: FreeformLayer, fill: FreeformFill, picked: FreeformHandle | null): FreeformHandles => {
  const map = boxMapping(el);
  const diag = diagonal(el);
  const box = [map.toLabel(0, 0), map.toLabel(1, 0), map.toLabel(1, 1), map.toLabel(0, 1)];
  if (fill.mode === "points") {
    return {
      mode: "points",
      box,
      points: fill.points.map((p) => {
        const at = map.toLabel(p.x, p.y);
        const radius = p.spread * diag;
        return { id: p.id, at, color: p.color, radius, knob: { x: at.x + radius, y: at.y }, selected: picked?.kind === "point" && picked.id === p.id };
      }),
      nodes: [],
      lines: [],
    };
  }
  return {
    mode: "mesh",
    box,
    points: [],
    nodes: fill.mesh.nodes.map((n, index) => ({ index, at: map.toLabel(n.x, n.y), color: n.color, selected: picked?.kind === "node" && picked.index === index })),
    lines: meshLines(fill.mesh).map((line) => line.map((p) => map.toLabel(p.x, p.y))),
  };
};

/** What the canvas shows while a handle is dragged. */
interface Preview {
  id: string;
  fill: FreeformFill;
}

export const useFreeformTool = (deps: FreeformToolDeps) => {
  const latest = useRef(deps);
  latest.current = deps;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [picked, setPicked] = useState<{ layer: string; handle: FreeformHandle } | null>(null);

  const layer = freeformLayer(deps.selected);
  const handle = picked && layer && picked.layer === layer.id ? picked.handle : null;
  // A handle that no longer exists (deleted, undone) is no longer picked.
  const live =
    handle && layer
      ? handle.kind === "point"
        ? layer.adjustment.points.some((p) => p.id === handle.id)
        : !!layer.adjustment.mesh.nodes[handle.index]
      : false;
  const selectedHandle = live ? handle : null;

  const fillShown = layer ? (preview?.id === layer.id ? preview.fill : layer.adjustment) : null;
  const handles = useMemo(() => (layer && fillShown ? handlesOf(layer, fillShown, selectedHandle) : null), [layer, fillShown, selectedHandle]);

  const pick = (id: string, h: FreeformHandle | null) => setPicked(h ? { layer: id, handle: h } : null);

  /** Write a fill to its layer: one undo step, or part of the one `key` names. */
  const commit = (el: FreeformLayer, fill: FreeformFill, label: string, key = `freeform:${el.id}:${Date.now()}`) => {
    // A copy: what was drawn smaller while it was dragged is drawn in full now.
    latest.current.patchElements({ [el.id]: { adjustment: { ...fill } } as Partial<LabelElement> }, key, label);
  };

  /** A new freeform gradient over the whole label, made the selected layer. */
  const create = (d: FreeformToolDeps): void => {
    const made = createElement("adjustment", d.design) as AdjustmentElement;
    const size = { width: d.design.width, height: d.design.height };
    const seed = defaultFreeform(d.settings.mode, size);
    const base: Partial<AdjustmentElement> = {
      x: 0,
      y: 0,
      width: d.design.width,
      height: d.design.height,
      rotation: 0,
      // The mesh made from the same seed as the points, so the two modes start out alike.
      adjustment: { ...seed, mesh: meshFromPoints(seed.points, d.settings.columns, d.settings.rows, size) },
    };
    if (d.sel.hasSelection && d.sel.selection) {
      const px = selectionToMaskPixels(d.sel.selection, { ...made, ...base } as AdjustmentElement);
      base.mask = maskFromPixels(px.data, px.pxWidth, px.pxHeight);
    }
    const n = d.design.elements.filter((e) => freeformLayer(e)).length + 1;
    const label = tr("tools.freeformGradient");
    d.batch(tr("freeform.newFreeformGradient"), () => {
      const id = d.addElement("adjustment", { ...base, name: n > 1 ? `${label} ${n}` : label } as Partial<LabelElement>);
      if (!id) d.notify("error", tr("app.thisDesignHasReachedItsLayer"));
      else {
        if (base.mask) d.sel.deselect();
        d.notify("info", d.settings.mode === "points" ? tr("freeform.addedClickToDropPoints") : tr("freeform.addedDragTheNodes"));
      }
    });
  };

  /** A drag of `el` whose fill each move works out afresh from where the press began. */
  const dragging = (el: FreeformLayer, start: FreeformFill, next: (at: Pt) => FreeformFill, label: string, commitAnyway: boolean): FreeformDrag => {
    let current = start;
    let moved = false;
    const show = (fill: FreeformFill) => setPreview({ id: el.id, fill: asDraft({ ...fill }) });
    if (commitAnyway) show(start);
    return {
      move: (at) => {
        moved = true;
        current = next(at);
        show(current);
      },
      end: () => {
        if (moved || commitAnyway) commit(el, current, label);
        setPreview(null);
      },
      cancel: () => setPreview(null),
    };
  };

  /** A press on the canvas at `at` (label mm). `reach`: how near a handle counts as on it, mm. */
  const press = useCallback((at: Pt, mods: FreeformMods, reach: number): FreeformDrag | null => {
    const d = latest.current;
    const el = freeformLayer(d.selected);
    if (!el) {
      // A freeform gradient under the press is picked; otherwise one is made.
      const under = [...d.design.elements].reverse().find((e) => {
        const f = freeformLayer(e);
        if (!f || !e.visible) return false;
        const p = boxMapping(e).toBox(at);
        return p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
      });
      if (under) d.selectLayer(under.id);
      else create(d);
      return null;
    }
    const fill = el.adjustment;
    const map = boxMapping(el);
    const shown = handlesOf(el, fill, picked?.layer === el.id ? picked.handle : null);
    const box = map.toBox(at);

    if (fill.mode === "points") {
      // The picked point's spread knob first: it may sit over another point.
      const knob = shown.points.find((p) => p.selected && dist(p.knob, at) <= reach);
      if (knob && !mods.alt && !mods.shift) {
        return dragging(el, fill, (to) => updatePoint(fill, knob.id, { spread: dist(knob.at, to) / diagonal(el) }), tr("freeform.pointSpread"), false);
      }
      const hit = [...shown.points].reverse().find((p) => dist(p.at, at) <= reach);
      if (hit) {
        if (mods.alt) {
          commit(el, removePoint(fill, hit.id), tr("freeform.deletePoint"));
          pick(el.id, null);
          return null;
        }
        pick(el.id, { kind: "point", id: hit.id });
        if (mods.shift) {
          commit(el, updatePoint(fill, hit.id, { color: d.color }), tr("freeform.pointColour"));
          return null;
        }
        // Held where it was taken, not jumped to its centre.
        const dx = box.x - fill.points.find((p) => p.id === hit.id)!.x;
        const dy = box.y - fill.points.find((p) => p.id === hit.id)!.y;
        return dragging(el, fill, (to) => {
          const b = map.toBox(to);
          return updatePoint(fill, hit.id, { x: b.x - dx, y: b.y - dy });
        }, tr("freeform.movePoint"), false);
      }
      if (box.x < 0 || box.x > 1 || box.y < 0 || box.y > 1 || mods.alt) {
        pick(el.id, null);
        return null;
      }
      const id = newId();
      const added = addPoint(fill, { id, x: box.x, y: box.y, color: d.color, spread: d.settings.spread });
      if (added === fill) {
        d.notify("info", tr("freeform.thatIsAsManyPointsAsItHolds"));
        return null;
      }
      pick(el.id, { kind: "point", id });
      return dragging(el, added, (to) => {
        const b = map.toBox(to);
        return updatePoint(added, id, { x: b.x, y: b.y });
      }, tr("freeform.addPoint"), true);
    }

    // Mesh.
    const node = [...shown.nodes].reverse().find((n) => dist(n.at, at) <= reach);
    if (node) {
      if (mods.alt) {
        const less = removeMeshLines(fill.mesh, node.index);
        if (!less) d.notify("info", tr("freeform.theEdgesOfTheMeshStay"));
        else commit(el, { ...fill, mesh: less }, tr("freeform.deleteMeshLines"));
        pick(el.id, null);
        return null;
      }
      pick(el.id, { kind: "node", index: node.index });
      if (mods.shift) {
        commit(el, updateNode(fill, node.index, { color: d.color }), tr("freeform.nodeColour"));
        return null;
      }
      const n = fill.mesh.nodes[node.index];
      const dx = box.x - n.x;
      const dy = box.y - n.y;
      return dragging(el, fill, (to) => {
        const b = map.toBox(to);
        return updateNode(fill, node.index, { x: b.x - dx, y: b.y - dy });
      }, tr("freeform.moveNode"), false);
    }
    const uv = mods.alt ? null : meshParamAt(fill.mesh, box.x, box.y);
    const inserted = uv ? insertMeshLines(fill.mesh, uv.u, uv.v) : null;
    if (!inserted) {
      if (uv) d.notify("info", tr("freeform.theMeshIsAsFineAsItGoes"));
      pick(el.id, null);
      return null;
    }
    const added = updateNode({ ...fill, mesh: inserted.mesh }, inserted.index, { color: d.color });
    pick(el.id, { kind: "node", index: inserted.index });
    const start = added.mesh.nodes[inserted.index];
    return dragging(el, added, (to) => {
      const b = map.toBox(to);
      return updateNode(added, inserted.index, { x: b.x + (start.x - box.x), y: b.y + (start.y - box.y) });
    }, tr("freeform.addMeshLines"), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the latest deps through a ref
  }, [picked]);

  /** Delete the picked point, or the picked node's inner row and column. True when there was something to delete. */
  const deleteSelected = useCallback((): boolean => {
    const el = freeformLayer(latest.current.selected);
    if (!el || !selectedHandle) return false;
    if (selectedHandle.kind === "point") commit(el, removePoint(el.adjustment, selectedHandle.id), tr("freeform.deletePoint"));
    else {
      const less = removeMeshLines(el.adjustment.mesh, selectedHandle.index);
      if (!less) {
        latest.current.notify("info", tr("freeform.theEdgesOfTheMeshStay"));
        return true;
      }
      commit(el, { ...el.adjustment, mesh: less }, tr("freeform.deleteMeshLines"));
    }
    pick(el.id, null);
    return true;
  }, [selectedHandle]);

  /** The picked handle's colour, as the options bar shows it; null with nothing picked. */
  const pickedColor = layer && selectedHandle
    ? selectedHandle.kind === "point"
      ? layer.adjustment.points.find((p) => p.id === selectedHandle.id)?.color ?? null
      : layer.adjustment.mesh.nodes[selectedHandle.index]?.color ?? null
    : null;
  const pickedSpread = layer && selectedHandle?.kind === "point" ? layer.adjustment.points.find((p) => p.id === selectedHandle.id)?.spread ?? null : null;

  /** Recolour the picked handle. A run of changes from one colour picker is one undo step. */
  const setColor = (color: string) => {
    if (!layer || !selectedHandle) return;
    const key = `freeform-colour:${layer.id}:${selectedHandle.kind === "point" ? selectedHandle.id : selectedHandle.index}`;
    if (selectedHandle.kind === "point") commit(layer, updatePoint(layer.adjustment, selectedHandle.id, { color }), tr("freeform.pointColour"), key);
    else commit(layer, updateNode(layer.adjustment, selectedHandle.index, { color }), tr("freeform.nodeColour"), key);
  };

  const setSpread = (spread: number) => {
    if (!layer || selectedHandle?.kind !== "point") return;
    commit(layer, updatePoint(layer.adjustment, selectedHandle.id, { spread }), tr("freeform.pointSpread"), `freeform-spread:${layer.id}:${selectedHandle.id}`);
  };

  /** Switch the selected layer between points and mesh; both are kept. */
  const setMode = (mode: FreeformMode) => {
    if (!layer || layer.adjustment.mode === mode) return;
    commit(layer, withMode(layer.adjustment, mode), tr("freeform.mode"));
    pick(layer.id, null);
  };

  /** A finer or coarser mesh, sampled from the one there is. */
  const setMeshSize = (columns: number, rows: number) => {
    if (!layer) return;
    commit(layer, { ...layer.adjustment, mesh: resizeMesh(layer.adjustment.mesh, columns, rows) }, tr("freeform.meshSize"));
    pick(layer.id, null);
  };

  /** The design as the canvas should draw it: with what is being dragged in place. */
  const applyPreview = useCallback(
    (design: LabelDesign): LabelDesign =>
      preview
        ? { ...design, elements: design.elements.map((e) => (e.id === preview.id && freeformLayer(e) ? ({ ...e, adjustment: preview.fill } as LabelElement) : e)) }
        : design,
    [preview]
  );

  return {
    layer,
    handles,
    selectedHandle,
    pickedColor,
    pickedSpread,
    press,
    deleteSelected,
    setColor,
    setSpread,
    setMode,
    setMeshSize,
    applyPreview,
    previewing: preview !== null,
  };
};

export type FreeformToolApi = ReturnType<typeof useFreeformTool>;
