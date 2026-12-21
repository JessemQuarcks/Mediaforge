/**
 * Making and changing auto layout frames: a group (or a selection of
 * layers) turned into a frame that keeps the arrangement it already has; a
 * frame turned back into a group; a child pinned; a background put behind.
 *
 * These only say what the layout should be. Laying it out is the reflow
 * every edit ends with (lib/settle, lib/autoLayout/engine).
 */
import type { AutoLayout, LabelElement, LayerGroup, LayoutAlign, LayoutItem, LayoutPin } from "../../types";
import type { LayerState } from "../layers";
import { ancestorChain, canonicalize, groupItems, membersOf, topLevelItems } from "../layers";
import { pinOffsets } from "./engine";
import type { Rect } from "./model";
import { DEFAULT_LAYOUT, isFrame, r3, seenBox, unionRect } from "./model";

type ItemRef = { kind: "element" | "group"; id: string };

/** A group's direct children — layers and groups — bottom of the stack first. */
export const childrenOf = (state: LayerState, groupId: string): ItemRef[] => {
  const out: ItemRef[] = [];
  const seen = new Set<string>();
  for (const e of state.elements) {
    const chain = ancestorChain(e.groupId, state.groups);
    const at = chain.indexOf(groupId);
    if (at === -1) continue;
    const item: ItemRef = at === 0 ? { kind: "element", id: e.id } : { kind: "group", id: chain[at - 1] };
    if (!seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
};

/** The box an item is seen in: a layer's, a frame's, or the one round a group's visible layers. */
export const itemRect = (state: LayerState, item: ItemRef): Rect | null => {
  if (item.kind === "element") {
    const el = state.elements.find((e) => e.id === item.id);
    return el ? seenBox(el) : null;
  }
  const group = state.groups.find((g) => g.id === item.id);
  if (group?.layout) return { x: group.layout.x, y: group.layout.y, width: group.layout.width, height: group.layout.height };
  const members = new Set(membersOf(item.id, state));
  return unionRect(state.elements.filter((e) => members.has(e.id) && e.visible).map(seenBox));
};

const isShown = (state: LayerState, item: ItemRef) =>
  item.kind === "element" ? state.elements.find((e) => e.id === item.id)?.visible !== false : state.groups.find((g) => g.id === item.id)?.visible !== false;

/** The frame an item sits directly in, if its parent is one. */
export const frameOfItem = (state: LayerState, id: string): (LayerGroup & { layout: AutoLayout }) | null => {
  const el = state.elements.find((e) => e.id === id);
  const parentId = el ? el.groupId : state.groups.find((g) => g.id === id)?.parentId;
  const parent = parentId ? state.groups.find((g) => g.id === parentId) : undefined;
  return isFrame(parent) ? parent : null;
};

export const itemSettings = (state: LayerState, id: string): LayoutItem | undefined =>
  state.elements.find((e) => e.id === id)?.layoutItem ?? state.groups.find((g) => g.id === id)?.layoutItem;

/* -------------------------------------------------------------------------
 * Reading an arrangement
 * ---------------------------------------------------------------------- */

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const contains = (outer: Rect, inner: Rect, eps = 0.01) =>
  outer.x <= inner.x + eps && outer.y <= inner.y + eps && outer.x + outer.width >= inner.x + inner.width - eps && outer.y + outer.height >= inner.y + inner.height - eps;

/** How many neighbours, in order along an axis, sit clear of one another on it. */
const clearPairs = (rects: Rect[], row: boolean): number => {
  const sorted = [...rects].sort((a, b) => (row ? a.x - b.x : a.y - b.y));
  let n = 0;
  for (let i = 1; i < sorted.length; i += 1) {
    const end = row ? sorted[i - 1].x + sorted[i - 1].width : sorted[i - 1].y + sorted[i - 1].height;
    if ((row ? sorted[i].x : sorted[i].y) >= end - 0.01) n += 1;
  }
  return n;
};

export interface Arrangement {
  layout: AutoLayout;
  /** The children in the order they are laid out: first in the row or column first. */
  flow: string[];
  /** A layer lying behind all the others, which becomes the frame's background: pinned to its edges. */
  background: string | null;
}

/**
 * The layout a set of items already has, near enough: a row if they sit
 * side by side, a column if one above another; the gap they are most often
 * apart; the edge or middle they line up on. A shape or picture lying
 * behind everything else is the background, and its margins the padding.
 */
export const readArrangement = (state: LayerState, groupId: string): Arrangement => {
  const items = childrenOf(state, groupId).filter((it) => isShown(state, it));
  const rects = new Map(items.map((it) => [it.id, itemRect(state, it)]));
  const placed = items.filter((it) => rects.get(it.id));
  const rect = (id: string) => rects.get(id) as Rect;

  // The bottom layer, if it is a shape or a picture with everything else on top of it.
  let background: string | null = null;
  const bottom = placed[0];
  const bottomEl = bottom?.kind === "element" ? state.elements.find((e) => e.id === bottom.id) : undefined;
  if (bottomEl && placed.length > 1 && (bottomEl.type === "shape" || bottomEl.type === "image" || bottomEl.type === "raster") && placed.slice(1).every((it) => contains(rect(bottom.id), rect(it.id)))) {
    background = bottom.id;
  }
  const content = placed.filter((it) => it.id !== background);
  const boxes = content.map((it) => rect(it.id));

  let row = true;
  if (boxes.length > 1) {
    const across = clearPairs(boxes, true);
    const down = clearPairs(boxes, false);
    if (across !== down) row = across > down;
    else {
      const mid = (r: Rect, x: boolean) => (x ? r.x + r.width / 2 : r.y + r.height / 2);
      const spread = (x: boolean) => Math.max(...boxes.map((r) => mid(r, x))) - Math.min(...boxes.map((r) => mid(r, x)));
      row = spread(true) >= spread(false);
    }
  }
  const sorted = [...content].sort((a, b) => (row ? rect(a.id).x - rect(b.id).x : rect(a.id).y - rect(b.id).y));
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const before = rect(sorted[i - 1].id);
    const after = rect(sorted[i].id);
    gaps.push(row ? after.x - (before.x + before.width) : after.y - (before.y + before.height));
  }
  const gap = gaps.length ? Math.max(0, Math.round(median(gaps) * 100) / 100) : DEFAULT_LAYOUT.gap;

  // Which of start, middle and end the children agree on best, across the direction.
  const range = (values: number[]) => (values.length ? Math.max(...values) - Math.min(...values) : 0);
  const cross = {
    start: range(boxes.map((r) => (row ? r.y : r.x))),
    center: range(boxes.map((r) => (row ? r.y + r.height / 2 : r.x + r.width / 2))),
    end: range(boxes.map((r) => (row ? r.y + r.height : r.x + r.width))),
  };
  const align = (["start", "center", "end"] as LayoutAlign[]).reduce((best, a) => (cross[a] < cross[best] - 0.01 ? a : best), "start" as LayoutAlign);

  const union = unionRect(boxes);
  const padding = { top: 0, right: 0, bottom: 0, left: 0 };
  if (background && union) {
    const bg = rect(background);
    padding.left = Math.max(0, r3(union.x - bg.x));
    padding.top = Math.max(0, r3(union.y - bg.y));
    padding.right = Math.max(0, r3(bg.x + bg.width - (union.x + union.width)));
    padding.bottom = Math.max(0, r3(bg.y + bg.height - (union.y + union.height)));
  }
  return {
    layout: { ...DEFAULT_LAYOUT, direction: row ? "row" : "column", gap, align, padding },
    flow: sorted.map((it) => it.id),
    background,
  };
};

/* -------------------------------------------------------------------------
 * Frames
 * ---------------------------------------------------------------------- */

/** A group's children restacked: `order` bottom first. Children not named keep to the bottom, as they were. */
const restack = (state: LayerState, groupId: string, order: string[]): LayerState => {
  const items = childrenOf(state, groupId);
  const named = new Set(order);
  const sequence = [...items.filter((it) => !named.has(it.id)).map((it) => it.id), ...order];
  const members = new Set(membersOf(groupId, state));
  const first = state.elements.findIndex((e) => members.has(e.id));
  if (first === -1) return state;
  const blockOf = (id: string): LabelElement[] => {
    const el = state.elements.find((e) => e.id === id);
    if (el) return [el];
    const inside = new Set(membersOf(id, state));
    return state.elements.filter((e) => inside.has(e.id));
  };
  const block = sequence.flatMap(blockOf);
  return { ...state, elements: [...state.elements.slice(0, first), ...block, ...state.elements.slice(first + block.length)] };
};

const PIN_ALL: LayoutPin = { h: "both", v: "both", left: 0, right: 0, top: 0, bottom: 0 };

/** A group made a frame that keeps the arrangement its children have. */
export const frameFromGroup = (state: LayerState, groupId: string): LayerState => {
  const group = state.groups.find((g) => g.id === groupId);
  if (!group || group.layout) return state;
  const read = readArrangement(state, groupId);
  // First in the row is the top row of the Layers panel: last in the stack. A background stays at the bottom.
  const order = [...(read.background ? [read.background] : []), ...[...read.flow].reverse()];
  const stacked = restack(state, groupId, order);
  return {
    elements: stacked.elements.map((e) => (e.id === read.background ? ({ ...e, layoutItem: { pin: { ...PIN_ALL } } } as LabelElement) : e)),
    groups: stacked.groups.map((g) => (g.id === groupId ? { ...g, layout: read.layout } : g)),
  };
};

/**
 * Auto layout for a selection: a group that isn't a frame yet becomes one;
 * anything else is put in a new group (`group`: its id and name) that does.
 * Null when there is nothing to do — nothing selected, or a frame already.
 */
export const addAutoLayout = (state: LayerState, ids: string[], group: LayerGroup): { state: LayerState; frameId: string } | null => {
  const top = topLevelItems(ids, state);
  if (top.length === 0) return null;
  const only = top.length === 1 ? state.groups.find((g) => g.id === top[0]) : undefined;
  if (only) return only.layout ? null : { state: frameFromGroup(state, only.id), frameId: only.id };
  const grouped = groupItems(state, top, group);
  if (!grouped.groups.some((g) => g.id === group.id)) return null;
  return { state: frameFromGroup(grouped, group.id), frameId: group.id };
};

/** A frame made an ordinary group again: its children stay where the frame left them. */
export const removeAutoLayout = (state: LayerState, groupId: string): LayerState => ({
  ...state,
  groups: state.groups.map((g) => {
    if (g.id !== groupId || !g.layout) return g;
    const { layout: _layout, ...rest } = g;
    void _layout;
    return rest;
  }),
});

const setSettings = (state: LayerState, id: string, layoutItem: LayoutItem): LayerState => ({
  elements: state.elements.map((e) => (e.id === id ? ({ ...e, layoutItem } as LabelElement) : e)),
  groups: state.groups.map((g) => (g.id === id ? { ...g, layoutItem } : g)),
});

/** Change how a frame's child takes part: its sizes, or (with `pin: null`) back into the flow. */
export const patchItem = (state: LayerState, id: string, patch: { width?: "fill" | null; height?: "fill" | "hug" | null; pin?: null }): LayerState => {
  if (!frameOfItem(state, id)) return state;
  const next: LayoutItem = { ...(itemSettings(state, id) ?? {}) };
  if ("width" in patch) {
    if (patch.width) next.width = patch.width;
    else delete next.width;
  }
  if ("height" in patch) {
    if (patch.height) next.height = patch.height;
    else delete next.height;
  }
  if (patch.pin === null) delete next.pin;
  return setSettings(state, id, next);
};

/**
 * Pin a frame's child where it is: out of the flow, held to the edges named
 * (both: it stretches with the frame). The distances are the ones it has now.
 */
export const pinItem = (state: LayerState, id: string, h: LayoutPin["h"], v: LayoutPin["v"]): LayerState => {
  const frame = frameOfItem(state, id);
  const el = state.elements.find((e) => e.id === id);
  const box = itemRect(state, { kind: el ? "element" : "group", id });
  if (!frame || !box) return state;
  const current = itemSettings(state, id);
  // Already pinned: the edges change, the distances stay as they were set.
  const offsets = current?.pin ?? pinOffsets(box, frame.layout);
  return setSettings(state, id, { ...(current ?? {}), pin: { left: offsets.left, right: offsets.right, top: offsets.top, bottom: offsets.bottom, h, v } });
};

/** A layer put at the bottom of a frame, pinned to all four of its edges: the frame's background. */
export const addBackground = (state: LayerState, groupId: string, element: LabelElement): LayerState => {
  const frame = state.groups.find((g) => g.id === groupId);
  const members = new Set(membersOf(groupId, state));
  const first = state.elements.findIndex((e) => members.has(e.id));
  if (!frame?.layout) return state;
  const { x, y, width, height } = frame.layout;
  const layer = { ...element, groupId, x, y, width: Math.max(0.1, width), height: Math.max(0.1, height), layoutItem: { pin: { ...PIN_ALL } } } as LabelElement;
  const at = first === -1 ? state.elements.length : first;
  return canonicalize({ ...state, elements: [...state.elements.slice(0, at), layer, ...state.elements.slice(at)] });
};
