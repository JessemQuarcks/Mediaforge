/**
 * Where the asset library is kept: this browser's IndexedDB, in a database
 * of its own — outside every project, so it is there whichever project is
 * open, and big enough for pictures (the workspace's own storage is not).
 * One record per collection and per asset, so adding or changing an asset
 * writes that asset and nothing else.
 *
 * Where there is no IndexedDB (or it refuses), the library lasts for the
 * session; `persisted` says which.
 */
import type { Asset, AssetCollection, AssetLibrary } from "./model";
import { MAX_ASSETS, MAX_COLLECTIONS, inOrder, normalizeAsset, normalizeCollection } from "./model";

const DB_NAME = "label-studio-assets";
const COLLECTIONS = "collections";
const ASSETS = "assets";

const request = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

const open = async (): Promise<IDBDatabase | null> => {
  if (typeof indexedDB === "undefined") return null;
  try {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      for (const store of [COLLECTIONS, ASSETS]) if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store, { keyPath: "id" });
    };
    return await request(req);
  } catch {
    return null;
  }
};

/**
 * What this session changed that the disk does not have: everything, where
 * there is no IndexedDB; otherwise only writes it refused. Laid over what is
 * read, so the library never loses a change it showed.
 */
const unsaved = {
  collections: new Map<string, AssetCollection>(),
  assets: new Map<string, Asset>(),
  removedCollections: new Set<string>(),
  removedAssets: new Set<string>(),
};

/** Everything stored, validated: collections oldest first, assets oldest first, none without its collection. */
export const loadStored = async (): Promise<AssetLibrary> => {
  const collections = new Map<string, AssetCollection>();
  const assets = new Map<string, Asset>();
  const db = await open();
  if (db) {
    try {
      const tx = db.transaction([COLLECTIONS, ASSETS], "readonly");
      const [storedCollections, storedAssets] = await Promise.all([request(tx.objectStore(COLLECTIONS).getAll()), request(tx.objectStore(ASSETS).getAll())]);
      for (const raw of storedCollections as unknown[]) {
        const c = normalizeCollection(raw);
        if (c) collections.set(c.id, c);
      }
      for (const raw of storedAssets as unknown[]) {
        const a = normalizeAsset(raw);
        if (a) assets.set(a.id, a);
      }
    } catch {
      // Unreadable storage: what this session holds is still there.
    } finally {
      db.close();
    }
  }
  for (const id of unsaved.removedCollections) collections.delete(id);
  for (const id of unsaved.removedAssets) assets.delete(id);
  for (const c of unsaved.collections.values()) collections.set(c.id, c);
  for (const a of unsaved.assets.values()) assets.set(a.id, a);
  const kept = inOrder([...collections.values()]).slice(0, MAX_COLLECTIONS);
  const known = new Set(kept.map((c) => c.id));
  return {
    collections: kept,
    assets: inOrder([...assets.values()].filter((a) => known.has(a.collectionId))).slice(0, MAX_ASSETS),
  };
};

export interface StoreChange {
  collections?: AssetCollection[];
  assets?: Asset[];
  removedCollections?: string[];
  removedAssets?: string[];
}

/**
 * Write a change: everything in it lands, or none of it does. False when it
 * could only be kept for this session.
 */
export const writeChange = async (change: StoreChange): Promise<boolean> => {
  for (const c of change.collections ?? []) {
    unsaved.collections.set(c.id, c);
    unsaved.removedCollections.delete(c.id);
  }
  for (const a of change.assets ?? []) {
    unsaved.assets.set(a.id, a);
    unsaved.removedAssets.delete(a.id);
  }
  for (const id of change.removedCollections ?? []) {
    unsaved.collections.delete(id);
    unsaved.removedCollections.add(id);
  }
  for (const id of change.removedAssets ?? []) {
    unsaved.assets.delete(id);
    unsaved.removedAssets.add(id);
  }
  const db = await open();
  if (!db) return false;
  try {
    const tx = db.transaction([COLLECTIONS, ASSETS], "readwrite");
    const finished = done(tx);
    for (const c of change.collections ?? []) tx.objectStore(COLLECTIONS).put(c);
    for (const a of change.assets ?? []) tx.objectStore(ASSETS).put(a);
    for (const id of change.removedCollections ?? []) tx.objectStore(COLLECTIONS).delete(id);
    for (const id of change.removedAssets ?? []) tx.objectStore(ASSETS).delete(id);
    await finished;
    // On the disk now — unless a later change to the same record is still on its way.
    for (const c of change.collections ?? []) if (unsaved.collections.get(c.id) === c) unsaved.collections.delete(c.id);
    for (const a of change.assets ?? []) if (unsaved.assets.get(a.id) === a) unsaved.assets.delete(a.id);
    for (const id of change.removedCollections ?? []) if (!unsaved.collections.has(id)) unsaved.removedCollections.delete(id);
    for (const id of change.removedAssets ?? []) if (!unsaved.assets.has(id)) unsaved.removedAssets.delete(id);
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
};

/** Tests: forget what this session holds (the database is theirs to clear). */
export const clearSessionAssets = () => {
  unsaved.collections.clear();
  unsaved.assets.clear();
  unsaved.removedCollections.clear();
  unsaved.removedAssets.clear();
};
