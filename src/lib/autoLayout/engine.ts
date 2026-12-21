/**
 * Auto layout: the frames of a design laid out, after an edit.
 *
 * `reflowFrames(prev, next)` is given the design as it was and as an edit
 * left it, and returns it with every frame's children where the frame puts
 * them. It runs after every edit (see lib/settle), so whatever changed a
 * child — typing, a resize, a script, a record of the data — its siblings
 * move to make room, and the frame grows or shrinks round them.
 *
 * What an edit did to a frame's children says what was meant:
 *
 *  - Every child moved (the frame was dragged, nudged, scaled as a group):
 *    the frame goes where they went.
 *  - One child was dragged: it changes place in the order — to before the
 *    siblings whose middles it has passed — and snaps into its new slot.
 *  - A stretched child was resized by hand: it keeps that size (it becomes
 *    fixed), as dragging a stretched layer does in Figma. Paragraph text
 *    made taller or shorter by hand stops following its text.
 *  - A pinned child was moved or resized: it is pinned where it now is.
 *
 * The layout itself is the flexbox one, in two passes per frame: widths
 * first (so paragraph text knows how wide it is), then heights. Nested
 * frames are sized inside out and placed outside in.
 *
 * Pure: text is measured through the `Measurer` it is handed.
 */
import type { AutoLayout, LabelDesign, LabelElement, LayerGroup, LayoutItem, LayoutPin, Typography } from "../../types";
import { isPathText, isPointText } from "../textLayout";
import type { Rect } from "./model";
import { MIN_SIZE, canHug, canStretch, defaultItem, fraction, isFrame, isTransformed, r3, seenBox, unionRect } from "./model";

/** How text is measured. Null where it can't be (no browser layout): the layer keeps the size it has. */
export interface Measurer {
  /** Point text: the size of what it says, mm. */
  point: (text: string, typography: Typography) => { width: number; height: number } | null;
  /** Paragraph text: its height, mm, wrapped at `width` mm. */
  height: (text: string, typography: Typography, width: number) => number | null;
}

export const NO_MEASURE: Measurer = { point: () => null, height: () => null };

export type Item = { kind: "element"; id: string } | { kind: "group"; id: string };

const EPS = 1e-6;
const differs = (a: number, b: number) => Math.abs(a - b) > EPS;

/* -------------------------------------------------------------------------
 * A design being worked on
 * ---------------------------------------------------------------------- */

/** A design's layers and groups, looked up every way the layout needs, with changes written as copies. */
class Work {
  elements: LabelElement[];
  readonly groups: Map<string, LayerGroup>;
  private readonly groupOrder: string[];
  private index = new Map<string, number>();
  private chains = new Map<string, string[]>();
  private itemCache = new Map<string, Item[]>();
  /** The layer array is the design's own until the first write. */
  private copied = false;
  touched = false;

  constructor(design: Pick<LabelDesign, "elements" | "groups">) {
    this.elements = design.elements;
    this.groups = new Map((design.groups ?? []).map((g) => [g.id, g]));
    this.groupOrder = (design.groups ?? []).map((g) => g.id);
    this.reindex();
  }

  private reindex() {
    this.index.clear();
    this.elements.forEach((e, i) => this.index.set(e.id, i));
    this.itemCache.clear();
  }

  /** The groups a layer in `groupId` is inside, innermost first. */
  chain(groupId: string | undefined): string[] {
    if (!groupId) return [];
    let chain = this.chains.get(groupId);
    if (!chain) {
      chain = [];
      let id: string | undefined = groupId;
      while (id && this.groups.has(id) && !chain.includes(id)) {
        chain.push(id);
        id = this.groups.get(id)?.parentId;
      }
      this.chains.set(groupId, chain);
    }
    return chain;
  }

  el(id: string): LabelElement | undefined {
    const i = this.index.get(id);
    return i === undefined ? undefined : this.elements[i];
  }

  setEl(id: string, patch: Partial<LabelElement>) {
    const i = this.index.get(id);
    if (i === undefined) return;
    if (!this.copied) {
      this.elements = [...this.elements];
      this.copied = true;
    }
    const copy = { ...this.elements[i], ...patch } as LabelElement;
    // Settings taken away leave nothing behind, not an empty key.
    if ("layoutItem" in patch && patch.layoutItem === undefined) delete copy.layoutItem;
    this.elements[i] = copy;
    this.touched = true;
  }

  setGroup(id: string, patch: Partial<LayerGroup>) {
    const g = this.groups.get(id);
    if (!g) return;
    const copy = { ...g, ...patch };
    if ("layoutItem" in patch && patch.layoutItem === undefined) delete copy.layoutItem;
    this.groups.set(id, copy);
    this.touched = true;
  }

  setLayout(id: string, patch: Partial<AutoLayout>) {
    const g = this.groups.get(id);
    if (!g?.layout) return;
    const keys = Object.keys(patch) as (keyof AutoLayout)[];
    if (keys.every((k) => g.layout?.[k] === patch[k])) return;
    this.setGroup(id, { layout: { ...g.layout, ...patch } });
  }

  groupList(): LayerGroup[] {
    return this.groupOrder.map((id) => this.groups.get(id) as LayerGroup);
  }

  /** A group's direct children — layers and groups — bottom of the stack first. */
  items(groupId: string): Item[] {
    let items = this.itemCache.get(groupId);
    if (!items) {
      items = [];
      const seen = new Set<string>();
      for (const e of this.elements) {
        const chain = this.chain(e.groupId);
        const at = chain.indexOf(groupId);
        if (at === -1) continue;
        const item: Item = at === 0 ? { kind: "element", id: e.id } : { kind: "group", id: chain[at - 1] };
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      this.itemCache.set(groupId, items);
    }
    return items;
  }

  /** Every layer inside a group, at any depth, in stacking order. */
  members(groupId: string): LabelElement[] {
    return this.elements.filter((e) => this.chain(e.groupId).includes(groupId));
  }

  /** Every group inside a group, at any depth. */
  groupsInside(groupId: string): string[] {
    return [...this.groups.values()].filter((g) => g.id !== groupId && this.chain(g.id).includes(groupId)).map((g) => g.id);
  }

  settings(item: Item): LayoutItem | undefined {
    return item.kind === "element" ? this.el(item.id)?.layoutItem : this.groups.get(item.id)?.layoutItem;
  }

  setSettings(item: Item, layoutItem: LayoutItem | undefined) {
    if (item.kind === "element") this.setEl(item.id, { layoutItem });
    else this.setGroup(item.id, { layoutItem });
  }

  shown(item: Item): boolean {
    return item.kind === "element" ? this.el(item.id)?.visible !== false : this.groups.get(item.id)?.visible !== false;
  }

  /** The box an item is seen in: a layer's, or the one round everything visible in a group. Null for nothing. */
  box(item: Item): Rect | null {
    if (item.kind === "element") {
      const el = this.el(item.id);
      return el ? seenBox(el) : null;
    }
    return unionRect(
      this.members(item.id)
        .filter((e) => e.visible)
        .map(seenBox)
    );
  }

  isFrameItem(item: Item): boolean {
    return item.kind === "group" && isFrame(this.groups.get(item.id));
  }

  stretchable(item: Item): boolean {
    if (item.kind === "group") return this.isFrameItem(item);
    const el = this.el(item.id);
    return !!el && canStretch(el);
  }

  /** The children a frame lays out, first in the row or column first: shown, and not pinned. */
  flow(groupId: string): Item[] {
    return [...this.items(groupId)].reverse().filter((it) => this.shown(it) && !this.settings(it)?.pin);
  }

  pinned(groupId: string): Item[] {
    return this.items(groupId).filter((it) => this.shown(it) && !!this.settings(it)?.pin);
  }

  /** Move an item — a layer, or a group with everything in it — by (dx, dy). Frames inside go with it. */
  translate(item: Item, dx: number, dy: number) {
    if (!differs(dx, 0) && !differs(dy, 0)) return;
    if (item.kind === "element") {
      const el = this.el(item.id);
      if (el) this.setEl(item.id, { x: r3(el.x + dx), y: r3(el.y + dy) });
      return;
    }
    for (const e of this.members(item.id)) this.setEl(e.id, { x: r3(e.x + dx), y: r3(e.y + dy) });
    for (const id of [item.id, ...this.groupsInside(item.id)]) {
      const layout = this.groups.get(id)?.layout;
      if (layout) this.setLayout(id, { x: r3(layout.x + dx), y: r3(layout.y + dy) });
    }
  }

  /**
   * Put a frame's flow children in a new order (first in the row first).
   * Pinned and hidden children keep their places in the stack.
   */
  reorder(groupId: string, flow: Item[]) {
    const items = this.items(groupId);
    const inFlow = new Set(flow.map((it) => it.id));
    const queue = [...flow].reverse();
    const next = items.map((it) => (inFlow.has(it.id) ? (queue.shift() as Item) : it));
    if (next.every((it, i) => it.id === items[i].id)) return;
    const blockOf = (it: Item): LabelElement[] => (it.kind === "element" ? [this.el(it.id) as LabelElement] : this.members(it.id));
    const members = new Set(this.members(groupId).map((e) => e.id));
    const first = this.elements.findIndex((e) => members.has(e.id));
    const block = next.flatMap(blockOf);
    this.elements = [...this.elements.slice(0, first), ...block, ...this.elements.slice(first + block.length)];
    this.copied = true;
    this.touched = true;
    this.reindex();
  }
}

/* -------------------------------------------------------------------------
 * Sizing a frame
 * ---------------------------------------------------------------------- */

interface Placed {
  item: Item;
  /** Where its box goes, from the frame's corner. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** A nested frame's own layout, at the size it was given. */
  inner?: Laid;
}

interface Laid {
  id: string;
  width: number;
  height: number;
  placed: Placed[];
}

/** Sizes handed down by whatever holds the frame (it stretches there, or is pinned to both edges). */
interface Given {
  width?: number;
  height?: number;
}

const sum = (list: number[]) => list.reduce((s, v) => s + v, 0);

/**
 * The sizes children take on one axis, and how much room the frame has
 * there. Along the direction (`main`), stretched children share what the
 * fixed ones leave of a set size — in a frame that hugs there is nothing to
 * share, and they keep the size they have. Across it, a stretched child is
 * as large as the frame: the set size, or the largest child's.
 */
const resolve = (main: boolean, inner: number | undefined, natural: number[], fill: boolean[], gap: number): { sizes: number[]; extent: number } => {
  const n = natural.length;
  if (main) {
    const gaps = gap * Math.max(0, n - 1);
    if (inner === undefined) return { sizes: natural, extent: sum(natural) + gaps };
    const stretchy = fill.filter(Boolean).length;
    if (!stretchy) return { sizes: natural, extent: inner };
    const each = Math.max(MIN_SIZE, (inner - sum(natural.filter((_, i) => !fill[i])) - gaps) / stretchy);
    return { sizes: natural.map((v, i) => (fill[i] ? each : v)), extent: inner };
  }
  const own = natural.filter((_, i) => !fill[i]);
  const extent = inner ?? (own.length ? Math.max(...own) : n ? Math.max(...natural) : 0);
  return { sizes: natural.map((v, i) => (fill[i] ? Math.max(MIN_SIZE, extent) : v)), extent };
};

const sizeFrame = (w: Work, m: Measurer, groupId: string, given: Given): Laid => {
  const L = (w.groups.get(groupId) as LayerGroup).layout as AutoLayout;
  const row = L.direction === "row";
  const flow = w.flow(groupId).filter((it) => w.box(it) !== null || w.isFrameItem(it));
  const padX = L.padding.left + L.padding.right;
  const padY = L.padding.top + L.padding.bottom;
  const setW = given.width ?? (L.widthMode === "fixed" ? L.width : undefined);
  const setH = given.height ?? (L.heightMode === "fixed" ? L.height : undefined);
  const innerW = setW === undefined ? undefined : Math.max(0, setW - padX);
  const innerH = setH === undefined ? undefined : Math.max(0, setH - padY);

  const fillW = flow.map((it) => w.settings(it)?.width === "fill" && w.stretchable(it));
  const fillH = flow.map((it) => w.settings(it)?.height === "fill" && w.stretchable(it));

  // Widths first: paragraph text is as tall as its width makes it.
  const naturalW = flow.map((it) => {
    if (w.isFrameItem(it)) return sizeFrame(w, m, it.id, {}).width;
    const el = it.kind === "element" ? w.el(it.id) : undefined;
    if (el && el.type === "text" && isPointText(el) && !isTransformed(el)) return m.point(el.text, el.typography)?.width ?? el.width;
    return (w.box(it) as Rect).width;
  });
  const widths = resolve(row, innerW, naturalW, fillW, L.gap);

  const naturalH = flow.map((it, i) => {
    if (w.isFrameItem(it)) return sizeFrame(w, m, it.id, fillW[i] ? { width: widths.sizes[i] } : {}).height;
    const el = it.kind === "element" ? w.el(it.id) : undefined;
    if (el && el.type === "text" && !isTransformed(el)) {
      if (isPointText(el)) return m.point(el.text, el.typography)?.height ?? el.height;
      if (el.layoutItem?.height === "hug" && canHug(el)) return m.height(el.text, el.typography, widths.sizes[i]) ?? el.height;
    }
    return (w.box(it) as Rect).height;
  });
  const heights = resolve(!row, innerH, naturalH, fillH, L.gap);

  // Along the direction: packed to one end or the middle of the room there is, or spread over it.
  const mainSizes = row ? widths.sizes : heights.sizes;
  const mainExtent = row ? widths.extent : heights.extent;
  const crossSizes = row ? heights.sizes : widths.sizes;
  const crossExtent = row ? heights.extent : widths.extent;
  const n = flow.length;
  const spare = mainExtent - sum(mainSizes) - L.gap * Math.max(0, n - 1);
  let step = L.gap;
  let cursor = 0;
  if (L.justify === "center") cursor = spare / 2;
  else if (L.justify === "end") cursor = spare;
  else if (L.justify === "between" && n > 1 && spare > 0) step += spare / (n - 1);

  const placed: Placed[] = flow.map((it, i) => {
    const across = (crossExtent - crossSizes[i]) * fraction(L.align);
    const x = L.padding.left + (row ? cursor : across);
    const y = L.padding.top + (row ? across : cursor);
    cursor += mainSizes[i] + step;
    const p: Placed = { item: it, x, y, width: widths.sizes[i], height: heights.sizes[i] };
    if (w.isFrameItem(it)) {
      p.inner = sizeFrame(w, m, it.id, { ...(fillW[i] ? { width: p.width } : {}), ...(fillH[i] ? { height: p.height } : {}) });
      p.width = p.inner.width;
      p.height = p.inner.height;
    }
    return p;
  });

  return {
    id: groupId,
    width: Math.max(MIN_SIZE, setW ?? widths.extent + padX),
    height: Math.max(MIN_SIZE, setH ?? heights.extent + padY),
    placed,
  };
};

/* -------------------------------------------------------------------------
 * Putting things where the frame says
 * ---------------------------------------------------------------------- */

/** Give a layer the box it was laid out with. One that is turned or follows a path is only moved. */
const placeElement = (w: Work, id: string, target: Rect) => {
  const el = w.el(id);
  if (!el) return;
  if (isTransformed(el) || isPathText(el)) {
    const box = seenBox(el);
    w.translate({ kind: "element", id }, target.x - box.x, target.y - box.y);
    return;
  }
  const next = { x: r3(target.x), y: r3(target.y), width: r3(Math.max(MIN_SIZE, target.width)), height: r3(Math.max(MIN_SIZE, target.height)) };
  if (differs(el.x, next.x) || differs(el.y, next.y) || differs(el.width, next.width) || differs(el.height, next.height)) w.setEl(id, next);
};

/** Where a pinned child's box goes along one axis of the frame. */
const pinnedSpan = (mode: "start" | "end" | "both" | "center", near: number, far: number, size: number, frame: number, stretch: boolean): { at: number; size: number } => {
  if (mode === "both" && stretch) return { at: near, size: Math.max(MIN_SIZE, frame - near - far) };
  if (mode === "end") return { at: frame - far - size, size };
  // Held by its middle: as far from the frame's middle as it was.
  if (mode === "center") return { at: (frame - size) / 2 + (near - far) / 2, size };
  return { at: near, size };
};

const commit = (w: Work, m: Measurer, laid: Laid, ox: number, oy: number) => {
  w.setLayout(laid.id, { x: r3(ox), y: r3(oy), width: r3(laid.width), height: r3(laid.height) });
  for (const p of laid.placed) {
    const target = { x: ox + p.x, y: oy + p.y, width: p.width, height: p.height };
    if (p.inner) commit(w, m, p.inner, target.x, target.y);
    else if (p.item.kind === "element") placeElement(w, p.item.id, target);
    else {
      const box = w.box(p.item);
      if (box) w.translate(p.item, target.x - box.x, target.y - box.y);
    }
  }
  for (const it of w.pinned(laid.id)) {
    const pin = w.settings(it)?.pin as LayoutPin;
    const frameItem = w.isFrameItem(it);
    const stretch = w.stretchable(it);
    const own = frameItem ? sizeFrame(w, m, it.id, {}) : w.box(it);
    if (!own) continue;
    const h = pinnedSpan(pin.h === "left" ? "start" : pin.h === "right" ? "end" : pin.h, pin.left, pin.right, own.width, laid.width, stretch);
    const v = pinnedSpan(pin.v === "top" ? "start" : pin.v === "bottom" ? "end" : pin.v, pin.top, pin.bottom, own.height, laid.height, stretch);
    if (frameItem) {
      const inner = sizeFrame(w, m, it.id, { ...(pin.h === "both" ? { width: h.size } : {}), ...(pin.v === "both" ? { height: v.size } : {}) });
      commit(w, m, inner, ox + h.at, oy + v.at);
    } else if (it.kind === "element") placeElement(w, it.id, { x: ox + h.at, y: oy + v.at, width: h.size, height: v.size });
    else w.translate(it, ox + h.at - (own as Rect).x, oy + v.at - (own as Rect).y);
  }
};

/** A box's distances from the edges of a frame's box: what a pin holds. */
export const pinOffsets = (box: Rect, frame: Rect): Pick<LayoutPin, "left" | "right" | "top" | "bottom"> => ({
  left: r3(box.x - frame.x),
  right: r3(frame.x + frame.width - (box.x + box.width)),
  top: r3(box.y - frame.y),
  bottom: r3(frame.y + frame.height - (box.y + box.height)),
});

/* -------------------------------------------------------------------------
 * What an edit meant
 * ---------------------------------------------------------------------- */

/** Whether `item` was a direct child of `groupId` before the edit. */
const wasChild = (p: Work, item: Item, groupId: string): boolean =>
  item.kind === "element" ? p.el(item.id)?.groupId === groupId : p.groups.get(item.id)?.parentId === groupId;

const middle = (box: Rect, row: boolean) => (row ? box.x + box.width / 2 : box.y + box.height / 2);

/**
 * Read what an edit did to a frame's children (see the top of the file) and
 * make it so: the frame moved, a child reordered, a size kept, a pin
 * re-measured. New children get their starting settings.
 */
const adopt = (w: Work, p: Work | null, groupId: string, root: boolean) => {
  for (const it of w.items(groupId)) {
    if (w.settings(it) !== undefined) continue;
    const el = it.kind === "element" ? w.el(it.id) : undefined;
    w.setSettings(it, el ? defaultItem(el) : {});
  }
  const L = w.groups.get(groupId)?.layout as AutoLayout;
  if (p && isFrame(p.groups.get(groupId))) {
    const known = w.items(groupId).filter((it) => w.shown(it) && p.shown(it) && wasChild(p, it, groupId));
    const inFlow = known.filter((it) => !w.settings(it)?.pin && !p.settings(it)?.pin);
    const boxes = new Map(inFlow.map((it) => [it.id, { was: p.box(it), now: w.box(it) }]));
    const shifted = inFlow.filter((it) => {
      const b = boxes.get(it.id);
      return !!b?.was && !!b.now && (differs(b.was.x, b.now.x) || differs(b.was.y, b.now.y));
    });
    if (inFlow.length > 0 && shifted.length === inFlow.length) {
      // The frame itself was moved (or scaled, as a group): it goes where its children went.
      if (root) {
        const was = unionRect(inFlow.map((it) => boxes.get(it.id)?.was as Rect));
        const now = unionRect(inFlow.map((it) => boxes.get(it.id)?.now as Rect));
        if (was && now) w.setLayout(groupId, { x: r3(L.x + now.x - was.x), y: r3(L.y + now.y - was.y) });
      }
    } else {
      for (const it of known) {
        if (it.kind !== "element") continue;
        const was = p.el(it.id);
        const now = w.el(it.id);
        const item = now?.layoutItem;
        if (!was || !now || !item) continue;
        const wide = differs(was.width, now.width);
        const tall = differs(was.height, now.height);
        if (item.pin) {
          // Moved or resized where it is pinned: pinned where it is now.
          if (p.settings(it)?.pin && (wide || tall || differs(was.x, now.x) || differs(was.y, now.y))) {
            w.setEl(it.id, { layoutItem: { ...item, pin: { ...item.pin, ...pinOffsets(seenBox(now), L) } } });
          }
          continue;
        }
        // Resized by hand: a stretched layer keeps the size it was given; text made taller stops following its words.
        const sameText = was.type === "text" && now.type === "text" && was.text === now.text && was.typography === now.typography;
        const keepW = item.width === "fill" && wide;
        const keepH = (item.height === "fill" && tall) || (item.height === "hug" && tall && !wide && sameText);
        if (keepW || keepH) {
          const { width: _w, height: _h, ...rest } = item;
          w.setEl(it.id, { layoutItem: { ...rest, ...(keepW ? {} : _w ? { width: _w } : {}), ...(keepH ? {} : _h ? { height: _h } : {}) } });
        }
      }
      // Dragged within the frame: a child goes before the siblings whose middles it has passed.
      const dragged = shifted.filter((it) => {
        const b = boxes.get(it.id);
        return !!b?.was && !!b.now && !differs(b.was.width, b.now.width) && !differs(b.was.height, b.now.height);
      });
      if (dragged.length) {
        const row = L.direction === "row";
        const isDragged = new Set(dragged.map((it) => it.id));
        const at = (it: Item): number => {
          const b = boxes.get(it.id);
          const box = isDragged.has(it.id) ? b?.now : (b?.was ?? w.box(it));
          return box ? middle(box, row) : 0;
        };
        const order = w.flow(groupId).filter((it) => !isDragged.has(it.id));
        for (const it of [...dragged].sort((a, b) => at(a) - at(b))) {
          const before = order.filter((o) => at(o) < at(it)).length;
          order.splice(before, 0, it);
        }
        w.reorder(groupId, order);
      }
    }
  }
  for (const it of w.items(groupId)) if (w.isFrameItem(it)) adopt(w, p, it.id, false);
};

/* -------------------------------------------------------------------------
 * The whole design
 * ---------------------------------------------------------------------- */

/** Whether nothing in or about a frame changed with the edit: the same layers, in the same order, the same groups. */
const untouched = (w: Work, p: Work, groupId: string): boolean => {
  const now = w.members(groupId);
  const was = p.members(groupId);
  if (now.length !== was.length || now.some((e, i) => e !== was[i])) return false;
  return [groupId, ...w.groupsInside(groupId)].every((id) => w.groups.get(id) === p.groups.get(id)) && w.groupsInside(groupId).length === p.groupsInside(groupId).length;
};

/**
 * The design with its frames laid out. `prev` is the design before the
 * edit (null: there was none — everything is laid out where it stands).
 * The same design back when no frame had anything to do.
 */
export const reflowFrames = (prev: LabelDesign | null, next: LabelDesign, measure: Measurer = NO_MEASURE): LabelDesign => {
  const groups = next.groups ?? [];
  const frames = groups.filter(isFrame);
  const strays = next.elements.some((e) => e.layoutItem !== undefined) || groups.some((g) => g.layoutItem !== undefined);
  if (!frames.length && !strays) return next;
  if (prev && prev.elements === next.elements && prev.groups === next.groups) return next;

  const w = new Work(next);
  const p = prev ? new Work(prev) : null;
  const inFrame = (groupId: string | undefined) => isFrame(groupId ? w.groups.get(groupId) : undefined);

  // Settings a layer carried out of its frame mean nothing where it is now.
  for (const e of next.elements) if (e.layoutItem !== undefined && !inFrame(e.groupId)) w.setEl(e.id, { layoutItem: undefined });
  for (const g of groups) if (g.layoutItem !== undefined && !inFrame(g.parentId)) w.setGroup(g.id, { layoutItem: undefined });

  // Frames that nothing else places, innermost first: one inside an ordinary group is laid out before the group is measured.
  const roots = frames.filter((g) => !inFrame(g.parentId)).sort((a, b) => w.chain(b.id).length - w.chain(a.id).length);
  for (const { id } of roots) {
    if (p && isFrame(p.groups.get(id)) && untouched(w, p, id)) continue;
    const fresh = !p || !isFrame(p.groups.get(id));
    adopt(w, p, id, true);
    const before = w.groups.get(id)?.layout as AutoLayout;
    const laid = sizeFrame(w, measure, id, {});
    let x = before.x;
    let y = before.y;
    if (fresh) {
      // A new frame (just made, duplicated, pasted): it forms round its content where that stands.
      const content = unionRect(w.flow(id).flatMap((it) => w.box(it) ?? []));
      if (content && laid.placed.length) {
        x = content.x - Math.min(...laid.placed.map((q) => q.x));
        y = content.y - Math.min(...laid.placed.map((q) => q.y));
      }
    } else {
      // Grown or shrunk: the side it is anchored by stays where it is.
      x -= (laid.width - before.width) * fraction(before.anchorX);
      y -= (laid.height - before.height) * fraction(before.anchorY);
    }
    commit(w, measure, laid, x, y);
  }

  if (!w.touched) return next;
  const out = w.groupList();
  return { ...next, elements: w.elements, ...(out.length ? { groups: out } : {}) };
};

/** A frame's box on the label. */
export const frameRect = (group: LayerGroup): Rect | null => (group.layout ? { x: group.layout.x, y: group.layout.y, width: group.layout.width, height: group.layout.height } : null);
