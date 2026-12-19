/**
 * The scripts the user has saved, kept in this browser to run again
 * (IndexedDB, in a database of their own; where there is none, for the
 * session). Held in memory once read, and written change by change.
 */
import { useSyncExternalStore } from "react";
import { newId } from "../units";
import { MAX_SCRIPT_CHARS } from "./engine";
import { tr } from "../../i18n";

export interface SavedScript {
  id: string;
  name: string;
  source: string;
  createdAt: number;
  updatedAt: number;
}

export const MAX_SCRIPTS = 200;
export const SCRIPT_NAME_MAX = 80;

const DB_NAME = "label-studio-scripts";
const STORE = "scripts";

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

// Control characters never belong in a name.
// eslint-disable-next-line no-control-regex
export const cleanScriptName = (value: unknown): string => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, SCRIPT_NAME_MAX).trim() : "");

const read = (value: unknown): SavedScript | null => {
  const v = value as Partial<SavedScript> | null;
  if (!v || typeof v !== "object" || typeof v.id !== "string" || !v.id || typeof v.source !== "string" || v.source.length > MAX_SCRIPT_CHARS) return null;
  const time = (t: unknown) => (typeof t === "number" && Number.isFinite(t) && t > 0 ? Math.round(t) : 0);
  return { id: v.id.slice(0, 100), name: cleanScriptName(v.name) || tr("scripting.store.untitledScript"), source: v.source, createdAt: time(v.createdAt), updatedAt: time(v.updatedAt) || time(v.createdAt) };
};

export interface ScriptsState {
  scripts: SavedScript[];
  ready: boolean;
  /** False once a write could only be kept for this session. */
  persisted: boolean;
}

let state: ScriptsState = { scripts: [], ready: false, persisted: true };
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;

const set = (next: Partial<ScriptsState>) => {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn());
};

const byName = (list: SavedScript[]) => [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) || a.createdAt - b.createdAt);

/** Read the saved scripts (once). */
export const loadScripts = (): Promise<void> =>
  (loading ??= (async () => {
    const db = await open();
    const found = new Map(state.scripts.map((s) => [s.id, s]));
    if (db) {
      try {
        for (const raw of (await request(db.transaction(STORE, "readonly").objectStore(STORE).getAll())) as unknown[]) {
          const script = read(raw);
          if (script && !found.has(script.id)) found.set(script.id, script);
        }
      } catch {
        // Unreadable storage: what this session saved is still there.
      } finally {
        db.close();
      }
    }
    set({ scripts: byName([...found.values()]).slice(0, MAX_SCRIPTS), ready: true });
  })());

export const getScripts = (): ScriptsState => state;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  void loadScripts();
  return () => {
    listeners.delete(fn);
  };
};

/** The saved scripts, live. Reading them starts loading them. */
export const useScripts = (): ScriptsState => useSyncExternalStore(subscribe, getScripts, getScripts);

const write = async (change: (store: IDBObjectStore) => void) => {
  const db = await open();
  let ok = false;
  if (db) {
    try {
      const tx = db.transaction(STORE, "readwrite");
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      change(tx.objectStore(STORE));
      await done;
      ok = true;
    } catch {
      ok = false;
    } finally {
      db.close();
    }
  }
  if (!ok && state.persisted) set({ persisted: false });
};

/** A name no other script has: `base`, or "base 2", "base 3"… */
export const freeScriptName = (base: string, except?: string): string => {
  const taken = new Set(state.scripts.filter((s) => s.id !== except).map((s) => s.name.toLowerCase()));
  const start = cleanScriptName(base) || tr("scripting.store.untitledScript");
  if (!taken.has(start.toLowerCase())) return start;
  for (let n = 2; ; n += 1) {
    const candidate = `${start.slice(0, SCRIPT_NAME_MAX - 5)} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
};

export type SaveResult = { ok: true; script: SavedScript } | { ok: false; message: string };

/**
 * Save a script: over the one with this `id`, or — with none — as a new
 * one. Two scripts never share a name: a new one gets a free name, and
 * renaming one to another's name is refused.
 */
export const saveScript = (input: { id?: string; name: string; source: string }): SaveResult => {
  if (input.source.length > MAX_SCRIPT_CHARS) return { ok: false, message: tr("scripting.engine.theScriptIsTooLong", { max: Math.round(MAX_SCRIPT_CHARS / 1024) }) };
  const old = input.id ? state.scripts.find((s) => s.id === input.id) : undefined;
  const now = Date.now();
  const name = cleanScriptName(input.name);
  if (old) {
    if (!name) return { ok: false, message: tr("scripting.store.giveTheScriptAName") };
    if (state.scripts.some((s) => s.id !== old.id && s.name.toLowerCase() === name.toLowerCase())) return { ok: false, message: tr("scripting.store.anotherScriptIsCalledName", { name }) };
    const script: SavedScript = { ...old, name, source: input.source, updatedAt: now };
    set({ scripts: byName(state.scripts.map((s) => (s.id === old.id ? script : s))) });
    void write((store) => store.put(script));
    return { ok: true, script };
  }
  if (state.scripts.length >= MAX_SCRIPTS) return { ok: false, message: tr("scripting.store.maxScriptsAreSavedDeleteOne", { max: MAX_SCRIPTS }) };
  const script: SavedScript = { id: newId(), name: freeScriptName(name), source: input.source, createdAt: now, updatedAt: now };
  set({ scripts: byName([...state.scripts, script]) });
  void write((store) => store.put(script));
  return { ok: true, script };
};

export const deleteScript = (id: string) => {
  if (!state.scripts.some((s) => s.id === id)) return;
  set({ scripts: state.scripts.filter((s) => s.id !== id) });
  void write((store) => store.delete(id));
};

/** Tests: an empty store that has not been read yet. */
export const resetScriptsForTests = () => {
  loading = null;
  state = { scripts: [], ready: false, persisted: true };
  listeners.forEach((fn) => fn());
};
