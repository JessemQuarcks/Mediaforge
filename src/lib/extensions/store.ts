/**
 * The extensions the user has added, kept in this browser (IndexedDB: an
 * extension's code can be large, and the workspace's own storage is small).
 * Where there is no IndexedDB, they last for the session.
 */
import type { Manifest } from "./api";

export interface StoredExtension {
  /** The id the extension registered under. */
  id: string;
  /** The file it was added from. */
  fileName: string;
  source: string;
  enabled: boolean;
  addedAt: number;
  /** What it registered the last time it loaded: shown while it is off. */
  manifest: Manifest;
}

const DB_NAME = "label-studio-extensions";
const STORE = "extensions";

const request = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const open = async (): Promise<IDBDatabase | null> => {
  if (typeof indexedDB === "undefined") return null;
  try {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" });
    };
    return await request(req);
  } catch {
    return null;
  }
};

const session = new Map<string, StoredExtension>();

const isStored = (v: unknown): v is StoredExtension => {
  const e = v as StoredExtension | null;
  return !!e && typeof e === "object" && typeof e.id === "string" && typeof e.source === "string" && typeof e.enabled === "boolean" && !!e.manifest && typeof e.manifest === "object" && Array.isArray(e.manifest.filters) && Array.isArray(e.manifest.tools);
};

/** Every stored extension, oldest first. */
export const loadStored = async (): Promise<StoredExtension[]> => {
  const db = await open();
  let all = [...session.values()];
  if (db) {
    try {
      const stored = (await request(db.transaction(STORE, "readonly").objectStore(STORE).getAll())) as unknown[];
      const seen = new Set(all.map((e) => e.id));
      // An extension kept by a build from before commands has none.
      const kept = stored.filter(isStored).map((e) => (Array.isArray(e.manifest.commands) ? e : { ...e, manifest: { ...e.manifest, commands: [] } }));
      all = [...all, ...kept.filter((e) => !seen.has(e.id))];
    } catch {
      // Unreadable storage: what this session added is still there.
    } finally {
      db.close();
    }
  }
  return all.sort((a, b) => a.addedAt - b.addedAt);
};

/** Keep an extension (or what changed of it). False when it could only be kept for this session. */
export const saveStored = async (extension: StoredExtension): Promise<boolean> => {
  session.set(extension.id, extension);
  const db = await open();
  if (!db) return false;
  try {
    await request(db.transaction(STORE, "readwrite").objectStore(STORE).put(extension));
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
};

export const deleteStored = async (id: string): Promise<void> => {
  session.delete(id);
  const db = await open();
  if (!db) return;
  try {
    await request(db.transaction(STORE, "readwrite").objectStore(STORE).delete(id));
  } catch {
    // Gone from this session all the same.
  } finally {
    db.close();
  }
};

/** Tests: forget what this session added. */
export const clearSessionExtensions = () => session.clear();
