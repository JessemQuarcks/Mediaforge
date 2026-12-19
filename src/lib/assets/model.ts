/**
 * The asset library: pictures, logos, shapes, colour swatches and groups of
 * layers kept in named collections, outside any project, to be used in all
 * of them.
 *
 * Everything but a swatch is *content*: layers on their own small canvas,
 * with whatever they need to draw (the contents of smart objects inside
 * them, uploaded fonts) — exactly what a smart object holds. So an asset is
 * placed as a smart object whose contents are a copy of it, carrying a link
 * (`SmartObjectSource.asset`) that says which asset and which revision. When
 * the asset changes in the library, every design is brought up to it
 * (`syncDesign`); contents edited in a design stop following until they are
 * pushed back to the library or reverted.
 *
 * A design always holds its own copy, so it opens the same in a browser
 * that has never seen the library, in a shared project, and in an export.
 *
 * Pure data in, data out; no React, no storage (see `library.ts`).
 */
import type { AssetLink, CustomFont, LabelDesign, LabelElement, LayerGroup, SmartObjectElement, SmartObjectSource } from "../../types";
import { NO_BORDER } from "../defaults";
import type { LayerState } from "../layers";
import { ancestorChain, canonicalize, expandSelection, topLevelItems } from "../layers";
import { MAX_ELEMENTS, MAX_FONTS, MAX_GROUPS, MAX_SIZE_MM, MAX_SMART_OBJECTS, normalizeFont, normalizeSource } from "../storage";
import { asString, isRecord } from "../sanitize";
import { findSource, isSmartObject, pruneSources, visualBounds } from "../smartObjects";
import { hasDistort, hasWarp } from "../transform";
import { transformLayers } from "../vector/importSvg";
import { tr } from "../../i18n";

/* -------------------------------------------------------------------------
 * What the library holds
 * ---------------------------------------------------------------------- */

export type AssetKind = "image" | "logo" | "shape" | "swatch" | "group";

export const ASSET_KINDS: { kind: AssetKind; label: string; plural: string }[] = [
  { kind: "image", get label() { return tr("common.image"); }, get plural() { return tr("assets.model.images"); } },
  { kind: "logo", get label() { return tr("assets.model.logo"); }, get plural() { return tr("assets.model.logos"); } },
  { kind: "shape", get label() { return tr("common.shape"); }, get plural() { return tr("assets.model.shapes"); } },
  { kind: "swatch", get label() { return tr("assets.model.swatch"); }, get plural() { return tr("assets.model.swatches"); } },
  { kind: "group", get label() { return tr("assets.model.layerGroup"); }, get plural() { return tr("assets.model.layerGroups"); } },
];

export const kindLabel = (kind: AssetKind) => ASSET_KINDS.find((k) => k.kind === kind)?.label ?? kind;

/** Layers on a canvas of their own, with what they need to draw. */
export interface AssetContent {
  /** mm */
  width: number;
  /** mm */
  height: number;
  elements: LabelElement[];
  groups?: LayerGroup[];
  /** The contents of the smart objects among the layers (and of those inside them). */
  sources?: SmartObjectSource[];
  /** The uploaded fonts the type among the layers is set in. */
  fonts?: CustomFont[];
}

export interface Asset {
  id: string;
  collectionId: string;
  kind: AssetKind;
  name: string;
  /** When it was added (ms since 1970). */
  createdAt: number;
  /**
   * When what it holds last changed (ms since 1970): what a design's link is
   * compared with. Renaming or moving an asset leaves it alone.
   */
  revision: number;
  /** Every kind but a swatch. */
  content?: AssetContent;
  /** A swatch: "#rrggbb". */
  color?: string;
  /** A small picture of the content (a PNG data URL), for the panel. Optional: unset, the panel draws the content itself. */
  thumb?: string;
}

export interface AssetCollection {
  id: string;
  name: string;
  createdAt: number;
}

export interface AssetLibrary {
  collections: AssetCollection[];
  assets: Asset[];
}

/** What an asset dragged out of the panel travels as: its id. */
export const ASSET_DRAG_TYPE = "application/x-label-asset";

export const EMPTY_LIBRARY: AssetLibrary = { collections: [], assets: [] };

export const MAX_COLLECTIONS = 100;
export const MAX_ASSETS = 2000;
export const NAME_MAX = 80;

// Control characters (a stray newline from a damaged file) never belong in a name.
// eslint-disable-next-line no-control-regex
export const cleanName = (value: unknown, max = NAME_MAX): string => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim() : "");

/** `base`, or "base 2", "base 3"… — the first no other of `taken` has (compared without case). */
export const freeName = (base: string, taken: readonly string[]): string => {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()));
  const start = cleanName(base) || tr("assets.model.asset");
  if (!used.has(start.toLowerCase())) return start;
  for (let n = 2; ; n += 1) {
    const candidate = `${start.slice(0, NAME_MAX - 5)} ${n}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
};

const HEX6 = /^#[0-9a-f]{6}$/i;
export const isSwatchColor = (value: unknown): value is string => typeof value === "string" && HEX6.test(value);

/** The library's order: oldest first, the same however it was read (ties by id). */
export const inOrder = <T extends { id: string; createdAt: number }>(items: readonly T[]): T[] => [...items].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** A revision later than `previous`: now, or a millisecond on if the clock hasn't moved. */
export const nextRevision = (previous = 0, now = Date.now()): number => Math.max(Math.round(now), previous + 1);

/* -------------------------------------------------------------------------
 * Layers → content
 * ---------------------------------------------------------------------- */

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** What ties a layer to the design it is in, and means nothing outside it. */
const loose = (el: LabelElement): LabelElement => {
  // Spot inks are the design's own (a layer keeps the colours it showed); linked layers are a design-to-design tie.
  const { spots: _spots, linkId: _link, ...rest } = el;
  void _spots;
  void _link;
  return rest as LabelElement;
};

/** The sources these layers show, and the sources inside those, each once. */
const sourcesUsed = (elements: LabelElement[], all: SmartObjectSource[] | undefined): SmartObjectSource[] => {
  const out = new Map<string, SmartObjectSource>();
  const walk = (els: LabelElement[]) => {
    for (const e of els) {
      if (!isSmartObject(e) || out.has(e.sourceId)) continue;
      const src = findSource(all, e.sourceId);
      if (!src) continue;
      out.set(src.id, { ...src, elements: src.elements.map(loose) });
      walk(src.elements);
    }
  };
  walk(elements);
  return [...out.values()];
};

const families = (stack: string) => stack.split(",").map((f) => f.trim().replace(/^["']|["']$/g, "").toLowerCase());

/** The design's uploaded fonts that type among these layers (at any depth) asks for. */
const fontsUsed = (elements: LabelElement[], sources: SmartObjectSource[], fonts: CustomFont[] | undefined): CustomFont[] => {
  if (!fonts?.length) return [];
  const wanted = new Set<string>();
  for (const e of [...elements, ...sources.flatMap((s) => s.elements)]) if (e.type === "text" || e.type === "number") for (const f of families(e.typography.fontFamily)) wanted.add(f);
  return fonts.filter((f) => wanted.has(f.family.trim().toLowerCase()));
};

const packed = (width: number, height: number, elements: LabelElement[], groups: LayerGroup[], design: Pick<LabelDesign, "smartObjects" | "fonts">): AssetContent => {
  const sources = sourcesUsed(elements, design.smartObjects);
  const fonts = fontsUsed(elements, sources, design.fonts);
  return {
    width: r4(width),
    height: r4(height),
    elements,
    ...(groups.length ? { groups } : {}),
    ...(sources.length ? { sources } : {}),
    ...(fonts.length ? { fonts } : {}),
  };
};

/** A smart object that is nothing but its contents: no filters, styles, mask or bending of its own. */
export const isPlainInstance = (el: LabelElement | null | undefined): el is SmartObjectElement =>
  isSmartObject(el) && !el.filters?.length && !el.graph && !el.layerStyle && !el.mask && !el.vectorMask && !hasWarp(el) && !hasDistort(el);

/** One source of a design as content: what a placed asset holds now, to push back to the library. */
export const contentOfSource = (design: Pick<LabelDesign, "smartObjects" | "fonts">, sourceId: string): AssetContent | null => {
  const source = findSource(design.smartObjects, sourceId);
  return source ? packed(source.width, source.height, source.elements.map(loose), source.groups ?? [], design) : null;
};

/**
 * The selected layers and groups as content: as they are, on a canvas cut
 * to what they draw, in their groups. A single plain smart object gives its
 * own contents (at their own size) rather than a smart object inside one.
 * Null when nothing is selected.
 */
export const contentFromLayers = (design: LabelDesign, ids: readonly string[]): AssetContent | null => {
  const state: LayerState = { elements: design.elements, groups: design.groups ?? [] };
  const top = topLevelItems([...ids], state);
  const memberIds = new Set(expandSelection(top, state));
  const members = state.elements.filter((e) => memberIds.has(e.id));
  if (members.length === 0) return null;
  if (members.length === 1 && isPlainInstance(members[0])) return contentOfSource(design, members[0].sourceId);
  const box = visualBounds(members);
  if (!box) return null;
  const topSet = new Set(top);
  const inner = new Set(state.groups.filter((g) => [g.id, ...ancestorChain(g.parentId, state.groups)].some((id) => topSet.has(id))).map((g) => g.id));
  const groups = state.groups
    .filter((g) => inner.has(g.id))
    .map((g) => {
      const { parentId, ...rest } = g;
      return parentId && inner.has(parentId) ? { ...rest, parentId } : rest;
    });
  const elements = members.map((e) => {
    const groupId = ancestorChain(e.groupId, state.groups).find((id) => inner.has(id));
    const { groupId: _old, ...rest } = loose(e);
    void _old;
    return { ...rest, ...(groupId ? { groupId } : {}), x: r4(e.x - box.x), y: r4(e.y - box.y) } as LabelElement;
  });
  return packed(box.width, box.height, elements, groups, design);
};

/** A picture as content: one image layer filling a canvas of its size. */
export const contentFromImage = (src: string, name: string, widthMm: number, heightMm: number, id: string): AssetContent => {
  const width = Math.min(Math.max(r4(widthMm), 0.1), MAX_SIZE_MM);
  const height = Math.min(Math.max(r4(heightMm), 0.1), MAX_SIZE_MM);
  return { width, height, elements: [{ id, type: "image", name, x: 0, y: 0, width, height, rotation: 0, visible: true, src, fit: "fill" }] };
};

/** What to file content under until told otherwise: a lone picture, a lone shape, or a group of layers. */
export const kindOfContent = (content: AssetContent): AssetKind => {
  if (content.elements.length !== 1) return "group";
  const only = content.elements[0];
  return only.type === "image" || only.type === "raster" ? "image" : only.type === "shape" ? "shape" : "group";
};

/** The name content goes by when none is given: its group's, or its topmost layer's. */
export const nameOfContent = (content: AssetContent): string => {
  const top = content.elements[content.elements.length - 1];
  const group = top?.groupId ? ancestorChain(top.groupId, content.groups ?? []).pop() : undefined;
  return (group && content.groups?.find((g) => g.id === group)?.name) || top?.name || tr("assets.model.asset");
};

/** A layer's main colour as a swatch, where it has one plain colour. */
export const colorOfLayer = (el: LabelElement | null | undefined): string | null => {
  const c = !el ? null : el.type === "shape" ? (el.fill !== "none" ? el.fill : el.border.color) : el.type === "text" || el.type === "number" ? el.typography.color : el.type === "adjustment" && el.adjustment.kind === "solidColor" ? el.adjustment.color : null;
  return isSwatchColor(c) ? c.toLowerCase() : null;
};

/** The layer in a swatch's colour, or the layer itself when it has no colour to set (a picture). */
export const withColor = (el: LabelElement, color: string): LabelElement => {
  switch (el.type) {
    case "shape":
      // A shape with no fill is its outline.
      return el.fill === "none" ? { ...el, border: { ...el.border, color } } : { ...el, fill: color };
    case "text":
    case "number":
      return { ...el, typography: { ...el.typography, color } };
    case "adjustment":
      return el.adjustment.kind === "solidColor" ? { ...el, adjustment: { ...el.adjustment, color } } : el;
    default:
      return el;
  }
};

/* -------------------------------------------------------------------------
 * Content → a design
 * ---------------------------------------------------------------------- */

const contentDesigns = new WeakMap<AssetContent, LabelDesign>();

/** Content as a design of its own (transparent, borderless), to draw a thumbnail of. Cached by identity. */
export const contentAsDesign = (content: AssetContent, name = ""): LabelDesign => {
  let hit = contentDesigns.get(content);
  if (!hit) {
    hit = {
      id: "asset-content",
      name,
      width: content.width,
      height: content.height,
      unit: "mm",
      background: "transparent",
      border: { ...NO_BORDER },
      elements: content.elements,
      ...(content.groups?.length ? { groups: content.groups } : {}),
      ...(content.sources?.length ? { smartObjects: content.sources } : {}),
      fonts: content.fonts ?? [],
    };
    contentDesigns.set(content, hit);
  }
  return hit;
};

/**
 * Content ready to go into a design: its layers and groups under ids of
 * their own, and the sources inside it under new ids too (two placements
 * share nothing, and nothing collides with what the design has).
 */
const instantiate = (content: AssetContent, makeId: () => string) => {
  const sourceIds = new Map((content.sources ?? []).map((s) => [s.id, makeId()]));
  const fresh = (elements: LabelElement[], groups: LayerGroup[]) => {
    const groupIds = new Map(groups.map((g) => [g.id, makeId()]));
    return {
      elements: elements.map((e) => {
        const { groupId, ...rest } = e;
        const next = { ...rest, id: makeId(), ...(groupId && groupIds.has(groupId) ? { groupId: groupIds.get(groupId) as string } : {}) } as LabelElement;
        return isSmartObject(next) && sourceIds.has(next.sourceId) ? { ...next, sourceId: sourceIds.get(next.sourceId) as string } : next;
      }),
      groups: groups.map((g) => {
        const { parentId, ...rest } = g;
        return { ...rest, id: groupIds.get(g.id) as string, ...(parentId && groupIds.has(parentId) ? { parentId: groupIds.get(parentId) as string } : {}) };
      }),
    };
  };
  const top = fresh(content.elements, content.groups ?? []);
  const sources = (content.sources ?? []).map((s): SmartObjectSource => {
    const inner = fresh(s.elements, s.groups ?? []);
    const { groups: _old, ...rest } = s;
    void _old;
    return { ...rest, id: sourceIds.get(s.id) as string, elements: inner.elements, ...(inner.groups.length ? { groups: inner.groups } : {}) };
  });
  return { ...top, sources };
};

/** The design with fonts it doesn't have yet (by family, weight and style), as far as it has room. */
const withFonts = (design: LabelDesign, fonts: CustomFont[] | undefined): LabelDesign => {
  if (!fonts?.length) return design;
  const have = design.fonts ?? [];
  const key = (f: CustomFont) => `${f.family.trim().toLowerCase()}|${f.weight}|${f.style}`;
  const known = new Set(have.map(key));
  const added = fonts.filter((f) => !known.has(key(f))).slice(0, Math.max(0, MAX_FONTS - have.length));
  return added.length ? { ...design, fonts: [...have, ...added] } : design;
};

/* -------------------------------------------------------------------------
 * Placing
 * ---------------------------------------------------------------------- */

export interface Placement {
  design: LabelDesign;
  /** The layers added, to select. */
  ids: string[];
}

/** Whether an asset goes in as a linked smart object unless asked otherwise: everything but a lone shape, which is placed to be edited. */
export const placesLinked = (asset: Pick<Asset, "kind">): boolean => asset.kind !== "shape" && asset.kind !== "swatch";

/**
 * The design with an asset on it, at its own size (shrunk to fit a smaller
 * label), centred on `at` or on the label.
 *
 * - `linked`: one smart object layer whose contents are the asset's, linked
 *   to it — it follows the asset when the library changes.
 * - otherwise the asset's layers themselves, in a group when there are
 *   several: a copy to take apart, tied to nothing.
 *
 * Null when the asset has nothing to place (a swatch) or the design is full.
 */
export const placeAsset = (design: LabelDesign, asset: Asset, makeId: () => string, opts: { at?: { x: number; y: number }; linked?: boolean } = {}): Placement | null => {
  const content = asset.content;
  if (!content || content.elements.length === 0) return null;
  const linked = opts.linked ?? placesLinked(asset);
  const made = instantiate(content, makeId);
  if ((design.smartObjects?.length ?? 0) + made.sources.length + (linked ? 1 : 0) > MAX_SMART_OBJECTS) return null;
  const k = Math.min(1, design.width / content.width, design.height / content.height);
  const width = content.width * k;
  const height = content.height * k;
  const x = r4((opts.at?.x ?? design.width / 2) - width / 2);
  const y = r4((opts.at?.y ?? design.height / 2) - height / 2);
  const withSources = (d: LabelDesign, extra: SmartObjectSource[]): LabelDesign => (extra.length ? { ...d, smartObjects: [...(d.smartObjects ?? []), ...extra] } : d);

  if (linked) {
    if (design.elements.length + 1 > MAX_ELEMENTS) return null;
    const source: SmartObjectSource = {
      id: makeId(),
      name: asset.name,
      width: content.width,
      height: content.height,
      elements: made.elements,
      ...(made.groups.length ? { groups: made.groups } : {}),
      asset: { id: asset.id, revision: asset.revision },
    };
    const layer: SmartObjectElement = { id: makeId(), type: "smart", name: asset.name, x, y, width: r4(width), height: r4(height), rotation: 0, visible: true, sourceId: source.id };
    const next = withSources(withFonts(design, content.fonts), [...made.sources, source]);
    return { design: { ...next, elements: [...design.elements, layer] }, ids: [layer.id] };
  }

  if (design.elements.length + made.elements.length > MAX_ELEMENTS || (design.groups?.length ?? 0) + made.groups.length + 1 > MAX_GROUPS) return null;
  let elements = transformLayers(made.elements, k, x, y);
  let groups = made.groups;
  // Several loose layers arrive as one group named for the asset; a single layer takes the asset's name.
  const looseItems = elements.filter((e) => !e.groupId).length + groups.filter((g) => !g.parentId).length;
  if (looseItems > 1) {
    const all: LayerGroup = { id: makeId(), name: asset.name, visible: true, collapsed: false };
    elements = elements.map((e) => (e.groupId ? e : { ...e, groupId: all.id }));
    groups = [all, ...groups.map((g) => (g.parentId ? g : { ...g, parentId: all.id }))];
  } else if (elements.length === 1) elements = [{ ...elements[0], name: asset.name }];
  const layers = canonicalize({ elements: [...design.elements, ...elements], groups: [...(design.groups ?? []), ...groups] });
  const next = withSources(withFonts(design, content.fonts), made.sources);
  return { design: { ...next, elements: layers.elements, ...(layers.groups.length ? { groups: layers.groups } : {}) }, ids: elements.map((e) => e.id) };
};

/* -------------------------------------------------------------------------
 * Keeping placed assets up to date
 * ---------------------------------------------------------------------- */

/**
 * How placed contents stand to the library:
 * - `current`: the same revision the library has.
 * - `outdated`: the library has a newer one — a sync brings it in.
 * - `edited`: changed in this design; it waits to be pushed or reverted.
 * - `missing`: the library (this browser's) has no such asset.
 */
export type LinkStatus = "current" | "outdated" | "edited" | "missing";

export const linkStatus = (link: AssetLink, asset: Asset | undefined): LinkStatus =>
  !asset?.content ? "missing" : link.edited ? "edited" : asset.revision > link.revision ? "outdated" : "current";

/** A source of the design with its contents replaced by an asset's, and every layer showing it kept at the scale it was shown at. */
const replaceContents = (design: LabelDesign, sourceId: string, asset: Asset, makeId: () => string): LabelDesign => {
  const old = findSource(design.smartObjects, sourceId);
  const content = asset.content;
  if (!old || !content) return design;
  const made = instantiate(content, makeId);
  const next: SmartObjectSource = {
    id: old.id,
    // The contents go by the asset's name, as when they were placed.
    name: asset.name,
    width: content.width,
    height: content.height,
    elements: made.elements,
    ...(made.groups.length ? { groups: made.groups } : {}),
    asset: { id: asset.id, revision: asset.revision },
  };
  const kx = next.width / Math.max(old.width, 1e-6);
  const ky = next.height / Math.max(old.height, 1e-6);
  const resize = (els: LabelElement[]) =>
    kx === 1 && ky === 1
      ? els
      : els.map((e) => (isSmartObject(e) && e.sourceId === sourceId ? { ...e, x: r4(e.x + (e.width - e.width * kx) / 2), y: r4(e.y + (e.height - e.height * ky) / 2), width: r4(e.width * kx), height: r4(e.height * ky) } : e));
  const sources = (design.smartObjects ?? []).map((s) => (s.id === sourceId ? next : { ...s, elements: resize(s.elements) }));
  // What the old contents held inside them and nothing shows any more goes.
  return pruneSources(withFonts({ ...design, elements: resize(design.elements), smartObjects: [...sources, ...made.sources].slice(0, MAX_SMART_OBJECTS + made.sources.length) }, content.fonts));
};

export interface SyncResult {
  design: LabelDesign;
  /** The assets whose contents were brought up to date, by id, each once. */
  updated: string[];
}

/**
 * The design with every placed asset the library has a newer revision of
 * brought up to it. `only` limits it to one asset; `force` also reverts
 * contents edited here (and re-reads ones already current). `skip` leaves
 * sources alone (ones open for editing in a tab). The same design comes
 * back when there is nothing to do.
 */
export const syncDesign = (
  design: LabelDesign,
  assets: ReadonlyMap<string, Asset>,
  makeId: () => string,
  opts: { only?: string; force?: boolean; skip?: ReadonlySet<string>; sourceId?: string } = {}
): SyncResult => {
  let out = design;
  const updated = new Set<string>();
  // An asset's contents may themselves hold a placed asset: a few passes settle them all.
  for (let pass = 0; pass < 4; pass += 1) {
    const due = (out.smartObjects ?? []).filter((s) => {
      if (!s.asset || opts.skip?.has(s.id)) return false;
      if (opts.only && s.asset.id !== opts.only) return false;
      if (opts.sourceId && s.id !== opts.sourceId) return false;
      const status = linkStatus(s.asset, assets.get(s.asset.id));
      return status === "outdated" || (!!opts.force && pass === 0 && (status === "edited" || status === "current"));
    });
    if (due.length === 0) break;
    for (const s of due) {
      const asset = assets.get((s.asset as AssetLink).id) as Asset;
      out = replaceContents(out, s.id, asset, makeId);
      updated.add(asset.id);
    }
  }
  return { design: out, updated: [...updated] };
};

/** A source's link taken off: its contents become the design's own. */
export const unlinkSource = (design: LabelDesign, sourceId: string): LabelDesign => {
  if (!findSource(design.smartObjects, sourceId)?.asset) return design;
  return {
    ...design,
    smartObjects: (design.smartObjects ?? []).map((s) => {
      if (s.id !== sourceId) return s;
      const { asset: _old, ...rest } = s;
      void _old;
      return rest;
    }),
  };
};

/** A source marked as the copy of an asset's revision that it is (after its contents were pushed to the library). */
export const relinkSource = (design: LabelDesign, sourceId: string, link: AssetLink): LabelDesign =>
  findSource(design.smartObjects, sourceId) ? { ...design, smartObjects: (design.smartObjects ?? []).map((s) => (s.id === sourceId ? { ...s, asset: link } : s)) } : design;

/** The layers of a design that show an asset, wherever it is placed directly on the label. */
export const assetLayers = (design: Pick<LabelDesign, "elements" | "smartObjects">, assetId: string): LabelElement[] => {
  const sources = new Set((design.smartObjects ?? []).filter((s) => s.asset?.id === assetId).map((s) => s.id));
  return sources.size ? design.elements.filter((e) => isSmartObject(e) && sources.has(e.sourceId)) : [];
};

/** How many times each asset is placed across these designs (smart object layers showing it, nested ones included). */
export const assetUseCounts = (designs: readonly Pick<LabelDesign, "elements" | "smartObjects">[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const d of designs) {
    const byId = new Map((d.smartObjects ?? []).filter((s) => s.asset).map((s) => [s.id, (s.asset as AssetLink).id]));
    if (byId.size === 0) continue;
    for (const e of [...d.elements, ...(d.smartObjects ?? []).flatMap((s) => s.elements)]) {
      const assetId = isSmartObject(e) ? byId.get(e.sourceId) : undefined;
      if (assetId) counts.set(assetId, (counts.get(assetId) ?? 0) + 1);
    }
  }
  return counts;
};

/* -------------------------------------------------------------------------
 * Reading what was stored, or came in a file
 * ---------------------------------------------------------------------- */

const idOf = (value: unknown) => {
  const id = asString(value, "", 100);
  return /^[A-Za-z0-9_.:-]+$/.test(id) ? id : "";
};

export const normalizeContent = (value: unknown): AssetContent | null => {
  if (!isRecord(value)) return null;
  // The same reading a smart object's contents get: every layer validated, groups made consistent.
  const top = normalizeSource({ ...value, id: "content", name: "content" }, 0);
  if (!top || top.elements.length === 0) return null;
  const seen = new Set<string>();
  const sources = (Array.isArray(value.sources) ? value.sources : [])
    .slice(0, MAX_SMART_OBJECTS)
    .map((s) => normalizeSource(s, 1))
    .filter((s): s is SmartObjectSource => !!s && !seen.has(s.id) && !!seen.add(s.id));
  // Smart objects whose contents didn't come along have nothing to show.
  const known = new Set(sources.map((s) => s.id));
  const keep = (e: LabelElement) => !isSmartObject(e) || known.has(e.sourceId);
  const elements = top.elements.filter(keep);
  if (elements.length === 0) return null;
  const used = pruneSources({ elements, smartObjects: sources.map((s) => ({ ...s, elements: s.elements.filter(keep) })) }).smartObjects ?? [];
  const fonts = (Array.isArray(value.fonts) ? value.fonts : [])
    .slice(0, MAX_FONTS)
    .map(normalizeFont)
    .filter((f): f is CustomFont => f !== null);
  return { width: top.width, height: top.height, elements, ...(top.groups?.length ? { groups: top.groups } : {}), ...(used.length ? { sources: used } : {}), ...(fonts.length ? { fonts } : {}) };
};

const KINDS: AssetKind[] = ["image", "logo", "shape", "swatch", "group"];
const THUMB = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

/** An asset as stored, or null when it can't be one. `collectionId` overrides where the record says it is filed. */
export const normalizeAsset = (value: unknown, collectionId?: string): Asset | null => {
  if (!isRecord(value)) return null;
  const id = idOf(value.id);
  const collection = collectionId ?? idOf(value.collectionId);
  if (!id || !collection) return null;
  const time = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
  const base = { id, collectionId: collection, name: cleanName(value.name) || tr("assets.model.asset"), createdAt: time(value.createdAt), revision: time(value.revision) || time(value.createdAt) || 1 };
  if (value.kind === "swatch") return isSwatchColor(value.color) ? { ...base, kind: "swatch", color: value.color.toLowerCase() } : null;
  const content = normalizeContent(value.content);
  if (!content) return null;
  const kind = KINDS.includes(value.kind as AssetKind) && value.kind !== "swatch" ? (value.kind as AssetKind) : kindOfContent(content);
  return { ...base, kind, content, ...(typeof value.thumb === "string" && value.thumb.length < 400_000 && THUMB.test(value.thumb) ? { thumb: value.thumb } : {}) };
};

export const normalizeCollection = (value: unknown): AssetCollection | null => {
  if (!isRecord(value)) return null;
  const id = idOf(value.id);
  if (!id) return null;
  return { id, name: cleanName(value.name) || tr("assets.model.collection"), createdAt: typeof value.createdAt === "number" && Number.isFinite(value.createdAt) && value.createdAt > 0 ? Math.round(value.createdAt) : 0 };
};

/** Whether two assets hold the same thing (whatever they are called and wherever they are filed). */
export const sameContent = (a: Asset, b: Asset): boolean => {
  if (a.kind === "swatch" || b.kind === "swatch") return a.kind === b.kind && a.color === b.color;
  return JSON.stringify(a.content) === JSON.stringify(b.content);
};
