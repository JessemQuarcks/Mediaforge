/**
 * The ICC profiles the user has loaded, kept in this browser (IndexedDB:
 * a press profile is a megabyte or two, too much for the workspace's own
 * storage). Where there is no IndexedDB, profiles last for the session.
 */

export interface StoredProfile {
  id: string;
  /** The file it came from. */
  fileName: string;
  bytes: Uint8Array;
  addedAt: number;
}

const DB_NAME = "label-studio-color";
const STORE = "profiles";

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

const session = new Map<string, StoredProfile>();

const isProfile = (v: unknown): v is StoredProfile =>
  !!v && typeof v === "object" && typeof (v as StoredProfile).id === "string" && (v as StoredProfile).bytes instanceof Uint8Array;

/** Every stored profile, oldest first. */
export const loadProfiles = async (): Promise<StoredProfile[]> => {
  const db = await open();
  let all = [...session.values()];
  if (db) {
    try {
      const stored = (await request(db.transaction(STORE, "readonly").objectStore(STORE).getAll())) as unknown[];
      const seen = new Set(all.map((p) => p.id));
      all = [...all, ...stored.filter(isProfile).filter((p) => !seen.has(p.id))];
    } catch {
      // Unreadable storage: what this session loaded is still there.
    } finally {
      db.close();
    }
  }
  return all.sort((a, b) => a.addedAt - b.addedAt);
};

/** Keep a profile. False when it could only be kept for this session. */
export const saveProfile = async (profile: StoredProfile): Promise<boolean> => {
  session.set(profile.id, profile);
  const db = await open();
  if (!db) return false;
  try {
    await request(db.transaction(STORE, "readwrite").objectStore(STORE).put(profile));
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
};

export const deleteProfile = async (id: string): Promise<void> => {
  session.delete(id);
  const db = await open();
  if (!db) return;
  try {
    await request(db.transaction(STORE, "readwrite").objectStore(STORE).delete(id));
  } catch {
    // Nothing more to do: it is gone from this session.
  } finally {
    db.close();
  }
};
