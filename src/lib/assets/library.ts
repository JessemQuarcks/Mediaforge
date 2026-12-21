/**
 * The asset library as the editor uses it: read once from its store, held
 * in memory, and written back change by change. Every change shows at once
 * (the panel reads it through `useAssetLibrary`), reaches the disk in the
 * background, and is told to the editor's other tabs, so a logo updated in
 * one window updates the designs open in another.
 *
 * `contentStamp` moves whenever what the library *holds* changes — it has
 * loaded, an asset's content was replaced, a collection was imported — which
 * is when designs need bringing up to date. Renaming and filing don't move it.
 */
import { useSyncExternalStore } from "react";
import { newId } from "../units";
import type { Asset, AssetCollection, AssetContent, AssetKind, AssetLibrary } from "./model";
import { EMPTY_LIBRARY, MAX_ASSETS, MAX_COLLECTIONS, cleanName, freeName, inOrder, isSwatchColor, kindOfContent, nameOfContent, nextRevision, normalizeContent } from "./model";
import type { StoreChange } from "./store";
import { clearSessionAssets, loadStored, writeChange } from "./store";
import { tr } from "../../i18n";

export interface LibraryState extends AssetLibrary {
  /** Read from storage. Until then the library is empty, and nothing should be made of that. */
  ready: boolean;
  /** False once a write could only be kept for this session (private browsing, a full disk). */
  persisted: boolean;
  /** Moves whenever what assets hold may have changed. */
  contentStamp: number;
}

let state: LibraryState = { ...EMPTY_LIBRARY, ready: false, persisted: true, contentStamp: 0 };
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;

const emit = () => listeners.forEach((fn) => fn());
const set = (next: Partial<LibraryState>) => {
  state = { ...state, ...next };
  emit();
};

/* ---------- other tabs ---------- */

const CHANNEL = "label-studio-assets";
let channel: BroadcastChannel | null = null;
const tellOthers = () => {
  try {
    channel?.postMessage("changed");
  } catch {
    // Telling other tabs is a courtesy.
  }
};

const read = async () => {
  const stored = await loadStored();
  set({ ...stored, ready: true, contentStamp: state.contentStamp + 1 });
};

/** Read the library from storage (once), and listen for the editor's other tabs changing it. */
export const loadLibrary = (): Promise<void> => {
  if (!loading) {
    loading = read().catch(() => set({ ready: true }));
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(CHANNEL);
        channel.onmessage = () => void read().catch(() => undefined);
        // Under Node (tests) an open channel would hold the process open.
        (channel as { unref?: () => void }).unref?.();
      } catch {
        channel = null;
      }
    }
  }
  return loading;
};

export const getLibrary = (): LibraryState => state;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  void loadLibrary();
  return () => {
    listeners.delete(fn);
  };
};

/** The library, live. Reading it starts loading it. */
export const useAssetLibrary = (): LibraryState => useSyncExternalStore(subscribe, getLibrary, getLibrary);

/* ---------- changing it ---------- */

/** Show a change now, and write it; a write the disk refuses leaves the change in this session and says so. */
const commit = (next: AssetLibrary, change: StoreChange, content: boolean) => {
  // Kept in the order a reload would read them in.
  set({ collections: inOrder(next.collections), assets: inOrder(next.assets), ...(content ? { contentStamp: state.contentStamp + 1 } : {}) });
  void writeChange(change).then((ok) => {
    if (!ok && state.persisted) set({ persisted: false });
    if (ok) tellOthers();
  });
};

/** Now — or a millisecond after the newest thing in the library, so what is added last is always last. */
const stampNow = (): number => Math.max(Date.now(), ...state.assets.slice(-1).map((a) => a.createdAt + 1), ...state.collections.slice(-1).map((c) => c.createdAt + 1));

export class LibraryFullError extends Error {}

const assertRoom = (assets: number, collections = 0) => {
  if (state.assets.length + assets > MAX_ASSETS) throw new LibraryFullError(tr("assets.library.theLibraryHoldsMaxAssets", { max: MAX_ASSETS }));
  if (state.collections.length + collections > MAX_COLLECTIONS) throw new LibraryFullError(tr("assets.library.theLibraryHoldsMaxCollections", { max: MAX_COLLECTIONS }));
};

export const addCollection = (name: string): AssetCollection => {
  assertRoom(0, 1);
  const collection: AssetCollection = { id: newId(), name: freeName(cleanName(name) || tr("assets.model.collection"), state.collections.map((c) => c.name)), createdAt: stampNow() };
  commit({ collections: [...state.collections, collection], assets: state.assets }, { collections: [collection] }, false);
  return collection;
};

/** The collection new assets go to when none is chosen: the first, made if the library has none. */
export const defaultCollection = (): AssetCollection => state.collections[0] ?? addCollection(tr("assets.library.myLibrary"));

export const renameCollection = (id: string, name: string): boolean => {
  const clean = cleanName(name);
  const old = state.collections.find((c) => c.id === id);
  if (!old || !clean || clean === old.name) return false;
  if (state.collections.some((c) => c.id !== id && c.name.toLowerCase() === clean.toLowerCase())) return false;
  const next = { ...old, name: clean };
  commit({ collections: state.collections.map((c) => (c.id === id ? next : c)), assets: state.assets }, { collections: [next] }, false);
  return true;
};

/** A collection and everything in it. Designs keep what they placed from it. */
export const deleteCollection = (id: string) => {
  const gone = state.assets.filter((a) => a.collectionId === id).map((a) => a.id);
  commit(
    { collections: state.collections.filter((c) => c.id !== id), assets: state.assets.filter((a) => a.collectionId !== id) },
    { removedCollections: [id], removedAssets: gone },
    true
  );
};

const namesIn = (collectionId: string, except?: string) => state.assets.filter((a) => a.collectionId === collectionId && a.id !== except).map((a) => a.name);

export interface NewAsset {
  collectionId?: string;
  name?: string;
  kind?: AssetKind;
  content?: AssetContent;
  color?: string;
}

/** A new asset: content (filed by what it holds unless told) or a swatch. Null when it is neither. */
export const addAsset = (input: NewAsset): Asset | null => {
  const swatch = isSwatchColor(input.color) && !input.content;
  // Content goes in as it will be read back: validated, in the one form a reload or a file gives it.
  const content = swatch ? null : normalizeContent(input.content);
  if (!swatch && !content) return null;
  assertRoom(1, state.collections.length ? 0 : 1);
  const collectionId = input.collectionId && state.collections.some((c) => c.id === input.collectionId) ? input.collectionId : defaultCollection().id;
  const now = stampNow();
  const base = { id: newId(), collectionId, createdAt: now, revision: now };
  const asset: Asset = swatch
    ? { ...base, kind: "swatch", name: freeName(input.name || (input.color as string).toUpperCase(), namesIn(collectionId)), color: (input.color as string).toLowerCase() }
    : {
        ...base,
        kind: input.kind && input.kind !== "swatch" ? input.kind : kindOfContent(content as AssetContent),
        name: freeName(input.name || nameOfContent(content as AssetContent), namesIn(collectionId)),
        content: content as AssetContent,
      };
  commit({ collections: state.collections, assets: [...state.assets, asset] }, { assets: [asset] }, false);
  return asset;
};

export interface SwatchesAdded {
  collection: AssetCollection;
  added: Asset[];
  /** Colours the collection already had, left as they were. */
  skipped: number;
}

/**
 * A set of colours — a palette — into a collection: an existing one, or a
 * new one made for it (`{ newName }`). One write, all or nothing: a library
 * without room for every colour takes none of them. Colours the collection
 * already has a swatch of are not added twice. Each is named `name` and its
 * place in the set ("Ocean 1", "Ocean 2"…), clear of the names already there.
 */
export const addSwatches = (into: { collectionId: string } | { newName: string }, name: string, colors: readonly string[]): SwatchesAdded => {
  const existing = "collectionId" in into ? state.collections.find((c) => c.id === into.collectionId) : undefined;
  const has = new Set(existing ? state.assets.filter((a) => a.collectionId === existing.id && a.kind === "swatch").map((a) => a.color) : []);
  const fresh: string[] = [];
  for (const color of colors) {
    const c = color.toLowerCase();
    if (isSwatchColor(c) && !has.has(c) && !fresh.includes(c)) fresh.push(c);
  }
  const skipped = colors.length - fresh.length;
  assertRoom(fresh.length, existing ? 0 : 1);
  const now = stampNow();
  const collection: AssetCollection = existing ?? {
    id: newId(),
    name: freeName(cleanName("newName" in into ? into.newName : "") || tr("assets.model.collection"), state.collections.map((c) => c.name)),
    createdAt: now,
  };
  const base = cleanName(name) || tr("assets.model.swatch");
  const taken = existing ? namesIn(existing.id) : [];
  const added: Asset[] = fresh.map((color, i) => {
    const assetName = freeName(`${base} ${i + 1}`, taken);
    taken.push(assetName);
    // A millisecond apart, so they keep their order in the library.
    return { id: newId(), collectionId: collection.id, kind: "swatch", name: assetName, color, createdAt: now + 1 + i, revision: now + 1 + i };
  });
  if (added.length || !existing) {
    commit(
      { collections: existing ? state.collections : [...state.collections, collection], assets: [...state.assets, ...added] },
      { ...(existing ? {} : { collections: [collection] }), assets: added },
      false
    );
  }
  return { collection, added, skipped };
};

const change = (id: string, fn: (asset: Asset) => Asset | null, content: boolean): Asset | null => {
  const old = state.assets.find((a) => a.id === id);
  const next = old ? fn(old) : null;
  if (!old || !next || next === old) return null;
  commit({ collections: state.collections, assets: state.assets.map((a) => (a.id === id ? next : a)) }, { assets: [next] }, content);
  return next;
};

export const renameAsset = (id: string, name: string): boolean => {
  const clean = cleanName(name);
  return !!clean && !!change(id, (a) => (clean === a.name ? null : { ...a, name: clean }), false);
};

/** File an asset as another kind (a picture that is really the logo). Swatches stay swatches. */
export const setAssetKind = (id: string, kind: AssetKind) => void change(id, (a) => (a.kind === "swatch" || kind === "swatch" || a.kind === kind ? null : { ...a, kind }), false);

export const moveAsset = (id: string, collectionId: string) => {
  if (!state.collections.some((c) => c.id === collectionId)) return;
  change(id, (a) => (a.collectionId === collectionId ? null : { ...a, collectionId, name: freeName(a.name, namesIn(collectionId, a.id)) }), false);
};

/**
 * What an asset holds, replaced: a new revision, which every design that
 * placed it is brought up to. The old thumbnail goes with the old content.
 */
export const updateAssetContent = (id: string, raw: AssetContent): Asset | null =>
  change(
    id,
    (a) => {
      const content = normalizeContent(raw);
      if (a.kind === "swatch" || !content) return null;
      const { thumb: _old, ...rest } = a;
      void _old;
      return { ...rest, content, revision: nextRevision(a.revision) };
    },
    true
  );

export const setSwatchColor = (id: string, color: string) => {
  if (!isSwatchColor(color)) return;
  change(id, (a) => (a.kind !== "swatch" || a.color === color.toLowerCase() ? null : { ...a, color: color.toLowerCase(), revision: nextRevision(a.revision) }), false);
};

/** The picture the panel shows for an asset, kept with it — as long as it is still of the content it was drawn from. */
export const setAssetThumb = (id: string, revision: number, thumb: string) => void change(id, (a) => (a.revision !== revision || a.thumb === thumb ? null : { ...a, thumb }), false);

export const duplicateAsset = (id: string): Asset | null => {
  const old = state.assets.find((a) => a.id === id);
  if (!old) return null;
  assertRoom(1);
  const now = stampNow();
  const copy: Asset = { ...old, id: newId(), createdAt: now, revision: now, name: freeName(tr("assets.library.nameCopy", { name: old.name }), namesIn(old.collectionId)) };
  commit({ collections: state.collections, assets: [...state.assets, copy] }, { assets: [copy] }, false);
  return copy;
};

/** An asset out of the library. Designs keep what they placed of it; it just stops being updated. */
export const deleteAsset = (id: string) => {
  if (!state.assets.some((a) => a.id === id)) return;
  commit({ collections: state.collections, assets: state.assets.filter((a) => a.id !== id) }, { removedAssets: [id] }, false);
};

/**
 * Several collections and assets at once (an imported collection): one
 * write, and one step for the designs to follow.
 */
export const applyLibraryChange = (collections: AssetCollection[], assets: Asset[]) => {
  assertRoom(assets.filter((a) => !state.assets.some((x) => x.id === a.id)).length, collections.filter((c) => !state.collections.some((x) => x.id === c.id)).length);
  const cById = new Map(collections.map((c) => [c.id, c]));
  const aById = new Map(assets.map((a) => [a.id, a]));
  commit(
    {
      collections: [...state.collections.map((c) => cById.get(c.id) ?? c), ...collections.filter((c) => !state.collections.some((x) => x.id === c.id))],
      assets: [...state.assets.map((a) => aById.get(a.id) ?? a), ...assets.filter((a) => !state.assets.some((x) => x.id === a.id))],
    },
    { collections, assets },
    true
  );
};

/** Tests: an empty library that has not been read yet. */
export const resetLibraryForTests = () => {
  clearSessionAssets();
  channel?.close();
  channel = null;
  loading = null;
  state = { ...EMPTY_LIBRARY, ready: false, persisted: true, contentStamp: 0 };
  emit();
};
